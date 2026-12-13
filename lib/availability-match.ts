// How well an open game fits a team's availability poll.
//
// The poll (availability_requests / availability_responses, see
// lib/availability-poll.ts) records when a squad can play. Before a captain
// posts a match of their own, the feed should show them the games already out
// there that land on those slots — joining one is quicker than posting and
// waiting. This module is the one place that question is answered, for the
// web feed, Post a Match, the phone and the server's notifications alike.
//
// Pure apart from loadTeamAvailability, which takes the Supabase client as a
// parameter (the lib/membership-cleanup.ts pattern) so the server can run it
// on the service key and the browser on the user's session.
//
// Location is matched as TEXT. A team's location and a poll slot's location
// are free text, and only pitches carry coordinates, so "near" means the two
// share a postcode district or a place name ("Hackney", "Hackney Marshes").
// Real distance needs geocoding the team's side — not built. Location
// therefore only ranks games; it never hides one, because no overlap in the
// words is not evidence of being far away.

import type { SupabaseClient } from "@supabase/supabase-js";
import { toDateKey, todayKey } from "@/lib/match-dates";

// ── Shapes ────────────────────────────────────────────────────

/** One date the squad can play, from the poll. */
export type AvailabilitySlot = {
  optionId: string;
  dateKey: string;      // ISO "YYYY-MM-DD"
  time: string;         // "HH:MM", as the poll stored it
  location: string | null;
  /** Squad members who said yes to it (0 when nobody has answered yet). */
  available: number;
};

export type TeamAvailability = {
  teamId: string;
  slots: AvailabilitySlot[];
  /** The team's home location — the fallback for a slot with none of its own. */
  homeLocation: string | null;
};

/** What the matcher needs to know about a game, of any kind. */
export type GameWhenWhere = {
  date: string;          // either stored shape — normalised here
  time: string;
  /** Free-text places: pitch names and addresses, the posting team's area. */
  places: string[];
};

/** Exact: within an hour. Close: same day or within 3h. Near: within 2 days. */
export type FitTier = "exact" | "close" | "near";

export type AvailabilityFit = {
  tier: FitTier;
  slot: AvailabilitySlot;
  /** Kickoff minus the poll slot, in minutes — negative is earlier. */
  minutesApart: number;
  /** 2 = same district or place name, 1 = same postcode area, 0 = no evidence. */
  locationScore: 0 | 1 | 2;
};

const EXACT_MINUTES = 60;
const CLOSE_MINUTES = 3 * 60;
const NEAR_MINUTES = 2 * 24 * 60;

/** Tiers worth a bell notification — "near" is ranking only. */
export const NOTIFY_TIERS: FitTier[] = ["exact", "close"];

// ── Time ──────────────────────────────────────────────────────

/** "18:00", "18:00:00", "6pm", "6:30 PM" → minutes after midnight, or null. */
export function clockMinutes(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const m = raw.trim().match(/^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*([ap]\.?m\.?)?$/i);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const mer = m[3]?.toLowerCase();
  if (mer?.startsWith("p") && h < 12) h += 12;
  if (mer?.startsWith("a") && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

// Both sides are Europe/London wall-clock times, so subtracting them as naive
// UTC values gives the real gap except across a clock change — an hour at
// most, twice a year, which no tier boundary is that sensitive to.
function wallMinutes(dateKey: string, time: string): number | null {
  const clock = clockMinutes(time);
  if (!dateKey || clock === null) return null;
  const [y, mo, d] = dateKey.split("-").map(Number);
  return Date.UTC(y, mo - 1, d) / 60000 + clock;
}

// ── Location ──────────────────────────────────────────────────

// Words that appear in half the addresses in London and say nothing about
// where a pitch is. "London" itself is here: in a London pilot it would put
// every game next to every team.
const NOISE = new Set([
  "london", "road", "street", "lane", "avenue", "park", "pitch", "pitches",
  "football", "sports", "sport", "centre", "center", "club", "ground", "grounds",
  "fc", "the", "and", "of", "at", "uk", "united", "kingdom", "england", "north",
  "south", "east", "west", "upper", "lower", "great", "little", "court", "way",
  "school", "academy", "leisure", "stadium", "arena", "field", "fields", "rec",
  "recreation", "5", "7", "11", "a", "side", "aside", "astro", "turf", "3g", "4g",
]);

// UK postcode: outward code ("E8", "SW11", "EC1A") optionally followed by the
// inward code. The district is the outward code; the area its letters.
const POSTCODE = /\b([A-Z]{1,2}\d[A-Z\d]?)(?:\s*\d[A-Z]{2})?\b/gi;

type Place = { words: Set<string>; districts: Set<string>; areas: Set<string> };

function parsePlace(texts: (string | null | undefined)[]): Place {
  const words = new Set<string>();
  const districts = new Set<string>();
  const areas = new Set<string>();
  for (const text of texts) {
    if (!text) continue;
    for (const m of text.matchAll(POSTCODE)) {
      const district = m[1].toUpperCase();
      districts.add(district);
      areas.add(district.replace(/\d.*$/, ""));
    }
    const plain = text.replace(POSTCODE, " ").toLowerCase();
    for (const w of plain.split(/[^a-z0-9']+/)) {
      if (w.length >= 3 && !NOISE.has(w) && !/^\d+$/.test(w)) words.add(w);
    }
  }
  return { words, districts, areas };
}

function overlaps<T>(a: Set<T>, b: Set<T>): boolean {
  for (const x of a) if (b.has(x)) return true;
  return false;
}

export function locationScore(
  teamSide: (string | null | undefined)[],
  gameSide: (string | null | undefined)[],
): 0 | 1 | 2 {
  const a = parsePlace(teamSide);
  const b = parsePlace(gameSide);
  if (overlaps(a.districts, b.districts) || overlaps(a.words, b.words)) return 2;
  if (overlaps(a.areas, b.areas)) return 1;
  return 0;
}

// ── Matching ──────────────────────────────────────────────────

function tierFor(minutesApart: number, sameDay: boolean): FitTier | null {
  const gap = Math.abs(minutesApart);
  if (gap <= EXACT_MINUTES) return "exact";
  if (gap <= CLOSE_MINUTES || sameDay) return "close";
  if (gap <= NEAR_MINUTES) return "near";
  return null;
}

const TIER_RANK: Record<FitTier, number> = { exact: 0, close: 1, near: 2 };

/** Negative when `a` fits better than `b`. Usable to sort games by fit. */
export function compareFits(a: AvailabilityFit | null, b: AvailabilityFit | null): number {
  if (!a || !b) return a ? -1 : b ? 1 : 0;
  return TIER_RANK[a.tier] - TIER_RANK[b.tier]
    || b.locationScore - a.locationScore
    || Math.abs(a.minutesApart) - Math.abs(b.minutesApart)
    || b.slot.available - a.slot.available;
}

/** The poll slot this game fits best, or null if it fits none of them. */
export function bestFit(availability: TeamAvailability | null, game: GameWhenWhere): AvailabilityFit | null {
  if (!availability || availability.slots.length === 0) return null;
  const gameKey = toDateKey(game.date);
  const kickoff = wallMinutes(gameKey, game.time);
  if (kickoff === null) return null;

  let best: AvailabilityFit | null = null;
  for (const slot of availability.slots) {
    const at = wallMinutes(slot.dateKey, slot.time);
    if (at === null) continue;
    const minutesApart = kickoff - at;
    const tier = tierFor(minutesApart, slot.dateKey === gameKey);
    if (!tier) continue;
    const fit: AvailabilityFit = {
      tier,
      slot,
      minutesApart,
      locationScore: locationScore([slot.location ?? availability.homeLocation], game.places),
    };
    if (compareFits(fit, best) < 0) best = fit;
  }
  return best;
}

// ── Wording ───────────────────────────────────────────────────
// One copy, so the feed badge, Post a Match and the bell say the same thing.

export function fitBadge(fit: AvailabilityFit): string {
  return fit.tier === "exact" ? "MATCHES AVAILABILITY" : fit.tier === "close" ? "CLOSE TO AVAILABILITY" : "NEAR AVAILABILITY";
}

function slotLabel(slot: AvailabilitySlot): string {
  const d = new Date(`${slot.dateKey}T12:00:00`);
  return `${d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })} ${slot.time}`;
}

function gapLabel(minutes: number): string {
  if (Math.abs(minutes) <= 15) return "";
  const abs = Math.abs(minutes);
  const days = Math.round(abs / (24 * 60));
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  const amount = abs >= 24 * 60 ? `${days} day${days === 1 ? "" : "s"}`
    : h === 0 ? `${m} min`
    : m === 0 ? `${h}h` : `${h}h ${m}m`;
  return ` · ${amount} ${minutes > 0 ? "later" : "earlier"}`;
}

/** "Your poll: Sat 14 Dec 18:00 · 6 available · 1h later · same area". */
export function fitDetail(fit: AvailabilityFit): string {
  const parts = [`Your poll: ${slotLabel(fit.slot)}`];
  if (fit.slot.available > 0) parts.push(`${fit.slot.available} available`);
  let text = parts.join(" · ") + gapLabel(fit.minutesApart);
  if (fit.locationScore === 2) text += " · same area";
  else if (fit.locationScore === 1) text += " · nearby area";
  return text;
}

// ── Loading a team's availability ─────────────────────────────

type PollOption = { id: string; date: string; time: string; location?: string };

/**
 * Turn a poll and its answers into the slots worth matching against.
 *
 * Once anyone has answered, only dates at least one player said yes to count
 * — a date nobody can make isn't availability. Before anyone has answered,
 * every proposed date counts: the captain proposed it because it suits them.
 * Dates already past are dropped.
 */
export function slotsFromPoll(
  options: PollOption[],
  responses: { available_date_ids: string[] | null }[],
  today = todayKey(),
): AvailabilitySlot[] {
  const yes = new Map<string, number>();
  for (const r of responses) for (const id of r.available_date_ids ?? []) yes.set(id, (yes.get(id) ?? 0) + 1);
  const answered = responses.length > 0;
  return options
    .map((o) => ({
      optionId: o.id,
      dateKey: toDateKey(o.date),
      time: o.time,
      location: o.location?.trim() || null,
      available: yes.get(o.id) ?? 0,
    }))
    .filter((s) => s.dateKey && s.dateKey >= today && (!answered || s.available > 0));
}

/** The team's live poll as slots, or null if it has none worth matching. */
export async function loadTeamAvailability(
  client: SupabaseClient,
  teamId: string,
): Promise<TeamAvailability | null> {
  const [{ data: req }, { data: team }] = await Promise.all([
    client.from("availability_requests").select("id, date_options")
      .eq("team_id", teamId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    client.from("teams").select("location").eq("id", teamId).maybeSingle(),
  ]);
  if (!req) return null;
  const { data: responses } = await client
    .from("availability_responses").select("available_date_ids").eq("request_id", req.id);
  const slots = slotsFromPoll((req.date_options ?? []) as PollOption[], (responses ?? []) as { available_date_ids: string[] | null }[]);
  if (slots.length === 0) return null;
  return { teamId, slots, homeLocation: (team?.location as string | null) ?? null };
}
