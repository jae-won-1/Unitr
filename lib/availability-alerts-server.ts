// Tell teams when a game close to their availability is posted.
//
// Server only (service key). Every place a game is created ends here: the two
// server routes that write match posts call it directly, and the pages that
// insert a post or an event from the browser call /api/availability-alerts
// with the new ids afterwards. The fit itself is lib/availability-match.ts —
// the same scoring the feed ranks with, so the bell never promises a game the
// feed then buries.
//
// Who is told: the captain and co-captains of every team whose live poll has a
// slot the game fits at "exact" or "close" (NOTIFY_TIERS), and who could take
// it — the same gender category, not the team that posted it, not already
// entered, not closed. Leaders only: they are the ones who can join, and a
// squad player sees the same game at the top of their feed anyway.
//
// Idempotent: a leader is told about a given game once, however many times
// this runs for it (the notification's link names the game).

import { adminSupabase } from "@/lib/supabase-admin";
import { fmtKickoff, isKickoffPast } from "@/lib/match-dates";
import { rowCategory } from "@/lib/gender";
import {
  bestFit,
  fitDetail,
  NOTIFY_TIERS,
  slotsFromPoll,
  type GameWhenWhere,
  type TeamAvailability,
} from "@/lib/availability-match";

export type AlertKind = "post" | "event";

export const AVAILABILITY_ALERT_TYPE = "availability_match";

type Game = {
  id: string;
  kind: AlertKind;
  title: string;          // "Hackney FC posted a match" / "Winter Cup"
  link: string;
  category: "male" | "female";
  /** Teams that must not be told: the poster / organiser, and teams already in. */
  excludeTeams: Set<string>;
  when: GameWhenWhere;
};

type PitchOptionRow = { name?: string; address?: string };

async function loadGames(kind: AlertKind, ids: string[]): Promise<Game[]> {
  if (kind === "post") {
    const { data } = await adminSupabase.from("match_posts").select("*").in("id", ids).eq("status", "open");
    return (data ?? [])
      .filter((p) => !isKickoffPast(p.match_date, p.match_time))
      .map((p) => ({
        id: p.id as string,
        kind,
        title: `${p.team_name ?? "A team"} posted a match`,
        // Home's feed lifts fitting posts to the top; the query names the post
        // so each one gets its own notification (and its own dedupe key).
        link: `/?game=${p.id}`,
        category: rowCategory(p),
        excludeTeams: new Set([p.team_id as string]),
        when: {
          date: p.match_date,
          time: p.match_time,
          places: [p.team_location, ...((p.pitch_options ?? []) as PitchOptionRow[]).flatMap((o) => [o.name, o.address])]
            .filter(Boolean) as string[],
        },
      }));
  }

  const { data } = await adminSupabase.from("open_matches").select("*").in("id", ids).neq("status", "cancelled");
  const events = (data ?? []).filter((m) => !isKickoffPast(m.match_date, m.start_time) && m.status !== "full");
  if (events.length === 0) return [];

  const pitchIds = [...new Set(events.map((m) => m.pitch_id).filter(Boolean))] as string[];
  const [{ data: pitches }, { data: entries }] = await Promise.all([
    pitchIds.length ? adminSupabase.from("pitches").select("id, address").in("id", pitchIds) : Promise.resolve({ data: [] }),
    adminSupabase.from("open_match_teams").select("open_match_id, team_id").in("open_match_id", events.map((m) => m.id)),
  ]);
  const address = new Map((pitches ?? []).map((p) => [p.id as string, p.address as string | null]));

  return events.map((m) => {
    const exclude = new Set((entries ?? []).filter((e) => e.open_match_id === m.id).map((e) => e.team_id as string));
    if (m.organiser_team_id) exclude.add(m.organiser_team_id as string);
    return {
      id: m.id as string,
      kind,
      title: (m.title as string) || "A new event",
      link: `/play/tournament/${m.id}`,
      category: rowCategory(m),
      excludeTeams: exclude,
      when: {
        date: m.match_date,
        time: m.start_time,
        places: [m.pitch_name, m.venue_address, m.pitch_id ? address.get(m.pitch_id) : null].filter(Boolean) as string[],
      },
    };
  });
}

type PollTeam = {
  availability: TeamAvailability;
  category: "male" | "female";
  leaders: string[];
};

// Every team with a live poll that still has a date ahead. One poll per team:
// the latest request is the live one (lib/availability-poll.ts).
async function loadPollTeams(): Promise<PollTeam[]> {
  const { data: requests } = await adminSupabase
    .from("availability_requests").select("id, team_id, date_options").order("created_at", { ascending: false });
  const latest = new Map<string, { id: string; date_options: unknown }>();
  for (const r of requests ?? []) if (!latest.has(r.team_id as string)) latest.set(r.team_id as string, r);
  if (latest.size === 0) return [];

  const requestIds = [...latest.values()].map((r) => r.id);
  const teamIds = [...latest.keys()];
  const [{ data: responses }, { data: teams }, { data: coCaptains }] = await Promise.all([
    adminSupabase.from("availability_responses").select("request_id, available_date_ids").in("request_id", requestIds),
    adminSupabase.from("teams").select("*").in("id", teamIds),
    // Errors (and yields nothing) before supabase_co_captains.sql — captains only then.
    adminSupabase.from("team_members").select("team_id, player_id")
      .in("team_id", teamIds).eq("status", "approved").eq("is_co_captain", true),
  ]);

  const out: PollTeam[] = [];
  for (const team of teams ?? []) {
    if (team.closed_at) continue;
    const req = latest.get(team.id as string);
    if (!req) continue;
    const slots = slotsFromPoll(
      (req.date_options ?? []) as { id: string; date: string; time: string; location?: string }[],
      (responses ?? []).filter((r) => r.request_id === req.id) as { available_date_ids: string[] | null }[],
    );
    if (slots.length === 0) continue;
    const leaders = [team.captain_id as string,
      ...(coCaptains ?? []).filter((c) => c.team_id === team.id).map((c) => c.player_id as string)].filter(Boolean);
    out.push({
      availability: { teamId: team.id as string, slots, homeLocation: (team.location as string | null) ?? null },
      category: rowCategory(team),
      leaders: [...new Set(leaders)],
    });
  }
  return out;
}

/** Notify the leaders of every team the given new games fit. Returns how many were told. */
export async function notifyAvailabilityMatches(kind: AlertKind, ids: string[]): Promise<number> {
  const unique = [...new Set(ids)].filter(Boolean).slice(0, 50);
  if (unique.length === 0) return 0;

  const games = await loadGames(kind, unique);
  if (games.length === 0) return 0;
  const teams = await loadPollTeams();

  type Row = { user_id: string; type: string; title: string; body: string; link: string };
  const rows: Row[] = [];
  for (const game of games) {
    for (const team of teams) {
      if (game.excludeTeams.has(team.availability.teamId) || team.category !== game.category) continue;
      const fit = bestFit(team.availability, game.when);
      if (!fit || !NOTIFY_TIERS.includes(fit.tier)) continue;
      const kickoff = fmtKickoff(game.when.date, game.when.time);
      const lead = fit.tier === "exact" ? "A game matches your availability" : "A game is close to your availability";
      const body = game.kind === "post"
        ? `${game.title} for ${kickoff}. ${fitDetail(fit)}. Join it instead of posting your own.`
        : `${game.title}, ${kickoff}. ${fitDetail(fit)}.`;
      for (const userId of team.leaders) {
        rows.push({ user_id: userId, type: AVAILABILITY_ALERT_TYPE, title: lead, body, link: game.link });
      }
    }
  }
  if (rows.length === 0) return 0;

  // Once per leader per game: drop anyone already told about it.
  const { data: already } = await adminSupabase
    .from("notifications").select("user_id, link")
    .eq("type", AVAILABILITY_ALERT_TYPE)
    .in("link", [...new Set(rows.map((r) => r.link))])
    .in("user_id", [...new Set(rows.map((r) => r.user_id))]);
  const told = new Set((already ?? []).map((n) => `${n.user_id}|${n.link}`));
  const seen = new Set<string>();
  const fresh = rows.filter((r) => {
    const key = `${r.user_id}|${r.link}`;
    if (told.has(key) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (fresh.length === 0) return 0;

  const { error } = await adminSupabase.from("notifications").insert(fresh);
  if (error) throw error;
  return fresh.length;
}
