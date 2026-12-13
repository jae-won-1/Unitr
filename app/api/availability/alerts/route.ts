import { NextRequest, NextResponse } from "next/server";
import { adminSupabase } from "@/lib/supabase-admin";
import { getCaller, isAdmin, isTeamLeader, ownsPitch, unauthorized } from "@/lib/api-auth";
import { notifyAvailabilityMatches, type AlertKind } from "@/lib/availability-alerts-server";

// "I just created these games — tell the teams they suit."
//
// Called by the pages that insert a match post or an event from the browser
// (Post a Match, Create Tournament, /admin/create, the venue calendar), right
// after the insert. The server routes that write posts themselves call
// notifyAvailabilityMatches directly.
//
// Only the creator may announce a game — a post's team leaders; an event's
// organiser team leaders, its admin, or the pitch's venue — so nobody can make
// the bell ring for someone else's post. Ids the caller doesn't own are
// skipped, not refused. Repeating a call is harmless: each leader is told
// about a game once.
export async function POST(req: NextRequest) {
  try {
    const caller = await getCaller(req);
    if (!caller) return unauthorized();

    const body = await req.json().catch(() => ({}));
    const kind = body?.kind as AlertKind;
    const ids = Array.isArray(body?.ids) ? (body.ids as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 50) : [];
    if ((kind !== "post" && kind !== "event") || ids.length === 0) {
      return NextResponse.json({ error: "Missing fields" }, { status: 400 });
    }

    const owned: string[] = [];
    if (kind === "post") {
      const { data } = await adminSupabase.from("match_posts").select("id, team_id").in("id", ids);
      for (const p of data ?? []) {
        if (p.team_id && await isTeamLeader(caller.id, p.team_id as string)) owned.push(p.id as string);
      }
    } else {
      const { data } = await adminSupabase.from("open_matches").select("*").in("id", ids);
      for (const m of data ?? []) {
        const mine = m.organiser_admin_id === caller.id
          || (m.organiser_team_id && await isTeamLeader(caller.id, m.organiser_team_id as string))
          || (m.pitch_id && await ownsPitch(caller.id, m.pitch_id as string))
          || await isAdmin(caller.id);
        if (mine) owned.push(m.id as string);
      }
    }

    const notified = owned.length ? await notifyAvailabilityMatches(kind, owned) : 0;
    return NextResponse.json({ success: true, notified });
  } catch (err) {
    console.error("Availability alerts error:", err);
    return NextResponse.json({ error: "Could not send availability alerts" }, { status: 500 });
  }
}
