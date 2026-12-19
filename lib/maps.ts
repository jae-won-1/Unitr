// The map's arithmetic and links. Pure: no Google, no React, no Supabase — so
// the phone app and server code can share it. Loading Google Maps in a browser
// is lib/google-maps.ts.

export type LatLng = { lat: number; lng: number };

/** Where a map opens before it knows anything better: east London, where the
 *  pilot's pitches are. */
export const DEFAULT_CENTRE: LatLng = { lat: 51.545, lng: -0.055 };

/** A row's coordinates, if it has usable ones. `pitches.lat`/`lng` are
 *  numeric(9,6), which PostgREST may return as strings. */
export function coordsOf(row: { lat?: number | string | null; lng?: number | string | null } | null | undefined): LatLng | null {
  if (!row || row.lat == null || row.lng == null) return null;
  const lat = Number(row.lat), lng = Number(row.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat === 0 && lng === 0) return null;
  return { lat, lng };
}

/** Straight-line distance in kilometres (haversine). */
export function distanceKm(a: LatLng, b: LatLng): number {
  const R = 6371;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** "0.4 mi", "12 mi" — miles, because the pilot is in the UK. Straight line,
 *  not by road, which is why the label never says "away by car". */
export function fmtDistance(km: number): string {
  const mi = km / 1.609344;
  if (mi < 0.1) return "< 0.1 mi";
  return mi < 10 ? `${mi.toFixed(1)} mi` : `${Math.round(mi)} mi`;
}

/** Sort key for "nearest first": things with no position go last. */
export function distanceFrom(origin: LatLng | null, at: LatLng | null | undefined): number {
  if (!origin || !at) return Number.POSITIVE_INFINITY;
  return distanceKm(origin, at);
}

/**
 * Google Maps directions to a place, from wherever the person is. This is
 * Google's documented cross-platform URL: it opens the Google Maps app on a
 * phone that has it, and maps.google.com otherwise. Needs no API key.
 *
 * Coordinates are the more exact destination; without them the address (or
 * the pitch name and address together) is searched.
 */
export function directionsUrl(dest: { coords?: LatLng | null; address?: string | null; name?: string | null }): string | null {
  let destination: string | null = null;
  if (dest.coords) destination = `${dest.coords.lat},${dest.coords.lng}`;
  else {
    const text = [dest.name, dest.address].map((s) => s?.trim()).filter(Boolean).join(", ");
    if (text) destination = text;
  }
  if (!destination) return null;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`;
}
