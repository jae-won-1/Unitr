import { NextRequest, NextResponse } from "next/server";
import { adminSupabase } from "@/lib/supabase-admin";
import { getCaller, isTeamLeader, unauthorized, forbidden } from "@/lib/api-auth";
import { loadEventRingerRequest, loadRingerEvent } from "@/lib/ringer-server";
import { UUID } from "@/lib/team-finance-server";

export const dynamic = "force-dynamic";

// Invitations to named players for a team's event ringer request.
//
//   action "invite"  — a team leader invites registered players (playerIds);
//                      each gets a bell notification and sees the spot in
//                      Find Games, even when the request is invite-only.
//   action "cancel"  — a team leader withdraws one invitation (playerId).
//   action "decline" — the invited player turns it down.
//
// Accepting is joining: paying (or taking a free spot) through
// /api/ringer/create-intent marks the invitation accepted.
export async function POST(req: NextRequest) {
  try {
    const caller = await getCaller(req);
    if (!caller) return unauthorized();
    const body = await req.json().catch(() => ({}));
    const { requestId, action } = body as { requestId?: string; action?: string };
    if (!UUID.test(requestId ?? "")) return NextResponse.json({ error: "Missing request." }, { status: 400 });

    const request = await loadEventRingerRequest(requestId!);
    if (!request) return NextResponse.json({ error: "That ringer request no longer exists." }, { status: 404 });

    if (action === "decline") {
      await adminSupabase.from("ringer_invitations").update({ status: "declined" })
        .eq("request_id", request.id).eq("player_id", caller.id).eq("status", "pending");
      return NextResponse.json({ ok: true });
    }

    if (!(await isTeamLeader(caller.id, request.team_id))) return forbidden("Only the captain or a co-captain can do that.");

    if (action === "cancel") {
      const playerId = String(body.playerId ?? "");
      if (!UUID.test(playerId)) return NextResponse.json({ error: "Missing player." }, { status: 400 });
      await adminSupabase.from("ringer_invitations").update({ status: "cancelled" })
        .eq("request_id", request.id).eq("player_id", playerId).eq("status", "pending");
      return NextResponse.json({ ok: true });
    }

    if (request.status !== "open") return NextResponse.json({ error: "This request isn't open." }, { status: 409 });
    const ids = Array.isArray(body.playerIds)
      ? [...new Set((body.playerIds as unknown[]).filter((p): p is string => typeof p === "string" && UUID.test(p)))].slice(0, 20)
      : [];
    if (ids.length === 0) return NextResponse.json({ error: "Pick at least one player." }, { status: 400 });

    // Players only — never the team's own squad, venues or staff.
    const [{ data: players }, { data: squad }, { data: team }] = await Promise.all([
      adminSupabase.from("profiles").select("id, account_type").in("id", ids),
      adminSupabase.from("team_members").select("player_id").eq("team_id", request.team_id).eq("status", "approved"),
      adminSupabase.from("teams").select("name, captain_id").eq("id", request.team_id).maybeSingle(),
    ]);
    const inSquad = new Set([...(squad ?? []).map((m) => m.player_id as string), team?.captain_id as string]);
    const valid = (players ?? [])
      .filter((p) => (p.account_type ?? "player") === "player" && !inSquad.has(p.id as string))
      .map((p) => p.id as string);
    if (valid.length === 0) return NextResponse.json({ error: "None of those players can be invited." }, { status: 400 });

    const { error } = await adminSupabase.from("ringer_invitations").upsert(
      valid.map((pid) => ({
        request_id: request.id, team_id: request.team_id, player_id: pid, invited_by: caller.id, status: "pending",
      })),
      { onConflict: "request_id,player_id" },
    );
    if (error) {
      if (error.code === "42P01") return NextResponse.json({ error: "Run supabase_event_ringers.sql in Supabase first." }, { status: 503 });
      throw new Error(error.message);
    }

    const event = await loadRingerEvent(request.open_match_id);
    const price = request.price_pence > 0 ? ` — £${(request.price_pence / 100).toFixed(2)}` : " — free";
    await adminSupabase.from("notifications").insert(valid.map((pid) => ({
      user_id: pid,
      type: "ringer_invite",
      title: "You're invited to play as a ringer",
      body: `${team?.name ?? "A team"} needs a player${event ? ` for ${event.title}` : ""}${price}. Find it under Fill In.`,
      link: "/?games=ringer",
    })));
    return NextResponse.json({ ok: true, invited: valid.length });
  } catch (err) {
    console.error("ringer/invite error:", err);
    return NextResponse.json({ error: "Couldn't send the invitations." }, { status: 500 });
  }
}
