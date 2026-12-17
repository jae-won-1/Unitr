// The Fill In (ringer) feed's data layer: open one-off guest spots a viewer
// could pay into and join.
//
// Extracted out of components/RingerFeed.tsx so the mobile app can share it —
// same reasoning as lib/game-feed.ts. The hook was always pure data (a
// Supabase query, shaping, no JSX and no DOM), so the move is a lift, not a
// rewrite, and RingerFeed.tsx re-exports what it used to own so nothing
// importing from there had to change. The checkout itself (Stripe Elements,
// confirmCardPayment) stays in components/RingerFeed.tsx — that part is
// genuinely web-only until the mobile app's own Phase 3 payment work lands.

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { isUpcomingDate, sortKey, toDateKey } from "@/lib/match-dates";
import { loadLeadership } from "@/lib/team-leadership";
import { rowCategory, type GenderCategory } from "@/lib/gender";

export type RingerPost = {
  id: string;
  matchId: string;
  teamId: string;
  teamName: string;
  opponentName: string;
  date: string;
  time: string;
  pitch: string;
  positions: string[];
  spotsLeft: number;
  pricePence: number;
  notes: string | null;
  joined: boolean;
  /** The requesting team's category — a women's team asks for women. */
  genderCategory: GenderCategory;
  /** "match": a friendly (flat fee to Uniter). "event": a team's entry in an
   *  event — the captain's price, paid into the team's account. */
  kind?: "match" | "event";
  /** Event ringers: the event, and whether the viewer was invited. */
  openMatchId?: string | null;
  eventTitle?: string | null;
  invited?: boolean;
};

// Display-only, and small enough that both apps can share it directly rather
// than each keeping their own copy.
export function fmtRingerDate(raw: string): string {
  const key = toDateKey(raw);
  if (!key) return raw;
  return new Date(`${key}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

// ── Data ──────────────────────────────────────────────────────
// Loaded in separate queries rather than embedded selects: teams/matches have
// no FK relationship registered with ringer_requests in the schema cache, and
// an embed that can't resolve fails the WHOLE query (PGRST200).
export function useRingerPosts(
  userId: string | undefined,
  // Which ringers to list. The web's Fill In lists friendlies only (its
  // checkout pays Uniter); the phone lists event ringers, whose payment goes
  // to the team's account (lib/ringer-server.ts).
  { matches = true, events = false }: { matches?: boolean; events?: boolean } = {},
) {
  const [posts, setPosts] = useState<RingerPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);

  const load = useCallback(async () => {
    type RequestRow = {
      id: string; match_id: string | null; team_id: string; positions: string[] | null; spots: number | null;
      notes: string | null; price_pence: number | null; status: string; gender_category?: string | null;
      open_match_id?: string | null; invite_only?: boolean | null;
    };
    const base = "id, match_id, team_id, positions, spots, notes, price_pence, status";
    // open_match_id / invite_only arrive with supabase_event_ringers.sql, and
    // gender_category with supabase_gender_categories.sql; each is dropped if
    // the database doesn't have it yet.
    const run = (cols: string) =>
      supabase.from("ringer_requests").select(cols).eq("status", "open") as unknown as PromiseLike<{ data: RequestRow[] | null; error: { message: string } | null }>;
    let res = await run(`${base}, gender_category, open_match_id, invite_only`);
    if (res.error) res = await run(`${base}, gender_category`);
    if (res.error) res = await run(base);
    const { data: allRequests, error } = res;

    // Migration not run yet — show the empty state rather than a broken tab.
    if (error) { setUnavailable(true); setPosts([]); setLoading(false); return; }
    const requests = (allRequests ?? []).filter((r) => (r.open_match_id ? events : matches));
    if (requests.length === 0) { setPosts([]); setLoading(false); return; }

    const matchIds = [...new Set(requests.map((r) => r.match_id).filter(Boolean) as string[])];
    const eventIds = [...new Set(requests.map((r) => r.open_match_id).filter(Boolean) as string[])];
    const [{ data: matchRows }, { data: eventRows }, { data: signups }, { data: invites }] = await Promise.all([
      matchIds.length
        ? supabase.from("matches")
            .select("id, posting_team_id, challenging_team_id, match_date, match_time, confirmed_pitch")
            .in("id", matchIds)
        : Promise.resolve({ data: [] as { id: string; posting_team_id: string; challenging_team_id: string; match_date: string; match_time: string; confirmed_pitch: unknown }[] }),
      eventIds.length
        ? supabase.from("open_matches").select("id, title, match_date, start_time, pitch_name, status").in("id", eventIds)
        : Promise.resolve({ data: [] as { id: string; title: string; match_date: string; start_time: string; pitch_name: string; status: string }[] }),
      supabase.from("ringer_signups").select("request_id, player_id").in("request_id", requests.map((r) => r.id)),
      userId && eventIds.length
        ? supabase.from("ringer_invitations").select("request_id, status").eq("player_id", userId)
        : Promise.resolve({ data: [] as { request_id: string; status: string }[] }),
    ]);
    const matches_ = matchRows ?? [];

    const teamIds = [...new Set([
      ...matches_.flatMap((m) => [m.posting_team_id, m.challenging_team_id]),
      ...requests.map((r) => r.team_id),
    ])];
    const { data: teams } = teamIds.length
      ? await supabase.from("teams").select("id, name").in("id", teamIds)
      : { data: [] as { id: string; name: string }[] };
    const teamName = new Map((teams ?? []).map((t) => [t.id, t.name as string]));
    const matchById = new Map(matches_.map((m) => [m.id, m]));
    const eventById = new Map((eventRows ?? []).map((e) => [e.id, e]));
    const inviteStatus = new Map((invites ?? []).map((i) => [i.request_id as string, i.status as string]));

    // The viewer's own team, so their captain's request isn't offered back to
    // them — they're already in that squad.
    let myTeamId: string | null = null;
    if (userId) {
      myTeamId = (await loadLeadership(userId))?.teamId ?? null;
    }

    const mapped: RingerPost[] = [];
    for (const r of requests) {
      if (myTeamId && r.team_id === myTeamId) continue;
      const taken = (signups ?? []).filter((s) => s.request_id === r.id);
      const joined = !!userId && taken.some((s) => s.player_id === userId);
      const spotsLeft = Math.max(0, (r.spots ?? 1) - taken.length);
      if (spotsLeft === 0 && !joined) continue;

      if (r.open_match_id) {
        const e = eventById.get(r.open_match_id);
        if (!e || e.status === "cancelled" || !isUpcomingDate(e.match_date)) continue;
        const invite = inviteStatus.get(r.id);
        const invited = invite === "pending" || invite === "accepted";
        // Invite-only spots are shown to the players invited to them.
        if (r.invite_only && !invited && !joined) continue;
        if (invite === "declined" && r.invite_only) continue;
        mapped.push({
          id: r.id,
          matchId: "",
          teamId: r.team_id,
          teamName: teamName.get(r.team_id) ?? "Team",
          opponentName: e.title,
          date: e.match_date,
          time: e.start_time,
          pitch: e.pitch_name ?? "TBC",
          positions: r.positions ?? [],
          spotsLeft,
          pricePence: r.price_pence ?? 0,
          notes: r.notes,
          joined,
          genderCategory: rowCategory(r),
          kind: "event",
          openMatchId: r.open_match_id,
          eventTitle: e.title,
          invited,
        });
        continue;
      }

      const m = r.match_id ? matchById.get(r.match_id) : undefined;
      if (!m) continue;
      if (!isUpcomingDate(m.match_date)) continue;
      const opponentId = r.team_id === m.posting_team_id ? m.challenging_team_id : m.posting_team_id;
      mapped.push({
        id: r.id,
        matchId: r.match_id as string,
        teamId: r.team_id,
        teamName: teamName.get(r.team_id) ?? "Team",
        opponentName: teamName.get(opponentId) ?? "Opponent",
        date: m.match_date,
        time: m.match_time,
        pitch: (m.confirmed_pitch as { name?: string } | null)?.name ?? "TBC",
        positions: r.positions ?? [],
        spotsLeft,
        pricePence: r.price_pence ?? 500,
        notes: r.notes,
        joined,
        genderCategory: rowCategory(r),
        kind: "match",
      });
    }

    mapped.sort((a, b) => sortKey(a.date, a.time).localeCompare(sortKey(b.date, b.time)));
    setPosts(mapped);
    setLoading(false);
  }, [userId, matches, events]);

  useEffect(() => { load(); }, [load]);

  return { posts, loading, unavailable, reload: load };
}
