import { NextRequest, NextResponse } from "next/server";
import { adminSupabase } from "@/lib/supabase-admin";
import { getCallerId, isAdmin, forbidden, unauthorized } from "@/lib/api-auth";
import { LINKED_FINANCE } from "@/lib/finance-mode";
import { refundEventEntryToCard } from "@/lib/event-entry-server";
import { refundEventRingers } from "@/lib/ringer-server";

// Where a returned buy-in lands: team credit, or — on linked finance, where
// there is no credit — the card that paid (lib/event-entry-server.ts).
const BACK_TO = "has been refunded to the card that paid";

// Take one of Uniter's own hosted events off the feed.
//
// The sibling of /api/posts/take-down, for the other kind of thing that sits on
// the feed: an open_matches row an admin posted (a tournament, a league, or a
// hosted friendly — /admin/create writes all three). It only ever touches those.
// A team's or a venue's event is somebody else's fixture, and cancelling one is
// their decision and their money; this route refuses them outright rather than
// half-doing it.
//
// Taking an event down is two things, and both have to happen here:
//
//   1. The status flip to 'cancelled'. Every feed and calendar query already
//      filters that out (GameFeed, lib/tournament-fixtures.ts), and
//      /api/tournaments/join refuses a cancelled listing, so the flip is what
//      actually removes the event.
//   2. The buy-ins going back. A team that entered paid out of its credit pot,
//      and an event that isn't happening cannot keep the money. refund_event_buyin
//      reads what each team really paid off the ledger (an invitation discount is
//      applied at join and never written back to the listing, so the list price is
//      not that number) and is idempotent, so a retried or repeated take-down
//      cannot pay a team twice.
export async function POST(req: NextRequest) {
  try {
    const callerId = await getCallerId(req);
    if (!callerId) return unauthorized();
    if (!(await isAdmin(callerId))) return forbidden("Only Uniter staff can take an event down.");

    const { openMatchId, reason } = await req.json();
    if (!openMatchId) return NextResponse.json({ error: "Missing fields" }, { status: 400 });

    const { data: event, error: readErr } = await adminSupabase
      .from("open_matches")
      .select("id, title, match_type, status, match_date, start_time, organiser_admin_id")
      .eq("id", openMatchId)
      .maybeSingle();

    // 42703: supabase_admin_hosting.sql hasn't been run, so no event can be
    // admin-hosted yet and there is nothing here to take down.
    if (readErr?.code === "42703") {
      return NextResponse.json({ error: "Run supabase_admin_hosting.sql in Supabase first." }, { status: 409 });
    }
    if (!event) return NextResponse.json({ error: "Event not found" }, { status: 404 });

    if (!event.organiser_admin_id) {
      return forbidden("That event is hosted by a team or a venue — only its organiser can cancel it.");
    }

    // Already down — the desired end state. Say yes rather than erroring at
    // someone who double-tapped or is looking at a stale page. The refunds
    // below still run: the flip and the money are separate writes, and a
    // take-down that fell over between them has to be finishable.
    const alreadyDown = event.status === "cancelled";

    // The reason is what every entered team is told, so it is required even
    // when nobody has entered yet — the event is still on somebody's screen.
    const note = typeof reason === "string" ? reason.trim() : "";
    if (!note && !alreadyDown) {
      return NextResponse.json({ error: "Give a reason — every entered team is told what it was." }, { status: 400 });
    }

    if (!alreadyDown) {
      const takenDown = {
        status: "cancelled",
        taken_down_by: callerId,
        taken_down_at: new Date().toISOString(),
        taken_down_reason: note,
      };
      const { error: updErr } = await adminSupabase.from("open_matches").update(takenDown).eq("id", openMatchId);
      if (updErr) {
        // 42703: supabase_event_takedown.sql hasn't been run. The take-down is
        // the status flip; the provenance columns are the extra. Degrade to the
        // flip rather than leaving an event up over a missing migration.
        if (updErr.code !== "42703") throw updErr;
        const { error: plainErr } = await adminSupabase
          .from("open_matches").update({ status: "cancelled" }).eq("id", openMatchId);
        if (plainErr) throw plainErr;
      }
    }

    // ── Give the buy-ins back ──
    const { data: entered } = await adminSupabase
      .from("open_match_teams")
      .select("team_id, team_name")
      .eq("open_match_id", openMatchId);

    let refundedPence = 0;
    let refundedTeams = 0;
    let refundError: string | null = null;
    const refundByTeam = new Map<string, number>();

    for (const entry of entered ?? []) {
      const teamId = entry.team_id as string;
      // Uniter's events are paid by team card (user, 2 Dec), so the buy-in goes
      // back to that card. Idempotent on the payment, so a repeated take-down
      // pays nobody twice.
      let pence = 0;
      try {
        pence += await refundEventEntryToCard(teamId, openMatchId, callerId);
      } catch (err) {
        refundError = "Event taken down, but at least one entry couldn't be refunded to its card — check Stripe.";
        console.error("take-down card refund failed:", (err as Error).message);
      }
      // An entry from before that, paid from team credit, goes back to the
      // credit. Reads what was actually paid off the ledger, so it is 0 for a
      // card entry, and idempotent.
      const { data: amount, error: refErr } = await adminSupabase.rpc("refund_event_buyin", {
        p_team_id: teamId,
        p_open_match_id: openMatchId,
        p_actor_id: callerId,
      });
      if (refErr && refErr.code !== "42883") {
        refundError = "Event taken down, but at least one credit buy-in couldn't be refunded — check the credit ledger.";
        console.error("refund_event_buyin failed:", refErr.message);
      }
      pence += refErr ? 0 : Number(amount ?? 0);
      refundByTeam.set(teamId, pence);
      if (pence > 0) { refundedPence += pence; refundedTeams += 1; }
    }

    // Ringers paid the teams directly for a game that isn't happening, so
    // their money goes back too (lib/ringer-server.ts), off each team's
    // tracked balance. Idempotent, like the buy-ins.
    let ringers = { refundedPence: 0, refunded: 0, failed: 0 };
    try {
      ringers = await refundEventRingers(openMatchId, callerId);
    } catch (err) {
      console.error("take-down ringer refunds failed:", (err as Error).message);
      ringers.failed = 1;
    }
    if (ringers.failed > 0) {
      refundError = (refundError ? refundError + " " : "")
        + "At least one ringer couldn't be refunded — take the event down again to retry, or check Stripe.";
    }

    // A pending invitation is an offer to buy into an event that no longer
    // exists. Leave accepted and declined ones alone — those are history.
    await adminSupabase.from("tournament_invitations")
      .update({ status: "cancelled" })
      .eq("open_match_id", openMatchId)
      .eq("status", "pending");

    // ── Tell the teams that were in it ──
    // Best-effort: a failed bell notification must not fail a take-down that
    // has already moved money.
    const teamIds = (entered ?? []).map((e) => e.team_id as string);
    if (!alreadyDown && teamIds.length > 0) {
      const { data: teamRows } = await adminSupabase
        .from("teams").select("id, captain_id").in("id", teamIds);
      const label = event.match_type === "league" ? "league" : event.match_type === "match" ? "match" : "tournament";
      const notifs = (teamRows ?? [])
        .filter((r) => r.captain_id)
        .map((r) => {
          const back = refundByTeam.get(r.id as string) ?? 0;
          return {
            user_id: r.captain_id,
            type: "event_cancelled",
            title: `${event.title ?? "An event"} was cancelled`,
            body: `Uniter cancelled the ${label} on ${event.match_date}`
              + `${event.start_time ? ` at ${event.start_time}` : ""}. Reason: ${note}`
              + `${back > 0 ? ` Your £${(back / 100).toFixed(2)} buy-in ${BACK_TO}.` : ""}`,
            link: "/calendar",
          };
        });
      if (notifs.length) {
        const { error: notifErr } = await adminSupabase.from("notifications").insert(notifs);
        if (notifErr) console.error("Event take-down notification failed:", notifErr.message);
      }
    }

    return NextResponse.json({
      success: true,
      alreadyDown,
      refundedPence,
      refundedTeams,
      refundedRingers: ringers.refunded,
      refundedRingerPence: ringers.refundedPence,
      ...(refundError ? { warning: refundError } : {}),
    });
  } catch (err) {
    console.error("Take down event error:", err);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
