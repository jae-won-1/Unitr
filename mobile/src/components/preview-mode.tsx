// Preview mode on the phone (lib/app-env.native.ts): the switch on Profile,
// and the pill that says so on every screen while it's on.
//
// Turning it on asks the PREVIEW server first whether this person is one of
// its testers (/api/preview/access) — everyone else is treated as signed out
// there, which would look like a broken app rather than a no. Either way the
// app restarts, so nothing from one mode is left on screen in the other.

import { useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Updates from 'expo-updates';

import { supabase } from '@/lib/supabase';
import { isPreview, PREVIEW_AVAILABLE, previewApiBaseUrl, savePreviewMode } from '@/lib/app-env';
import { fonts, radius } from '~/theme';
import { useTheme } from '~/use-theme';

const AMBER = '#B45309';

export function PreviewPill() {
  const insets = useSafeAreaInsets();
  return (
    <View pointerEvents="none" style={[styles.pillWrap, { top: insets.top + 2 }]}>
      <Text style={styles.pill}>Preview mode · test payments · card 4242 4242 4242 4242</Text>
    </View>
  );
}

async function restart() {
  try {
    await Updates.reloadAsync();
  } catch {
    // Expo Go and development builds can't reload this way.
    Alert.alert('Restart the app', 'Close Uniter fully and open it again to switch.');
  }
}

async function mayUsePreview(): Promise<{ ok: true } | { ok: false; reason: string }> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    const res = await fetch(`${previewApiBaseUrl()}/api/preview/access`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const body = (await res.json().catch(() => ({}))) as { preview?: boolean; allowed?: boolean };
    if (!body.preview) return { ok: false, reason: "The preview server isn't set up yet." };
    if (!body.allowed) return { ok: false, reason: "Preview mode is only for Uniter's testers." };
    return { ok: true };
  } catch {
    return { ok: false, reason: "Couldn't reach the preview server." };
  }
}

export function PreviewModeSwitch() {
  const theme = useTheme();
  const local = makeStyles(theme);
  const [busy, setBusy] = useState(false);
  const on = isPreview();

  if (!PREVIEW_AVAILABLE) return null;

  const toggle = async (next: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      if (next) {
        const access = await mayUsePreview();
        if (!access.ok) {
          Alert.alert('Preview mode', access.reason);
          return;
        }
      }
      const go = await new Promise<boolean>((resolve) => {
        Alert.alert(
          next ? 'Switch to preview mode?' : 'Back to the live app?',
          next
            ? 'Payments use Stripe test cards (4242 4242 4242 4242) and no real money moves. The teams, players and requests are the real ones, so a test payment marks a real request paid — test with a test team. The app will restart.'
            : 'Payments will be real again. The app will restart.',
          [
            { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
            { text: next ? 'Switch' : 'Go live', onPress: () => resolve(true) },
          ],
          { cancelable: true, onDismiss: () => resolve(false) },
        );
      });
      if (!go) return;
      await savePreviewMode(next);
      await restart();
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={local.card}>
      <View style={{ flex: 1 }}>
        <Text style={local.title}>Preview mode</Text>
        <Text style={local.sub}>
          {on ? 'On — test payments only, no real money.' : 'Try payments with test cards. For testers.'}
        </Text>
      </View>
      {busy ? (
        <ActivityIndicator color={AMBER} />
      ) : (
        <Switch value={on} onValueChange={(v) => void toggle(v)} trackColor={{ true: AMBER }} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  pillWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 1000, elevation: 1000 },
  pill: {
    backgroundColor: AMBER,
    color: '#fff',
    fontSize: 10,
    fontWeight: '700',
    paddingHorizontal: 10,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: 'hidden',
  },
});

const makeStyles = (theme: ReturnType<typeof useTheme>) =>
  StyleSheet.create({
    card: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      backgroundColor: theme.surface,
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: radius.card,
      paddingHorizontal: 16,
      paddingVertical: 14,
    },
    title: { color: theme.textPrimary, fontFamily: fonts.semibold, fontSize: 14 },
    sub: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 12, marginTop: 2 },
  });
