// Opens Google Maps with directions to a place — the phone's copy of the web's
// components/maps/DirectionsLink.tsx, built on the same shared directionsUrl
// (lib/maps.ts). Google's maps/dir URL opens the Google Maps app when it is
// installed (Apple Maps users get the browser). Needs no key and no native
// module, so it ships over the air. Renders nothing with nowhere to go to.

import { Linking, Pressable, StyleSheet, Text } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { directionsUrl, type LatLng } from '@/lib/maps';
import { fonts, radius } from '~/theme';
import { useTheme } from '~/use-theme';

export function DirectionsButton({
  coords,
  address,
  name,
  variant = 'pill',
}: {
  coords?: LatLng | null;
  address?: string | null;
  name?: string | null;
  /** pill — a small outlined button on a card; block — full width, in a sheet. */
  variant?: 'pill' | 'block';
}) {
  const theme = useTheme();
  const url = directionsUrl({ coords, address, name });
  if (!url) return null;
  const block = variant === 'block';
  return (
    <Pressable
      onPress={() => { Linking.openURL(url).catch(() => {}); }}
      hitSlop={6}
      accessibilityRole="link"
      accessibilityLabel={`Directions${name ? ` to ${name}` : ''}`}
      style={({ pressed }) => [
        styles.base,
        block ? styles.block : styles.pill,
        { borderColor: theme.border, backgroundColor: theme.surface, opacity: pressed ? 0.6 : 1 },
      ]}
    >
      <Ionicons name="navigate" size={block ? 15 : 12} color={theme.accentInk} />
      <Text style={[block ? styles.blockText : styles.pillText, { color: theme.textPrimary }]}>Directions</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1 },
  pill: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill },
  block: { alignSelf: 'stretch', paddingVertical: 12, borderRadius: radius.btn },
  pillText: { fontFamily: fonts.semibold, fontSize: 12 },
  blockText: { fontFamily: fonts.semibold, fontSize: 14 },
});
