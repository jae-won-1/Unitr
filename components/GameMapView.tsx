"use client";

// Home's game feed as a map: the same matches and events the list shows,
// under the same type / men's-women's / date filters, pinned where they're
// played. Tapping a pin opens that game's own feed card — with its usual
// Challenge / Enter / Suggest action — plus distance and directions. Below it,
// every game nearest first.
//
// GameFeed owns the filtering and the cards; this only places them.

import { useEffect, useMemo, useState } from "react";
import GoogleMap, { type MapPin } from "@/components/maps/GoogleMap";
import LocationBar from "@/components/maps/LocationBar";
import DirectionsLink from "@/components/maps/DirectionsLink";
import { eventPlace, loadPitchCoords, postPlace, type GamePlace } from "@/lib/game-locations";
import type { MatchPost, Tournament } from "@/lib/game-feed";
import { useMapOrigin } from "@/lib/map-origin";
import { distanceFrom, fmtDistance, type LatLng } from "@/lib/maps";
import { usePlaceCoords } from "@/lib/use-place-coords";

type Item =
  | { kind: "post"; place: GamePlace; post: MatchPost }
  | { kind: "event"; place: GamePlace; t: Tournament };

// Two games at one pitch would sit exactly on top of each other, hiding one.
// Spread repeats on a small ring (~30 m) so each pin can be tapped.
function spreadDuplicates(items: { key: string; position: LatLng }[]): Map<string, LatLng> {
  const out = new Map<string, LatLng>();
  const seen = new Map<string, number>();
  for (const { key, position } of items) {
    const spot = `${position.lat.toFixed(5)},${position.lng.toFixed(5)}`;
    const n = seen.get(spot) ?? 0;
    seen.set(spot, n + 1);
    if (n === 0) { out.set(key, position); continue; }
    const angle = (n * 2 * Math.PI) / 6;
    out.set(key, { lat: position.lat + 0.00027 * Math.cos(angle), lng: position.lng + 0.00043 * Math.sin(angle) });
  }
  return out;
}

export default function GameMapView({ posts, tournaments, renderPost, renderEvent, loading }: {
  posts: MatchPost[];
  tournaments: Tournament[];
  renderPost: (p: MatchPost) => React.ReactNode;
  renderEvent: (t: Tournament) => React.ReactNode;
  loading: boolean;
}) {
  const { origin, setOrigin, locate, locating } = useMapOrigin();
  const [selected, setSelected] = useState<string | null>(null);

  const items = useMemo<Item[]>(() => [
    ...posts.map((post) => ({ kind: "post" as const, place: postPlace(post), post })),
    ...tournaments.map((t) => ({ kind: "event" as const, place: eventPlace(t), t })),
  ], [posts, tournaments]);

  // Stored pitch positions first; only what has none is geocoded by address.
  const pitchIdSig = items.map((i) => i.place.pitchId ?? "").sort().join(",");
  const [pitchCoords, setPitchCoords] = useState<Map<string, LatLng> | null>(null);
  useEffect(() => {
    let cancelled = false;
    loadPitchCoords(items.map((i) => i.place.pitchId).filter(Boolean) as string[])
      .then((m) => { if (!cancelled) setPitchCoords(m); })
      .catch(() => { if (!cancelled) setPitchCoords(new Map()); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pitchIdSig]);

  const inputs = useMemo(() => pitchCoords === null ? [] : items.map((i) => ({
    id: i.place.key,
    coords: i.place.pitchId ? pitchCoords.get(i.place.pitchId) ?? null : null,
    address: i.place.address,
  })), [items, pitchCoords]);
  const coords = usePlaceCoords(inputs);

  const placed = useMemo(
    () => spreadDuplicates(items.flatMap((i) => {
      const position = coords.get(i.place.key);
      return position ? [{ key: i.place.key, position }] : [];
    })),
    [items, coords],
  );

  const pins = useMemo<MapPin[]>(() => items.flatMap((i) => {
    const position = placed.get(i.place.key);
    if (!position) return [];
    return [{
      id: i.place.key,
      position,
      tone: i.kind === "post" ? "match" : "event",
      title: i.kind === "post" ? `${i.post.team} · ${i.post.date}` : i.t.title,
    } satisfies MapPin];
  }), [items, placed]);

  // Nearest first from the chosen location; without one, the feed's own order.
  const from = origin?.position ?? null;
  const ordered = useMemo(() => {
    if (!from) return items;
    return [...items].sort((a, b) => distanceFrom(from, coords.get(a.place.key)) - distanceFrom(from, coords.get(b.place.key)));
  }, [items, coords, from]);

  const selectedItem = items.find((i) => i.place.key === selected) ?? null;
  // A filter change can drop the selected game from view.
  useEffect(() => { if (selected && !selectedItem) setSelected(null); }, [selected, selectedItem]);

  function header(i: Item) {
    const at = coords.get(i.place.key);
    const distance = from && at ? fmtDistance(distanceFrom(from, at)) : null;
    const where = [
      distance,
      i.place.name,
      i.place.optionCount > 1 ? `1st of ${i.place.optionCount} pitch options` : null,
    ].filter(Boolean).join(" · ");
    return (
      <div className="flex items-center justify-between gap-2 mb-1.5 px-1">
        <p className="text-[11px] font-semibold text-accent-ink truncate">{where || "Location to be confirmed"}</p>
        <DirectionsLink coords={at} address={i.place.address} name={i.place.name} />
      </div>
    );
  }

  const card = (i: Item) => (i.kind === "post" ? renderPost(i.post) : renderEvent(i.t));
  const unplaced = pitchCoords !== null && items.length > pins.length;

  return (
    <div className="space-y-3">
      <LocationBar origin={origin} setOrigin={setOrigin} locate={locate} locating={locating} />

      <GoogleMap pins={pins} selectedId={selected} onSelect={setSelected} origin={from} />

      <div className="flex items-center gap-4 text-[11px] text-text-secondary px-1">
        <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-accent" /> Matches</span>
        <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-accent-2" /> Tournaments &amp; events</span>
        {unplaced && <span className="ml-auto">{items.length - pins.length} not on the map</span>}
      </div>

      {loading ? null : items.length === 0 ? (
        <p className="text-xs text-text-secondary text-center py-4">No matches or events to show on the map.</p>
      ) : (
        <>
          {selectedItem ? (
            <div>
              {header(selectedItem)}
              {card(selectedItem)}
            </div>
          ) : (
            <p className="text-[11px] text-text-secondary text-center">Tap a pin to see the game.</p>
          )}

          <p className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-text-secondary pt-2">
            {from ? "Nearest first" : "All games"}
          </p>
          <div className="space-y-4">
            {ordered.filter((i) => i.place.key !== selected).map((i) => (
              <div key={i.place.key}>
                {header(i)}
                {card(i)}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
