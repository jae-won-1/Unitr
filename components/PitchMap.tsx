"use client";

// Pitches on the Google map — Book a Pitch and Find a Pitch (/pitches, also
// Post a Match's picker). A thin layer over components/maps/GoogleMap: it only
// decides how each pitch's pin looks. What a tap opens is the screen's call.
//
// Positions come from usePitchCoords, which the screen calls itself because its
// list needs the same positions to sort by distance.

import { useMemo } from "react";
import GoogleMap, { type MapPin } from "@/components/maps/GoogleMap";
import { coordsOf, type LatLng } from "@/lib/maps";
import { usePlaceCoords } from "@/lib/use-place-coords";

type PitchLike = {
  id: string;
  name: string;
  address: string;
  lat?: number | string | null;
  lng?: number | string | null;
};

/** Stored coordinates where a pitch has them, its address geocoded where not. */
export function usePitchCoords(pitches: PitchLike[]): Map<string, LatLng> {
  const places = useMemo(
    () => pitches.map((p) => ({ id: p.id, coords: coordsOf(p), address: p.address || null })),
    [pitches],
  );
  return usePlaceCoords(places);
}

export default function PitchMap({
  pitches,
  coords,
  pickedPitches = [],
  unaffordableIds,
  selectedId = null,
  onSelect,
  origin = null,
  className,
}: {
  pitches: PitchLike[];
  coords: Map<string, LatLng>;
  /** Post a Match's ranked choices — drawn as 1 / 2 / 3. */
  pickedPitches?: { id: string }[];
  /** Pitches the team can't choose right now — drawn red. */
  unaffordableIds?: Set<string>;
  selectedId?: string | null;
  onSelect: (id: string) => void;
  origin?: LatLng | null;
  className?: string;
}) {
  const pins = useMemo<MapPin[]>(() => pitches.flatMap((p) => {
    const position = coords.get(p.id);
    if (!position) return [];
    const rank = pickedPitches.findIndex((x) => x.id === p.id);
    return [{
      id: p.id,
      position,
      title: p.name,
      tone: rank !== -1 ? "picked" : unaffordableIds?.has(p.id) ? "blocked" : "pitch",
      label: rank !== -1 ? String(rank + 1) : null,
    } satisfies MapPin];
  }), [pitches, coords, pickedPitches, unaffordableIds]);

  return <GoogleMap pins={pins} selectedId={selectedId} onSelect={onSelect} origin={origin} className={className} />;
}
