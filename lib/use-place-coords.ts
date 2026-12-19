"use client";

// Positions for a list of places — a pitch, a match post, an event. A place
// with stored coordinates uses them; one with only an address is geocoded in
// the browser (lib/google-maps.ts, session-cached). Places that can't be
// placed are simply absent from the map: they still show in every list.

import { useEffect, useMemo, useState } from "react";
import { geocodeAddress, MAPS_CONFIGURED } from "@/lib/google-maps";
import type { LatLng } from "@/lib/maps";

export type PlaceInput = { id: string; coords: LatLng | null; address: string | null };

// A bound on lookups per screen, so a long list can't run up the geocoding bill.
const MAX_GEOCODES = 40;

export function usePlaceCoords(places: PlaceInput[]): Map<string, LatLng> {
  // Re-run only when the places themselves change, not on every render's new array.
  const signature = useMemo(
    () => places.map((p) => `${p.id}|${p.coords ? `${p.coords.lat},${p.coords.lng}` : ""}|${p.address ?? ""}`).join("\n"),
    [places],
  );
  const [geocoded, setGeocoded] = useState<Map<string, LatLng>>(new Map());

  useEffect(() => {
    if (!MAPS_CONFIGURED) return;
    let cancelled = false;
    const missing = places.filter((p) => !p.coords && p.address?.trim()).slice(0, MAX_GEOCODES);
    (async () => {
      for (const p of missing) {
        const pos = await geocodeAddress(p.address!);
        if (cancelled) return;
        if (pos) setGeocoded((prev) => {
          const next = new Map(prev);
          next.set(p.id, pos);
          return next;
        });
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  return useMemo(() => {
    const out = new Map<string, LatLng>();
    for (const p of places) {
      const pos = p.coords ?? geocoded.get(p.id);
      if (pos) out.set(p.id, pos);
    }
    return out;
  }, [places, geocoded]);
}
