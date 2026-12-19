"use client";

// Where the person is searching from: their device's location, or a place they
// typed. One value for the whole browser tab (sessionStorage), so choosing
// "Hackney" on Home's map still applies on Book a Pitch.
//
// The device location never leaves the browser through Uniter — no route
// receives it and nothing stores it server-side. Google sees the map area it
// draws, as it does for any map (see the privacy policy).

import { useCallback, useEffect, useState } from "react";
import type { LatLng } from "@/lib/maps";

export type MapOrigin = { position: LatLng; label: string; source: "device" | "search" };

const KEY = "unitr_map_origin";
const EVENT = "unitr-map-origin";

function read(): MapOrigin | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as MapOrigin) : null;
  } catch { return null; }
}

function write(origin: MapOrigin | null) {
  try {
    if (origin) sessionStorage.setItem(KEY, JSON.stringify(origin));
    else sessionStorage.removeItem(KEY);
  } catch { /* storage blocked — the value still lives in state */ }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: origin }));
}

function locationError(err: GeolocationPositionError): string {
  switch (err.code) {
    case err.PERMISSION_DENIED: return "Location is blocked for this site. Type a postcode or area instead.";
    case err.TIMEOUT: return "Couldn't find your location in time. Try again, or type a postcode.";
    default: return "Couldn't find your location. Type a postcode or area instead.";
  }
}

export function useMapOrigin() {
  const [origin, setState] = useState<MapOrigin | null>(null);
  const [locating, setLocating] = useState(false);

  useEffect(() => {
    setState(read());
    const onChange = (e: Event) => setState((e as CustomEvent<MapOrigin | null>).detail ?? null);
    window.addEventListener(EVENT, onChange);
    return () => window.removeEventListener(EVENT, onChange);
  }, []);

  const setOrigin = useCallback((o: MapOrigin | null) => { setState(o); write(o); }, []);

  /** Ask the browser for the device's position. Resolves with an error
   *  sentence to show, or null once the origin is set. */
  const locate = useCallback((): Promise<string | null> => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      return Promise.resolve("This browser can't share your location. Type a postcode or area instead.");
    }
    setLocating(true);
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setLocating(false);
          setOrigin({ position: { lat: pos.coords.latitude, lng: pos.coords.longitude }, label: "Your location", source: "device" });
          resolve(null);
        },
        (err) => { setLocating(false); resolve(locationError(err)); },
        { enableHighAccuracy: false, timeout: 10000, maximumAge: 5 * 60 * 1000 },
      );
    });
  }, [setOrigin]);

  return { origin, setOrigin, locate, locating };
}
