import { NextRequest, NextResponse } from "next/server";
import { getCallerId, unauthorized } from "@/lib/api-auth";
import { routeRateLimit } from "@/lib/rate-limit";
import type { GeocodeAnswer } from "@/lib/geocode";

export const dynamic = "force-dynamic";

// Addresses → positions, for the phone's map (lib/geocode.ts is the client).
//
// The web geocodes in the browser with its own key (lib/google-maps.ts). The
// phone can't do the same: Android's built-in geocoder refuses without the
// location permission, and Uniter's own events — most of what the phone lists —
// have only a typed address. So the phone asks here, and the Google key stays
// on the server (GOOGLE_MAPS_SERVER_API_KEY, Geocoding API only; docs/GOOGLE_MAPS.md).
//
// Results are cached in memory for a day — Google allows temporary caching,
// not storage — and nothing is written to the database.

const KEY = process.env.GOOGLE_MAPS_SERVER_API_KEY ?? "";
const MAX_QUERIES = 25;
const MAX_LENGTH = 200;
const CACHE_MS = 24 * 60 * 60 * 1000;
const cache = new Map<string, { at: number; answer: GeocodeAnswer }>();

async function lookup(query: string): Promise<GeocodeAnswer> {
  const key = query.trim().toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.answer;

  const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(query)}&region=gb&key=${KEY}`;
  const res = await fetch(url, { cache: "no-store" });
  const body = await res.json().catch(() => null) as
    | { status?: string; results?: { formatted_address: string; geometry: { location: { lat: number; lng: number } } }[] }
    | null;
  // OK and ZERO_RESULTS are answers; anything else (quota, key refused) is a
  // failure — not cached, so the next ask tries again.
  if (body?.status !== "OK" && body?.status !== "ZERO_RESULTS") {
    throw new Error(`geocode ${body?.status ?? res.status}`);
  }
  const first = body.results?.[0];
  const answer: GeocodeAnswer = first
    ? { lat: first.geometry.location.lat, lng: first.geometry.location.lng, label: first.formatted_address }
    : null;
  cache.set(key, { at: Date.now(), answer });
  return answer;
}

export async function POST(req: NextRequest) {
  const callerId = await getCallerId(req);
  if (!callerId) return unauthorized();
  if (!KEY) return NextResponse.json({ error: "Address lookup isn't set up.", code: "NOT_CONFIGURED" }, { status: 503 });

  const limited = await routeRateLimit(callerId, "geocode", 40, 600, "Too many map lookups. Wait a few minutes and try again.");
  if (limited) return limited;

  const body = await req.json().catch(() => null) as { queries?: unknown } | null;
  const queries = Array.isArray(body?.queries) ? body.queries : null;
  if (!queries || queries.length === 0 || queries.length > MAX_QUERIES
      || !queries.every((q) => typeof q === "string" && q.trim().length > 0 && q.length <= MAX_LENGTH)) {
    return NextResponse.json({ error: `Send 1–${MAX_QUERIES} addresses.` }, { status: 400 });
  }

  const results: GeocodeAnswer[] = [];
  for (const q of queries as string[]) {
    try { results.push(await lookup(q)); }
    catch (err) {
      console.error("geocode:", (err as Error).message);
      results.push(null);
    }
  }
  return NextResponse.json({ results });
}
