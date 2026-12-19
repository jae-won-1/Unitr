// Google Maps in the browser — the only place the Maps JavaScript API is
// loaded. Nothing loads it until a map (or a geocode) is actually needed, so
// pages without a map never contact Google.
//
// Configuration (docs/GOOGLE_MAPS.md):
//   NEXT_PUBLIC_GOOGLE_MAPS_API_KEY — a browser key restricted to our domains.
//     Without it every map renders its "not set up" panel and lists still work.
//   NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID — a Map ID (required for the styled pins).
//     Falls back to Google's DEMO_MAP_ID, which is fine for development.

import type { LatLng } from "@/lib/maps";

export const GOOGLE_MAPS_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? "";
export const GOOGLE_MAPS_MAP_ID = process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID || "DEMO_MAP_ID";
export const MAPS_CONFIGURED = GOOGLE_MAPS_KEY.length > 0;

let configured = false;

async function loader() {
  const mod = await import("@googlemaps/js-api-loader");
  if (!configured) {
    mod.setOptions({ key: GOOGLE_MAPS_KEY, v: "weekly", region: "GB", language: "en-GB" });
    configured = true;
  }
  return mod;
}

export async function loadMapsLibrary<K extends keyof google.maps.ImportLibraryMap>(name: K): Promise<google.maps.ImportLibraryMap[K]> {
  if (!MAPS_CONFIGURED) throw new Error("Google Maps is not configured");
  const { importLibrary } = await loader();
  return importLibrary(name);
}

// ── Geocoding ─────────────────────────────────────────────────
// Turns a typed address into a position, for pitches registered without
// coordinates and events with only a typed address, and for the "choose a
// location" box. Results are cached for the browser session only — Google's
// terms don't allow storing geocoding results permanently, so nothing here is
// written back to the database.

const CACHE_PREFIX = "unitr_geo:";
const inFlight = new Map<string, Promise<LatLng | null>>();

function cacheGet(key: string): LatLng | null | undefined {
  try {
    const raw = sessionStorage.getItem(CACHE_PREFIX + key);
    if (raw == null) return undefined;
    return raw === "none" ? null : (JSON.parse(raw) as LatLng);
  } catch { return undefined; }
}

function cacheSet(key: string, value: LatLng | null) {
  try { sessionStorage.setItem(CACHE_PREFIX + key, value ? JSON.stringify(value) : "none"); } catch { /* full or blocked */ }
}

export type GeocodeResult = { position: LatLng; label: string };

async function runGeocode(address: string): Promise<GeocodeResult | null> {
  const { Geocoder } = await loadMapsLibrary("geocoding");
  const geocoder = new Geocoder();
  try {
    const { results } = await geocoder.geocode({ address, region: "GB" });
    const first = results[0];
    if (!first) return null;
    const loc = first.geometry.location;
    return { position: { lat: loc.lat(), lng: loc.lng() }, label: first.formatted_address };
  } catch {
    // ZERO_RESULTS arrives as a rejection.
    return null;
  }
}

/** Position of an address, or null if Google can't place it (or maps are off). */
export function geocodeAddress(address: string): Promise<LatLng | null> {
  const key = address.trim().toLowerCase();
  if (!key || !MAPS_CONFIGURED) return Promise.resolve(null);
  const cached = cacheGet(key);
  if (cached !== undefined) return Promise.resolve(cached);
  const pending = inFlight.get(key);
  if (pending) return pending;
  const p = runGeocode(address).then((r) => {
    const pos = r?.position ?? null;
    cacheSet(key, pos);
    inFlight.delete(key);
    return pos;
  }).catch(() => { inFlight.delete(key); return null; });
  inFlight.set(key, p);
  return p;
}

/** Same lookup, keeping Google's tidied name for the place — for the location
 *  box, which shows the person what it understood ("Hackney, London, UK"). */
export async function geocodePlace(query: string): Promise<GeocodeResult | null> {
  if (!query.trim() || !MAPS_CONFIGURED) return null;
  return runGeocode(query.trim()).catch(() => null);
}
