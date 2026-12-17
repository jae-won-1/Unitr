import { NextRequest, NextResponse } from "next/server";
import { adminSupabase } from "@/lib/supabase-admin";
import { getCaller, isTeamLeader, unauthorized, forbidden } from "@/lib/api-auth";
import { isKickoffPast } from "@/lib/match-dates";
import {
  RINGER_MAX_PRICE_PENCE, RINGER_MAX_SPOTS, loadRingerEvent, teamPayeeAccount,
} from "@/lib/ringer-server";
import { UUID } from "@/lib/team-finance-server";

export const dynamic = "force-dynamic";

// A team leader posts, changes or cancels the team's ringer request for an
// event it is entered in (lib/ringer-server.ts). One request per team per
// event: saving again edits it.
//
// The price is the leader's to choose (£0 to £50) and is paid into the team's
// own linked account, so a paid request needs one that can take cards now —
// checked here, before anyone sees the spot, not when a ringer tries to pay.
export async function POST(req: NextRequest) {
  try {
    const caller = await getCaller(req);
    if (!caller) return unauthorized();

    const body = await req.json().catch(() => ({}));
    const { openMatchId, teamId, action } = body as { openMatchId?: string; teamId?: string; action?: string };
    if (!UUID.test(openMatchId ?? "") || !UUID.test(teamId ?? "")) {
      return NextResponse.json({ error: "Missing event or team." }, { status: 400 });
    }
    if (!(await isTeamLeader(caller.id, teamId!))) return forbidden("Only the captain or a co-captain can do that.");

    const { data: existing } = await adminSupabase.from("ringer_requests").select("id, status")
      .eq("open_match_id", openMatchId!).eq("team_id", teamId!).maybeSingle();

    if (action === "cancel") {
      if (!existing) return NextResponse.json({ ok: true });
      await adminSupabase.from("ringer_requests").update({ status: "cancelled" }).eq("id", existing.id);
      await adminSupabase.from("ringer_invitations").update({ status: "cancelled" })
        .eq("request_id", existing.id).eq("status", "pending");
      return NextResponse.json({ ok: true });
    }

    const event = await loadRingerEvent(openMatchId!);
    if (!event || event.status === "cancelled") return NextResponse.json({ error: "That event has been cancelled." }, { status: 409 });
    if (isKickoffPast(event.match_date, event.start_time)) {
      return NextResponse.json({ error: "The event has already kicked off." }, { status: 409 });
    }
    const { data: entry } = await adminSupabase.from("open_match_teams").select("team_id")
      .eq("open_match_id", openMatchId!).eq("team_id", teamId!).maybeSingle();
    if (!entry) return NextResponse.json({ error: "Your team isn't entered in this event." }, { status: 409 });

    const spots = Math.round(Number(body.spots));
    const pricePence = Math.round(Number(body.pricePence));
    if (!Number.isInteger(spots) || spots < 1 || spots > RINGER_MAX_SPOTS) {
      return NextResponse.json({ error: `Ask for between 1 and ${RINGER_MAX_SPOTS} ringers.` }, { status: 400 });
    }
    if (!Number.isInteger(pricePence) || pricePence < 0 || pricePence > RINGER_MAX_PRICE_PENCE) {
      return NextResponse.json({ error: `The price must be between £0 and £${RINGER_MAX_PRICE_PENCE / 100}.` }, { status: 400 });
    }
    if (pricePence > 0 && !(await teamPayeeAccount(teamId!))) {
      return NextResponse.json(
        { error: "Link the team's bank account in Team finance first — that's where ringers' payments go. Or set the price to £0." },
        { status: 409 },
      );
    }
    const positions = Array.isArray(body.positions)
      ? (body.positions as unknown[]).filter((p): p is string => typeof p === "string").slice(0, 12)
      : [];
    const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 300) || null : null;
    const inviteOnly = body.inviteOnly === true;

    const row = {
      positions, spots, notes, price_pence: pricePence, invite_only: inviteOnly, status: "open",
    };
    if (existing) {
      // Don't drop below the ringers already in.
      const { count } = await adminSupabase.from("ringer_signups")
        .select("id", { count: "exact", head: true }).eq("request_id", existing.id);
      if ((count ?? 0) > spots) {
        return NextResponse.json({ error: `${count} ringers have already joined — ask for at least that many.` }, { status: 409 });
      }
      const { error } = await adminSupabase.from("ringer_requests")
        .update({ ...row, status: (count ?? 0) >= spots ? "filled" : "open" }).eq("id", existing.id);
      if (error) throw new Error(error.message);
      return NextResponse.json({ ok: true, requestId: existing.id });
    }
    const { data: created, error } = await adminSupabase.from("ringer_requests").insert({
      ...row, match_id: null, open_match_id: openMatchId, team_id: teamId, posted_by: caller.id,
    }).select("id").single();
    if (error) {
      if (error.message.includes("open_match_id") || error.message.includes("invite_only")) {
        return NextResponse.json({ error: "Run supabase_event_ringers.sql in Supabase first." }, { status: 503 });
      }
      throw new Error(error.message);
    }
    return NextResponse.json({ ok: true, requestId: created.id });
  } catch (err) {
    console.error("ringer/request error:", err);
    return NextResponse.json({ error: "Couldn't save the ringer request." }, { status: 500 });
  }
}
