import { NextRequest, NextResponse } from "next/server";
import { adminSupabase } from "@/lib/supabase-admin";
import { getCaller, isAdmin, unauthorized, forbidden } from "@/lib/api-auth";
import { feeOnTop } from "@/lib/payment-fee";

export const dynamic = "force-dynamic";

// What each event has taken through the team-card payment system — the
// `spend` rows /api/tournaments/join writes to team_finance_entries (charged
// negative, refunded positive, both keyed on the intent). That table is
// server-only, hence this route. Entries paid from team credit before the
// switch (2 Dec) are deliberately not counted (user, 17 Dec).
//
// A charge includes the payment fee on top (lib/payment-fee.ts), which covers
// Stripe; what is reported is the buy-in under it.
//
// Body: { ids: string[] } → { byEvent: { [id]: { collectedPence, payingTeams } } }
// Staff only.

function buyInFromCharged(totalPence: number): number {
  // total = net + feeOnTop(net); the fee is under 2% + 20p, so search a little
  // below and up to the total.
  for (let net = Math.max(0, Math.floor(totalPence * 0.97) - 25); net <= totalPence; net++) {
    if (net + feeOnTop(net) === totalPence) return net;
  }
  return totalPence;
}

export async function POST(req: NextRequest) {
  try {
    const caller = await getCaller(req);
    if (!caller) return unauthorized();
    if (!(await isAdmin(caller.id))) return forbidden();

    const { ids } = await req.json().catch(() => ({ ids: [] }));
    const eventIds = Array.isArray(ids) ? (ids as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 500) : [];
    if (eventIds.length === 0) return NextResponse.json({ byEvent: {} });

    const { data, error } = await adminSupabase.from("team_finance_entries")
      .select("team_id, open_match_id, amount_pence, stripe_payment_intent_id")
      .eq("kind", "spend").in("open_match_id", eventIds);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    // Per intent: a charge and, if any, its refund. A refunded intent took nothing.
    type Intent = { eventId: string; teamId: string; charged: number; refunded: number };
    const byIntent = new Map<string, Intent>();
    for (const r of data ?? []) {
      const key = (r.stripe_payment_intent_id as string | null) ?? `${r.team_id}:${r.open_match_id}`;
      const cur = byIntent.get(key) ?? { eventId: r.open_match_id as string, teamId: r.team_id as string, charged: 0, refunded: 0 };
      const amount = r.amount_pence as number;
      if (amount < 0) cur.charged += -amount;
      else cur.refunded += amount;
      byIntent.set(key, cur);
    }

    const byEvent: Record<string, { collectedPence: number; payingTeams: number }> = {};
    const teams = new Map<string, Set<string>>();
    for (const i of byIntent.values()) {
      const kept = i.charged - i.refunded;
      if (kept <= 0) continue;
      const cur = byEvent[i.eventId] ?? { collectedPence: 0, payingTeams: 0 };
      cur.collectedPence += buyInFromCharged(kept);
      byEvent[i.eventId] = cur;
      const set = teams.get(i.eventId) ?? new Set<string>();
      set.add(i.teamId);
      teams.set(i.eventId, set);
    }
    for (const [id, set] of teams) byEvent[id].payingTeams = set.size;

    return NextResponse.json({ byEvent });
  } catch (err) {
    console.error("admin/event-revenue error:", err);
    return NextResponse.json({ error: "Couldn't load revenue." }, { status: 500 });
  }
}
