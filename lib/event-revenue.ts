import { supabase } from "@/lib/supabase";
import { authedPost } from "@/lib/authed-fetch";

// ── What an event listing actually took ───────────────────────────────────
// Every event entry is paid by team card (since 2 Dec), recorded as a `spend`
// row in team_finance_entries against the listing — server-only, so the
// figures come from /api/admin/event-revenue (staff only). That route counts
// the buy-in under each charge, net of refunds (a take-down or a removed team
// gets its card refunded), so a fully refunded team stops counting as paying.
//
// Entries paid from team credit before the switch are not counted (user,
// 17 Dec): the figures are the new payment system's only.
//
// The ledger, not the list price, is the truth: an invitation can carry a
// per-team discount applied at entry and never written back to the listing.

export type EventRef = { id: string; price_per_team_pence: number | null; max_teams: number | null };

export type EventRevenue = {
  /** Buy-ins actually debited against this listing. */
  collectedPence: number;
  /** Distinct teams with a recorded buy-in. */
  payingTeams: number;
  /** Teams entered (open_match_teams) — may exceed payingTeams for free entries. */
  entries: number;
  /** List price × paying teams − collected: what invitation discounts gave away. */
  discountsPence: number;
  /** List price × max teams — the ceiling if every spot sells at full price. */
  potentialPence: number;
  /** True when the ledger couldn't be read and collected is entries × list price. */
  estimated: boolean;
};

// Batched: one round of requests for a whole list of events, not one per row.
export async function loadEventRevenue(events: EventRef[]): Promise<Map<string, EventRevenue>> {
  const out = new Map<string, EventRevenue>();
  if (events.length === 0) return out;
  const ids = events.map((e) => e.id);

  const [entries, paid] = await Promise.all([
    supabase.from("open_match_teams").select("open_match_id, team_id").in("open_match_id", ids)
      .then((r) => (r.error ? [] : (r.data ?? []) as { open_match_id: string; team_id: string }[])),
    authedPost("/api/admin/event-revenue", { ids })
      .then(async (res) => (res.ok ? ((await res.json()).byEvent as Record<string, { collectedPence: number; payingTeams: number }>) : null))
      .catch(() => null),
  ]);

  const entriesByEvent = new Map<string, number>();
  for (const e of entries) entriesByEvent.set(e.open_match_id, (entriesByEvent.get(e.open_match_id) ?? 0) + 1);

  for (const ev of events) {
    const price = ev.price_per_team_pence ?? 0;
    const got = paid?.[ev.id];
    const collectedPence = got?.collectedPence ?? 0;
    const payingTeams = got?.payingTeams ?? 0;
    out.set(ev.id, {
      collectedPence,
      payingTeams,
      entries: entriesByEvent.get(ev.id) ?? 0,
      discountsPence: Math.max(0, payingTeams * price - collectedPence),
      potentialPence: price * (ev.max_teams ?? 0),
      // Only when the figures couldn't be read at all.
      estimated: false,
    });
  }
  return out;
}

export function fmtPence(pence: number) {
  return `£${(pence / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
