// "Continue with Google" — the phone's GoogleAuthButton.
//
// One tap signs in an existing account or creates a new one, as on the web.
// A new account has no profile yet, so the root Gate sends it to /welcome to
// answer the registration questions; that is why this sits on both Sign in
// and Create an account.

import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';

import { CANCELLED, signInWithGoogle } from '~/google-auth';
import { fonts, radius } from '~/theme';
import { useTheme } from '~/use-theme';

export function GoogleButton({ onError, disabled }: { onError: (message: string | null) => void; disabled?: boolean }) {
  const theme = useTheme();
  const [busy, setBusy] = useState(false);

  const press = async () => {
    onError(null);
    setBusy(true);
    const message = await signInWithGoogle();
    setBusy(false);
    if (message === CANCELLED) return;
    if (message) return onError(message);
    // Signed in. The Gate routes by profile and role from "/".
    router.replace('/');
  };

  return (
    <Pressable
      onPress={press}
      disabled={busy || disabled}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: theme.surface, borderColor: theme.border },
        (busy || pressed || disabled) && { opacity: 0.7 },
      ]}>
      {busy ? (
        <ActivityIndicator color={theme.textPrimary} />
      ) : (
        <View style={styles.row}>
          <Ionicons name="logo-google" size={18} color="#4285F4" />
          <Text style={[styles.text, { color: theme.textPrimary }]}>Continue with Google</Text>
        </View>
      )}
    </Pressable>
  );
}

/** The thin "or" rule between the Google button and the email form. */
export function OrDivider() {
  const theme = useTheme();
  return (
    <View style={styles.dividerRow}>
      <View style={[styles.rule, { backgroundColor: theme.border }]} />
      <Text style={[styles.or, { color: theme.textSecondary }]}>or</Text>
      <View style={[styles.rule, { backgroundColor: theme.border }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  button: { borderWidth: 1, borderRadius: radius.btn, paddingVertical: 14, alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  text: { fontFamily: fonts.semibold, fontSize: 15 },
  dividerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginVertical: 14 },
  rule: { flex: 1, height: 1 },
  or: { fontFamily: fonts.medium, fontSize: 12 },
});
