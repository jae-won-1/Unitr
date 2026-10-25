// Home's quick-action row — the mobile port of components/QuickNav.tsx. Four
// fixed slots, the same for every role and in the same order, so the row is
// muscle memory. A slot the viewer can't use yet is greyed, never removed
// (the house convention): a missing icon shifts everything beside it.
//
// Book a Pitch is open to everyone, as on the web; Post a Match is live for
// captains and co-captains. Tapping a greyed slot says why rather than doing
// nothing. A slot whose feature this build switches off (lib/launch-scope.ts)
// is left out for everyone — the stores reject features that don't work.

import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';

import { isOn } from '@/lib/launch-scope';

import { fonts } from '~/theme';
import { useTheme } from '~/use-theme';

type Item = {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  href?: Href;
  /** Set when greyed: said aloud when the slot is tapped. */
  reason?: string;
};

export function QuickNav({ role }: { role: string }) {
  const theme = useTheme();
  const styles = makeStyles(theme);

  const postMatch: Item =
    role === 'captain'
      ? { label: 'Post a Match', icon: 'football-outline', href: '/post-match' }
      : {
          label: 'Post a Match',
          icon: 'football-outline',
          reason: role === 'new_user' ? 'Join or register a team first.' : 'Only your captain can post a match.',
        };
  const bookPitch: Item = { label: 'Book a Pitch', icon: 'tablet-landscape-outline', href: '/book' };
  const items: Item[] = [
    ...(isOn('friendlies') ? [postMatch] : []),
    ...(isOn('pitchBooking') ? [bookPitch] : []),
    { label: 'Transfer Market', icon: 'swap-horizontal', href: '/transfer' },
    { label: 'Stats', icon: 'stats-chart', href: '/profile' },
  ];

  return (
    <View style={styles.row}>
      {items.map((item) => {
        const disabled = !item.href;
        return (
          <Pressable
            key={item.label}
            onPress={() => (item.href ? router.push(item.href) : Alert.alert(item.label, item.reason))}
            style={[styles.item, disabled && styles.disabled]}>
            <View style={[styles.circle, disabled && styles.circleOff]}>
              <Ionicons name={item.icon} size={24} color={disabled ? theme.textSecondary : '#fff'} />
            </View>
            <Text style={[styles.label, disabled && { color: theme.textSecondary }]} numberOfLines={2}>
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const makeStyles = (theme: ReturnType<typeof useTheme>) =>
  StyleSheet.create({
    row: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, marginTop: 18 },
    item: { flex: 1, alignItems: 'center', gap: 8 },
    disabled: { opacity: 0.5 },
    circle: {
      width: 56,
      height: 56,
      borderRadius: 28,
      backgroundColor: theme.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    circleOff: { backgroundColor: theme.surface2, borderWidth: 1, borderColor: theme.border },
    label: { color: theme.textPrimary, fontFamily: fonts.bold, fontSize: 11, textAlign: 'center', lineHeight: 14 },
  });
