// Where a game in the discovery feed is played, for the map and for
// "nearest first". Shared by both apps (no React, no Google).
//
// A match post names up to three pitch options and the game is played at
// whichever the challenger picks — the map places it at the first, which is
// the poster's preferred one. An event names one pitch, or (Uniter's own
// events) only a typed address.

import { supabase } from "@/lib/supabase";
import { coordsOf, type LatLng } from "@/lib/maps";
import type { MatchPost, Tournament } from "@/lib/game-feed";

export type GamePlace = {
  /** Unique across kinds: "post:<id>" / "event:<id>". */
  key: string;
  pitchId: string | null;
  name: string | null;
  address: string | null;
  /** How many pitches the game could be at — over 1 is a post with options. */
  optionCount: number;
};

export const postKey = (id: string) => `post:${id}`;
export const eventKey = (id: string) => `event:${id}`;

export function postPlace(p: MatchPost): GamePlace {
  const first = p.pitchOptions[0];
  return {
    key: postKey(p.id),
    pitchId: first?.id ?? null,
    name: first?.name ?? null,
    // No pitch options (an old post) → the team's own location, which at least
    // puts it in the right part of town.
    address: first?.address || p.location || null,
    optionCount: p.pitchOptions.length,
  };
}

export function eventPlace(t: Tournament): GamePlace {
  return {
    key: eventKey(t.id),
    pitchId: t.pitchId,
    name: t.pitchName || null,
    address: t.pitchAddress,
    optionCount: 1,
  };
}

/** Stored positions of these pitches. Pitches without one are simply absent. */
export async function loadPitchCoords(pitchIds: string[]): Promise<Map<string, LatLng>> {
  const out = new Map<string, LatLng>();
  const ids = [...new Set(pitchIds.filter(Boolean))];
  if (ids.length === 0) return out;
  const { data } = await supabase.from("pitches").select("id, lat, lng").in("id", ids);
  for (const row of data ?? []) {
    const c = coordsOf(row as { lat: number | null; lng: number | null });
    if (c) out.set(row.id as string, c);
  }
  return out;
}
