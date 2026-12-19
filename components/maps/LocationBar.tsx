"use client";

// "Where are you searching from?" — the device's location, or a postcode / area
// the person types. Sets the tab-wide origin (lib/map-origin.ts) that every
// map centres on and every list measures distance from.

import { useState } from "react";
import { geocodePlace, MAPS_CONFIGURED } from "@/lib/google-maps";
import type { MapOrigin } from "@/lib/map-origin";

export default function LocationBar({ origin, setOrigin, locate, locating }: {
  origin: MapOrigin | null;
  setOrigin: (o: MapOrigin | null) => void;
  locate: () => Promise<string | null>;
  locating: boolean;
}) {
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function useMine() {
    setError(null);
    setError(await locate());
  }

  async function search(e: React.FormEvent) {
    e.preventDefault();
    const q = query.trim();
    if (!q) return;
    setError(null);
    setSearching(true);
    const found = await geocodePlace(q);
    setSearching(false);
    if (!found) { setError(`Couldn't find “${q}”. Try a postcode or a town.`); return; }
    setOrigin({ position: found.position, label: found.label.replace(/, UK$/, ""), source: "search" });
    setQuery("");
  }

  return (
    <div className="space-y-2">
      {origin ? (
        <div className="flex items-center gap-2 bg-accent/10 border border-accent/30 rounded-btn px-3 py-2">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#0E7A3C" strokeWidth="2.2" strokeLinecap="round" className="flex-shrink-0">
            {origin.source === "device"
              ? <><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="7"/></>
              : <><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></>}
          </svg>
          <p className="text-xs font-semibold text-accent-ink truncate flex-1">Near {origin.label}</p>
          <button type="button" onClick={() => setOrigin(null)} className="text-xs font-semibold text-text-secondary flex-shrink-0">
            Change
          </button>
        </div>
      ) : (
        <div className="flex gap-2">
          <button type="button" onClick={useMine} disabled={locating}
            className="flex items-center gap-1.5 px-3 py-2 rounded-btn bg-accent text-white text-xs font-bold whitespace-nowrap disabled:opacity-60 flex-shrink-0">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="7"/></svg>
            {locating ? "Finding you…" : "Use my location"}
          </button>
          {/* Typing a place needs Google's geocoder; without a key it's greyed. */}
          <form onSubmit={search} className="flex-1 min-w-0 relative">
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)}
              disabled={!MAPS_CONFIGURED || searching}
              placeholder={MAPS_CONFIGURED ? "Postcode or area" : "Map not set up"}
              aria-label="Search near a postcode or area"
              className="w-full bg-background border border-border rounded-btn pl-3 pr-12 py-2 text-xs text-text-primary placeholder:text-text-secondary outline-none focus:border-accent/50 disabled:opacity-60" />
            <button type="submit" disabled={!MAPS_CONFIGURED || searching || !query.trim()}
              className="absolute right-1 top-1/2 -translate-y-1/2 px-2.5 py-1 rounded-lg text-[11px] font-bold text-accent-ink disabled:opacity-40">
              {searching ? "…" : "Go"}
            </button>
          </form>
        </div>
      )}
      {error && <p className="text-[11px] text-red-600">{error}</p>}
    </div>
  );
}
