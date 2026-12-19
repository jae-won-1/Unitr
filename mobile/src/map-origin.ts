// Where the person is searching from — their phone's location or a place they
// typed. The phone's copy of the web's lib/map-origin.ts: one value for the
// app session (memory only, never stored or sent to Uniter's server), so a
// place chosen on Home's map holds until the app is closed.
//
// Location is approximate only: app.config.js blocks the fine-location
// permission, which is all "games near me" needs and what the Play
// data-safety form declares.

import { useCallback, useEffect, useState } from 'react';
import * as Location from 'expo-location';
import type { LatLng } from '@/lib/maps';

export type MapOrigin = { position: LatLng; label: string; source: 'device' | 'search' };

let current: MapOrigin | null = null;
const listeners = new Set<(o: MapOrigin | null) => void>();

function publish(o: MapOrigin | null) {
  current = o;
  listeners.forEach((l) => l(o));
}

export function useMapOrigin() {
  const [origin, setState] = useState<MapOrigin | null>(current);
  const [locating, setLocating] = useState(false);

  useEffect(() => {
    listeners.add(setState);
    return () => { listeners.delete(setState); };
  }, []);

  const setOrigin = useCallback((o: MapOrigin | null) => publish(o), []);

  /** Ask for the phone's position. Resolves with a sentence to show, or null
   *  once the origin is set. */
  const locate = useCallback(async (): Promise<string | null> => {
    setLocating(true);
    try {
      const { status, canAskAgain } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        return canAskAgain
          ? 'Uniter needs your location to find games near you. Or type a postcode instead.'
          : 'Location is off for Uniter in your phone’s settings. Type a postcode or area instead.';
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })
        .catch(() => Location.getLastKnownPositionAsync());
      if (!pos) return "Couldn't find your location. Type a postcode or area instead.";
      publish({ position: { lat: pos.coords.latitude, lng: pos.coords.longitude }, label: 'Your location', source: 'device' });
      return null;
    } catch {
      return "Couldn't find your location. Type a postcode or area instead.";
    } finally {
      setLocating(false);
    }
  }, []);

  return { origin, setOrigin, locate, locating };
}
