// What a screen belonging to a switched-off feature (lib/launch-scope.ts)
// shows instead of itself — the port of components/SwitchedOff.tsx. Nothing in
// the app links to these screens while the feature is off; this only catches
// a deep link or a stale route.

import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';

import { OFF_REASON, type Feature } from '@/lib/launch-scope';
import { fonts, radius } from '~/theme';
import { useTheme } from '~/use-theme';

export function SwitchedOff({ feature }: { feature: Feature }) {
  const theme = useTheme();
  const styles = makeStyles(theme);

  return (
    <View style={styles.wrap}>
      <Ionicons name="lock-closed-outline" size={36} color={theme.textSecondary} />
      <Text style={styles.title}>Not in this version</Text>
      <Text style={styles.body}>{OFF_REASON[feature]}</Text>
      <Pressable
        style={({ pressed }) => [styles.button, pressed && { opacity: 0.8 }]}
        onPress={() => router.replace('/')}>
        <Text style={styles.buttonText}>Back to Home</Text>
      </Pressable>
    </View>
  );
}

const makeStyles = (theme: ReturnType<typeof useTheme>) =>
  StyleSheet.create({
    wrap: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 34,
      gap: 13,
      backgroundColor: theme.background,
    },
    title: { color: theme.textPrimary, fontFamily: fonts.bold, fontSize: 20 },
    body: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 14, lineHeight: 21, textAlign: 'center' },
    button: {
      backgroundColor: theme.accent,
      borderRadius: radius.btn,
      paddingVertical: 14,
      paddingHorizontal: 26,
      marginTop: 8,
    },
    buttonText: { color: '#fff', fontFamily: fonts.semibold, fontSize: 15 },
  });
