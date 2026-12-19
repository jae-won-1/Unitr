"use client";

// The one map component. Every map screen (Home's games, Book a Pitch, Find a
// Pitch) hands it pins and listens for taps; what a tap opens is the screen's
// business, drawn as an ordinary app card under the map rather than a Google
// popup, so a game's card on the map is the same card as in the list.
//
// Pins are Advanced Markers with our own HTML, which is why a Map ID is needed
// (lib/google-maps.ts). Without an API key it renders a panel saying so; the
// screens' lists keep working either way.

import { useEffect, useMemo, useRef, useState } from "react";
import { GOOGLE_MAPS_MAP_ID, loadMapsLibrary, MAPS_CONFIGURED } from "@/lib/google-maps";
import { DEFAULT_CENTRE, distanceKm, type LatLng } from "@/lib/maps";

export type PinTone = "pitch" | "match" | "event" | "picked" | "blocked";

export type MapPin = {
  id: string;
  position: LatLng;
  tone: PinTone;
  /** Shown as the pin's tooltip and accessible name. */
  title: string;
  /** Short text inside the pin (a rank number); otherwise the tone's icon. */
  label?: string | null;
};

const TONE_BG: Record<PinTone, string> = {
  pitch: "#008000",
  match: "#008000",
  event: "#335FFF",
  picked: "#0B1526",
  blocked: "#E23D3D",
};

const ICONS: Record<PinTone, string> = {
  // Map pin
  pitch: '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>',
  // Ball
  match: '<circle cx="12" cy="12" r="9"/><path d="M12 7l4 3-1.5 4.5h-5L8 10z"/>',
  // Trophy
  event: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6M18 9h1.5a2.5 2.5 0 0 0 0-5H18M4 22h16M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22M18 2H6v7a6 6 0 0 0 12 0V2z"/>',
  picked: '<polyline points="20 6 9 17 4 12"/>',
  blocked: '<path d="M18 6L6 18M6 6l12 12"/>',
};

function pinElement(pin: MapPin, selected: boolean): HTMLElement {
  const size = selected ? 44 : 36;
  const el = document.createElement("div");
  el.style.cssText = [
    `width:${size}px`, `height:${size}px`, `background:${TONE_BG[pin.tone]}`,
    `border:${selected ? 3 : 2}px solid #fff`, "border-radius:50%",
    "display:flex", "align-items:center", "justify-content:center",
    "color:#fff", "font:700 14px/1 system-ui,sans-serif",
    `box-shadow:0 2px 8px rgba(11,21,38,${selected ? 0.5 : 0.35})${selected ? ",0 0 0 4px rgba(0,128,0,0.25)" : ""}`,
    "cursor:pointer", "transition:transform .12s",
  ].join(";");
  if (pin.label) {
    el.textContent = pin.label;
  } else {
    el.innerHTML = `<svg width="${selected ? 18 : 15}" height="${selected ? 18 : 15}" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${ICONS[pin.tone]}</svg>`;
  }
  return el;
}

function originElement(): HTMLElement {
  const el = document.createElement("div");
  el.style.cssText = "width:18px;height:18px;border-radius:50%;background:#335FFF;border:3px solid #fff;box-shadow:0 0 0 6px rgba(51,95,255,0.2),0 1px 4px rgba(11,21,38,0.4)";
  el.title = "Searching from here";
  return el;
}

// When a location is set, frame it with what's around it rather than every pin
// in the country: pins within this radius, or the nearest few if none are.
const NEARBY_KM = 15;

function MapNotice({ title, body, className }: { title: string; body: string; className: string }) {
  return (
    <div className={`${className} rounded-card bg-surface-2 border border-border flex flex-col items-center justify-center text-center px-6 gap-1`}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#5A6478" strokeWidth="2" strokeLinecap="round"><path d="M1 6v16l7-4 8 4 7-4V2l-7 4-8-4-7 4z"/><path d="M8 2v16M16 6v16"/></svg>
      <p className="text-sm font-semibold mt-1">{title}</p>
      <p className="text-xs text-text-secondary">{body}</p>
    </div>
  );
}

export default function GoogleMap({
  pins,
  selectedId = null,
  onSelect,
  origin = null,
  className = "h-[55dvh] min-h-[320px] w-full",
}: {
  pins: MapPin[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  origin?: LatLng | null;
  className?: string;
}) {
  const divRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<google.maps.Map | null>(null);
  const markerLib = useRef<google.maps.MarkerLibrary | null>(null);
  const markers = useRef(new Map<string, { marker: google.maps.marker.AdvancedMarkerElement; key: string }>());
  const originMarker = useRef<google.maps.marker.AdvancedMarkerElement | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");

  // ── Load and create the map once ──
  useEffect(() => {
    if (!MAPS_CONFIGURED || !divRef.current) return;
    let cancelled = false;
    // Google calls this global when the key is refused (wrong referrer, API
    // not enabled, billing off) — otherwise the map just greys out silently.
    (window as unknown as { gm_authFailure?: () => void }).gm_authFailure = () => setStatus("error");
    Promise.all([loadMapsLibrary("maps"), loadMapsLibrary("marker")])
      .then(([{ Map }, marker]) => {
        if (cancelled || !divRef.current) return;
        markerLib.current = marker;
        mapRef.current = new Map(divRef.current, {
          center: DEFAULT_CENTRE,
          zoom: 12,
          mapId: GOOGLE_MAPS_MAP_ID,
          disableDefaultUI: true,
          zoomControl: true,
          clickableIcons: false,
          gestureHandling: "greedy",
        });
        setStatus("ready");
      })
      .catch(() => { if (!cancelled) setStatus("error"); });
    return () => { cancelled = true; };
  }, []);

  // ── Pins: add, restyle and remove in place ──
  useEffect(() => {
    const map = mapRef.current, lib = markerLib.current;
    if (status !== "ready" || !map || !lib) return;
    const seen = new Set<string>();
    for (const pin of pins) {
      seen.add(pin.id);
      const selected = pin.id === selectedId;
      const key = `${pin.position.lat},${pin.position.lng}|${pin.tone}|${pin.label ?? ""}|${pin.title}|${selected}`;
      const existing = markers.current.get(pin.id);
      if (existing?.key === key) continue;
      if (existing) {
        existing.marker.position = pin.position;
        existing.marker.content = pinElement(pin, selected);
        existing.marker.title = pin.title;
        existing.marker.zIndex = selected ? 1000 : null;
        existing.key = key;
        continue;
      }
      const marker = new lib.AdvancedMarkerElement({
        map, position: pin.position, title: pin.title,
        content: pinElement(pin, selected), zIndex: selected ? 1000 : null,
      });
      marker.addListener("click", () => onSelectRef.current?.(pin.id));
      markers.current.set(pin.id, { marker, key });
    }
    markers.current.forEach((m, id) => {
      if (!seen.has(id)) { m.marker.map = null; markers.current.delete(id); }
    });
  }, [pins, selectedId, status]);

  // ── The "searching from here" dot ──
  useEffect(() => {
    const map = mapRef.current, lib = markerLib.current;
    if (status !== "ready" || !map || !lib) return;
    if (!origin) { if (originMarker.current) originMarker.current.map = null; originMarker.current = null; return; }
    if (!originMarker.current) {
      originMarker.current = new lib.AdvancedMarkerElement({ map, position: origin, content: originElement(), zIndex: 900 });
    } else {
      originMarker.current.position = origin;
      originMarker.current.map = map;
    }
  }, [origin, status]);

  // ── Framing: refit when the set of places or the origin changes — not on
  // every selection, which would yank the map away from where the person is. ──
  const pinSet = useMemo(() => pins.map((p) => `${p.id}@${p.position.lat},${p.position.lng}`).sort().join("|"), [pins]);
  const originKey = origin ? `${origin.lat},${origin.lng}` : "";
  useEffect(() => {
    const map = mapRef.current;
    if (status !== "ready" || !map) return;
    const positions = pins.map((p) => p.position);
    let frame: LatLng[] = positions;
    if (origin) {
      const byDistance = [...positions].sort((a, b) => distanceKm(origin, a) - distanceKm(origin, b));
      const near = byDistance.filter((p) => distanceKm(origin, p) <= NEARBY_KM);
      frame = [origin, ...(near.length > 0 ? near : byDistance.slice(0, 3))];
    }
    if (frame.length === 0) { map.setCenter(DEFAULT_CENTRE); map.setZoom(12); return; }
    if (frame.length === 1) { map.setCenter(frame[0]); map.setZoom(14); return; }
    const bounds = new google.maps.LatLngBounds();
    frame.forEach((p) => bounds.extend(p));
    map.fitBounds(bounds, 48);
    // A pin and the origin a street apart would otherwise zoom to the kerb.
    google.maps.event.addListenerOnce(map, "idle", () => { if ((map.getZoom() ?? 0) > 15) map.setZoom(15); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinSet, originKey, status]);

  // ── A selection made outside the map (a list row) brings its pin into view ──
  useEffect(() => {
    const map = mapRef.current;
    if (status !== "ready" || !map || !selectedId) return;
    const pin = pins.find((p) => p.id === selectedId);
    if (pin && !map.getBounds()?.contains(pin.position)) map.panTo(pin.position);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, status]);

  // Markers belong to the map instance; drop them with it.
  useEffect(() => () => {
    markers.current.forEach((m) => { m.marker.map = null; });
    markers.current.clear();
    if (originMarker.current) originMarker.current.map = null;
  }, []);

  if (!MAPS_CONFIGURED) {
    return <MapNotice className={className} title="The map isn't switched on yet" body="Every game and pitch is still in the list." />;
  }
  return (
    <div className={`relative ${className}`}>
      <div ref={divRef} className="absolute inset-0 rounded-card overflow-hidden border border-border bg-surface-2" />
      {status === "loading" && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="w-5 h-5 rounded-full border-2 border-accent border-t-transparent animate-spin" />
        </div>
      )}
      {status === "error" && (
        <MapNotice className="absolute inset-0" title="Couldn't load Google Maps" body="Check your connection and try again. Every game and pitch is still in the list." />
      )}
    </div>
  );
}
