// "Where are you searching from?" — the phone's copy of the web's
// components/maps/LocationBar.tsx. Use my location (approximate, asks
// permission first) or a typed postcode / area, looked up on Uniter's server
// (lib/geocode.ts), which needs no permission at all.

import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { geocodeQuery } from '@/lib/geocode';
import { fonts, radius } from '~/theme';
import { useTheme } from '~/use-theme';
import type { MapOrigin } from '~/map-origin';

export function LocationBar({ origin, setOrigin, locate, locating }: {
  origin: MapOrigin | null;
  setOrigin: (o: MapOrigin | null) => void;
  locate: () => Promise<string | null>;
  locating: boolean;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function useMine() {
    setError(null);
    setError(await locate());
  }

  async function search() {
    const q = query.trim();
    if (!q) return;
    setError(null);
    setSearching(true);
    const found = await geocodeQuery(q);
    setSearching(false);
    if (!found) { setError(`Couldn't find “${q}”. Try a postcode or a town.`); return; }
    setOrigin({ position: { lat: found.lat, lng: found.lng }, label: found.label.replace(/, UK$/, ''), source: 'search' });
    setQuery('');
  }

  return (
    <View style={{ gap: 6 }}>
      {origin ? (
        <View style={styles.chosen}>
          <Ionicons name={origin.source === 'device' ? 'locate' : 'location'} size={14} color={theme.accentInk} />
          <Text style={styles.chosenText} numberOfLines={1}>Near {origin.label}</Text>
          <Pressable onPress={() => setOrigin(null)} hitSlop={8}>
            <Text style={styles.change}>Change</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.row}>
          <Pressable onPress={useMine} disabled={locating} style={[styles.mine, locating && { opacity: 0.6 }]}>
            {locating
              ? <ActivityIndicator size="small" color="#fff" />
              : <Ionicons name="locate" size={14} color="#fff" />}
            <Text style={styles.mineText}>{locating ? 'Finding you…' : 'Use my location'}</Text>
          </Pressable>
          <View style={styles.searchBox}>
            <TextInput
              value={query}
              onChangeText={setQuery}
              onSubmitEditing={search}
              placeholder="Postcode or area"
              placeholderTextColor={theme.textSecondary}
              returnKeyType="search"
              autoCapitalize="characters"
              editable={!searching}
              style={styles.input}
            />
            <Pressable onPress={search} disabled={searching || !query.trim()} hitSlop={6}>
              {searching
                ? <ActivityIndicator size="small" color={theme.accentInk} />
                : <Text style={[styles.go, !query.trim() && { opacity: 0.4 }]}>Go</Text>}
            </Pressable>
          </View>
        </View>
      )}
      {!!error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

function makeStyles(theme: ReturnType<typeof useTheme>) {
  return StyleSheet.create({
    row: { flexDirection: 'row', gap: 8 },
    mine: {
      flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 9,
      borderRadius: radius.btn, backgroundColor: theme.accent,
    },
    mineText: { color: '#fff', fontFamily: fonts.bold, fontSize: 12 },
    searchBox: {
      flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10,
      borderRadius: radius.btn, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface,
    },
    input: { flex: 1, color: theme.textPrimary, fontFamily: fonts.regular, fontSize: 13, paddingVertical: 7 },
    go: { color: theme.accentInk, fontFamily: fonts.bold, fontSize: 12 },
    chosen: {
      flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 9,
      borderRadius: radius.btn, borderWidth: 1, borderColor: '#B7E8C6', backgroundColor: '#E7F8EC',
    },
    chosenText: { flex: 1, color: theme.accentInk, fontFamily: fonts.semibold, fontSize: 12 },
    change: { color: theme.textSecondary, fontFamily: fonts.semibold, fontSize: 12 },
    error: { color: '#C62828', fontFamily: fonts.regular, fontSize: 11 },
  });
}
