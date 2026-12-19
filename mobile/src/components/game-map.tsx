// Home's games on a map — the phone's copy of the web's components/GameMapView.
// The same matches and events the feed is filtered to, pinned where they're
// played (lib/game-locations.ts: a post at its first pitch option, an event at
// its pitch or Uniter's typed address). Tapping a pin opens that game's own
// feed card, action included, with distance and Directions; below it, every
// game nearest first. The feed owns the filters and the cards.
//
// Positions: a pitch's stored lat/lng, else the address looked up on Uniter's
// server (lib/geocode.ts) — never stored. Google Maps on Android needs a key
// built into the app (app.config.js); a build without one shows a panel
// instead of crashing, and the list below still works.

import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, PROVIDER_GOOGLE } from 'react-native-maps';
import Constants from 'expo-constants';
import Ionicons from '@expo/vector-icons/Ionicons';
import { eventPlace, loadPitchCoords, postPlace, type GamePlace } from '@/lib/game-locations';
import type { MatchPost, Tournament } from '@/lib/game-feed';
import { geocodeOnServer } from '@/lib/geocode';
import { DEFAULT_CENTRE, distanceFrom, distanceKm, fmtDistance, type LatLng } from '@/lib/maps';
import { useMapOrigin } from '~/map-origin';
import { LocationBar } from '~/components/location-bar';
import { DirectionsButton } from '~/components/directions-button';
import { fonts, radius } from '~/theme';
import { useTheme } from '~/use-theme';

const extra = (Constants.expoConfig?.extra ?? {}) as { mapsAndroid?: boolean; mapsIos?: boolean };
/** Android needs Google's key in the build; iOS shows Apple Maps unless one was given. */
const MAPS_ON = Platform.OS === 'android' ? !!extra.mapsAndroid : Platform.OS === 'ios';
const PROVIDER = Platform.OS === 'android' || extra.mapsIos ? PROVIDER_GOOGLE : undefined;

const NEARBY_KM = 15;

type Item =
  | { kind: 'post'; place: GamePlace; post: MatchPost }
  | { kind: 'event'; place: GamePlace; t: Tournament };

// Two games at one pitch would hide each other; spread repeats on a small ring.
function spread(items: { key: string; position: LatLng }[]): Map<string, LatLng> {
  const out = new Map<string, LatLng>();
  const seen = new Map<string, number>();
  for (const { key, position } of items) {
    const spot = `${position.lat.toFixed(5)},${position.lng.toFixed(5)}`;
    const n = seen.get(spot) ?? 0;
    seen.set(spot, n + 1);
    if (n === 0) { out.set(key, position); continue; }
    const a = (n * 2 * Math.PI) / 6;
    out.set(key, { lat: position.lat + 0.00027 * Math.cos(a), lng: position.lng + 0.00043 * Math.sin(a) });
  }
  return out;
}

const toMap = (p: LatLng) => ({ latitude: p.lat, longitude: p.lng });

export function GameMap({ posts, tournaments, renderPost, renderEvent, loading }: {
  posts: MatchPost[];
  tournaments: Tournament[];
  renderPost: (p: MatchPost) => React.ReactNode;
  renderEvent: (t: Tournament) => React.ReactNode;
  loading: boolean;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const { origin, setOrigin, locate, locating } = useMapOrigin();
  const [selected, setSelected] = useState<string | null>(null);
  const mapRef = useRef<MapView>(null);

  const items = useMemo<Item[]>(() => [
    ...posts.map((post) => ({ kind: 'post' as const, place: postPlace(post), post })),
    ...tournaments.map((t) => ({ kind: 'event' as const, place: eventPlace(t), t })),
  ], [posts, tournaments]);

  // Stored pitch positions first; only what has none is looked up by address.
  const sig = items.map((i) => `${i.place.key}|${i.place.pitchId ?? ''}|${i.place.address ?? ''}`).join('\n');
  const [coords, setCoords] = useState<Map<string, LatLng>>(new Map());
  const [resolved, setResolved] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setResolved(false);
    (async () => {
      const pitchCoords = await loadPitchCoords(items.map((i) => i.place.pitchId).filter(Boolean) as string[])
        .catch(() => new Map<string, LatLng>());
      const out = new Map<string, LatLng>();
      const missing: Item[] = [];
      for (const i of items) {
        const at = i.place.pitchId ? pitchCoords.get(i.place.pitchId) : undefined;
        if (at) out.set(i.place.key, at);
        else if (i.place.address) missing.push(i);
      }
      if (missing.length > 0) {
        const found = await geocodeOnServer(missing.map((i) => i.place.address!)).catch(() => new Map());
        for (const i of missing) {
          const a = found.get(i.place.address!.trim());
          if (a) out.set(i.place.key, { lat: a.lat, lng: a.lng });
        }
      }
      if (!cancelled) { setCoords(out); setResolved(true); }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  const placed = useMemo(
    () => spread(items.flatMap((i) => {
      const position = coords.get(i.place.key);
      return position ? [{ key: i.place.key, position }] : [];
    })),
    [items, coords],
  );

  const from = origin?.position ?? null;
  const ordered = useMemo(() => (from
    ? [...items].sort((a, b) => distanceFrom(from, coords.get(a.place.key)) - distanceFrom(from, coords.get(b.place.key)))
    : items), [items, coords, from]);

  const selectedItem = items.find((i) => i.place.key === selected) ?? null;
  useEffect(() => { if (selected && !selectedItem) setSelected(null); }, [selected, selectedItem]);

  // Frame the pins — around the chosen location if there is one — when the
  // places or the origin change, never on a selection.
  const pinSet = [...placed.entries()].map(([k, p]) => `${k}@${p.lat},${p.lng}`).sort().join('|');
  const originKey = from ? `${from.lat},${from.lng}` : '';
  const [mapReady, setMapReady] = useState(false);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const positions = [...placed.values()];
    let frame = positions;
    if (from) {
      const byDistance = [...positions].sort((a, b) => distanceKm(from, a) - distanceKm(from, b));
      const near = byDistance.filter((p) => distanceKm(from, p) <= NEARBY_KM);
      frame = [from, ...(near.length > 0 ? near : byDistance.slice(0, 3))];
    }
    if (frame.length === 0) frame = [DEFAULT_CENTRE];
    if (frame.length === 1) {
      map.animateToRegion({ ...toMap(frame[0]), latitudeDelta: 0.04, longitudeDelta: 0.04 }, 300);
    } else {
      map.fitToCoordinates(frame.map(toMap), { edgePadding: { top: 60, right: 60, bottom: 60, left: 60 }, animated: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinSet, originKey, mapReady]);

  function header(i: Item) {
    const at = coords.get(i.place.key);
    const distance = from && at ? fmtDistance(distanceFrom(from, at)) : null;
    const where = [distance, i.place.name, i.place.optionCount > 1 ? `1st of ${i.place.optionCount} pitch options` : null]
      .filter(Boolean).join(' · ');
    return (
      <View style={styles.itemHead}>
        <Text style={styles.itemWhere} numberOfLines={1}>{where || 'Location to be confirmed'}</Text>
        <DirectionsButton coords={at} address={i.place.address} name={i.place.name} />
      </View>
    );
  }
  const card = (i: Item) => (i.kind === 'post' ? renderPost(i.post) : renderEvent(i.t));
  const unplaced = resolved ? items.length - placed.size : 0;

  return (
    <View style={{ gap: 10 }}>
      <LocationBar origin={origin} setOrigin={setOrigin} locate={locate} locating={locating} />

      {MAPS_ON ? (
        <View style={styles.mapBox}>
          <MapView
            ref={mapRef}
            provider={PROVIDER}
            style={StyleSheet.absoluteFill}
            initialRegion={{ ...toMap(DEFAULT_CENTRE), latitudeDelta: 0.15, longitudeDelta: 0.15 }}
            onMapReady={() => setMapReady(true)}
            toolbarEnabled={false}
            showsPointsOfInterests={false}
            moveOnMarkerPress={false}
          >
            {items.map((i) => {
              const position = placed.get(i.place.key);
              if (!position) return null;
              const on = i.place.key === selected;
              return (
                <Marker
                  key={`${i.place.key}:${on ? 1 : 0}`}
                  coordinate={toMap(position)}
                  onPress={() => setSelected(i.place.key)}
                  title={i.kind === 'post' ? i.post.team : i.t.title}
                  zIndex={on ? 1000 : 1}
                  anchor={{ x: 0.5, y: 0.5 }}
                >
                  <View style={[
                    styles.pin,
                    { backgroundColor: i.kind === 'post' ? theme.accent : theme.accent2 },
                    on && styles.pinOn,
                  ]}>
                    <View style={styles.pinDot} />
                  </View>
                </Marker>
              );
            })}
            {from && (
              <Marker coordinate={toMap(from)} anchor={{ x: 0.5, y: 0.5 }} zIndex={900} tappable={false}>
                <View style={styles.origin} />
              </Marker>
            )}
          </MapView>
        </View>
      ) : (
        <View style={[styles.mapBox, styles.off]}>
          <Ionicons name="map-outline" size={22} color={theme.textSecondary} />
          <Text style={styles.offTitle}>The map isn&apos;t switched on in this version</Text>
          <Text style={styles.offBody}>Every game is still listed below.</Text>
        </View>
      )}

      <View style={styles.legend}>
        <View style={styles.legendItem}><View style={[styles.legendDot, { backgroundColor: theme.accent }]} /><Text style={styles.legendText}>Matches</Text></View>
        <View style={styles.legendItem}><View style={[styles.legendDot, { backgroundColor: theme.accent2 }]} /><Text style={styles.legendText}>Tournaments &amp; events</Text></View>
        {unplaced > 0 && <Text style={[styles.legendText, { marginLeft: 'auto' }]}>{unplaced} not on the map</Text>}
      </View>

      {loading ? null : items.length === 0 ? (
        <Text style={styles.hint}>No games to show on the map.</Text>
      ) : (
        <>
          {selectedItem ? (
            <View>
              {header(selectedItem)}
              {card(selectedItem)}
            </View>
          ) : MAPS_ON ? (
            <Text style={styles.hint}>Tap a pin to see the game.</Text>
          ) : null}
          <Text style={styles.section}>{from ? 'NEAREST FIRST' : 'ALL GAMES'}</Text>
          {ordered.filter((i) => i.place.key !== selected).map((i) => (
            <View key={i.place.key}>
              {header(i)}
              {card(i)}
            </View>
          ))}
        </>
      )}
    </View>
  );
}

/** The List | Map switch above the feed. */
export function FeedViewSwitch({ value, onChange }: { value: 'list' | 'map'; onChange: (v: 'list' | 'map') => void }) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  return (
    <View style={styles.switch}>
      {(['list', 'map'] as const).map((v) => (
        <Pressable key={v} onPress={() => onChange(v)} style={[styles.switchItem, value === v && { backgroundColor: theme.accent }]}>
          <Text style={[styles.switchText, value === v && { color: '#fff' }]}>{v === 'list' ? 'List' : 'Map'}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function makeStyles(theme: ReturnType<typeof useTheme>) {
  return StyleSheet.create({
    mapBox: {
      height: 340, borderRadius: radius.card, overflow: 'hidden',
      borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface2,
    },
    off: { alignItems: 'center', justifyContent: 'center', gap: 4, paddingHorizontal: 24 },
    offTitle: { color: theme.textPrimary, fontFamily: fonts.semibold, fontSize: 14, textAlign: 'center', marginTop: 4 },
    offBody: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 12, textAlign: 'center' },
    pin: {
      width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: '#fff',
      alignItems: 'center', justifyContent: 'center',
    },
    pinOn: { width: 34, height: 34, borderRadius: 17, borderWidth: 3 },
    pinDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#fff' },
    origin: {
      width: 16, height: 16, borderRadius: 8, backgroundColor: '#335FFF', borderWidth: 3, borderColor: '#fff',
    },
    legend: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 2 },
    legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    legendDot: { width: 10, height: 10, borderRadius: 5 },
    legendText: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 11 },
    hint: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 12, textAlign: 'center' },
    section: {
      color: theme.textSecondary, fontFamily: fonts.extrabold, fontSize: 11, letterSpacing: 0.8, marginTop: 6,
    },
    itemHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6, paddingHorizontal: 2 },
    itemWhere: { flex: 1, color: theme.accentInk, fontFamily: fonts.semibold, fontSize: 11 },
    switch: {
      flexDirection: 'row', alignSelf: 'flex-start', padding: 3, borderRadius: radius.btn,
      borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface,
    },
    switchItem: { paddingHorizontal: 14, paddingVertical: 5, borderRadius: 9 },
    switchText: { color: theme.textSecondary, fontFamily: fonts.semibold, fontSize: 12 },
  });
}
