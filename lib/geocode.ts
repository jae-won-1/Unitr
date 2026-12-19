// Addresses → positions through Uniter's server (/api/geocode), for the phone's
// map. Shared and platform-free; the web uses its own browser geocoder
// (lib/google-maps.ts) and doesn't need this.
//
// Answers are kept for the life of the app session only — never stored — and
// a lookup that failed (offline, the route not set up) is not remembered, so
// the next map load tries again.

import { authedPost } from "@/lib/authed-fetch";
import type { LatLng } from "@/lib/maps";

/** One address's answer: where it is and Google's tidy name for it, or null if
 *  Google couldn't place it. */
export type GeocodeAnswer = (LatLng & { label: string }) | null;

const known = new Map<string, GeocodeAnswer>();
const norm = (q: string) => q.trim().toLowerCase();
const BATCH = 25;

/**
 * Look up several addresses at once. Returns a map from each query (as given)
 * to its answer; a query missing from the map couldn't be asked this time.
 */
export async function geocodeOnServer(queries: string[]): Promise<Map<string, GeocodeAnswer>> {
  const out = new Map<string, GeocodeAnswer>();
  const ask: string[] = [];
  for (const q of new Set(queries.map((s) => s.trim()).filter(Boolean))) {
    const k = norm(q);
    if (known.has(k)) out.set(q, known.get(k)!);
    else ask.push(q.slice(0, 200));
  }
  for (let i = 0; i < ask.length; i += BATCH) {
    const chunk = ask.slice(i, i + BATCH);
    const res = await authedPost("/api/geocode", { queries: chunk }).catch(() => null);
    if (!res?.ok) break;
    const body = await res.json().catch(() => null) as { results?: GeocodeAnswer[] } | null;
    if (!body?.results) break;
    chunk.forEach((q, j) => {
      const answer = body.results![j] ?? null;
      known.set(norm(q), answer);
      out.set(q, answer);
    });
  }
  return out;
}

/** A single place typed by the person — a postcode or an area. */
export async function geocodeQuery(query: string): Promise<GeocodeAnswer> {
  const q = query.trim();
  if (!q) return null;
  const found = await geocodeOnServer([q]);
  return found.get(q) ?? null;
}
