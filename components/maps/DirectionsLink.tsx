"use client";

// Opens Google Maps with directions to a place (lib/maps.ts → directionsUrl).
// On a phone that has the Google Maps app, the link opens the app. Renders
// nothing when there is neither a position nor an address to go to.

import { directionsUrl, type LatLng } from "@/lib/maps";

export default function DirectionsLink({ coords, address, name, variant = "pill", className = "" }: {
  coords?: LatLng | null;
  address?: string | null;
  name?: string | null;
  /** pill — a small outlined button on a card; block — a full-width sheet button. */
  variant?: "pill" | "block";
  className?: string;
}) {
  const href = directionsUrl({ coords, address, name });
  if (!href) return null;
  const look = variant === "block"
    ? "w-full justify-center py-3 rounded-btn border border-border bg-surface text-sm font-semibold"
    : "px-3 py-1.5 rounded-full border border-border bg-surface text-xs font-semibold";
  return (
    <a href={href} target="_blank" rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      className={`inline-flex items-center gap-1.5 text-text-primary whitespace-nowrap ${look} ${className}`}>
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#0E7A3C" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polygon points="3 11 22 2 13 21 11 13 3 11"/></svg>
      Directions
    </a>
  );
}
