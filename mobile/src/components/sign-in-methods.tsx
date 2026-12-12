// How this account can be signed into — Profile's Sign-in methods card, the
// phone's copy of components/SignInMethods.tsx.
//
// For accounts that predate Google sign-in, above all ones registered with an
// address that isn't a Google account: an explicit link is the only thing that
// will ever join the two. Connect attaches Google to whoever is signed in.

import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';

import { CANCELLED, connectGoogle, disconnectGoogle, hasGoogleIdentity } from '~/google-auth';
import { cardShadow, fonts, radius } from '~/theme';
import { useTheme } from '~/use-theme';

export function SignInMethods({ userId }: { userId: string }) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const [connected, setConnected] = useState<boolean | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void hasGoogleIdentity().then((has) => {
      if (live) setConnected(has);
    });
    return () => {
      live = false;
    };
  }, [userId]);

  // The identity list wouldn't load — the same silence the web keeps rather
  // than showing a broken panel.
  if (connected === undefined) return null;

  const connect = async () => {
    setError(null);
    setBusy(true);
    const message = await connectGoogle();
    setBusy(false);
    if (message === CANCELLED) return;
    if (message) return setError(message);
    setConnected(await hasGoogleIdentity());
  };

  const disconnect = async () => {
    setError(null);
    setBusy(true);
    const message = await disconnectGoogle();
    setBusy(false);
    if (message) setError(message);
    else setConnected(false);
  };

  return (
    <>
      <Text style={styles.sectionTitle}>Sign-in methods</Text>
      <View style={styles.card}>
        <Text style={styles.body}>
          Your email and password always work. Connecting Google adds a second way into this same
          account — your team, your stats and your payments stay exactly where they are.
        </Text>
        <View style={styles.row}>
          <View style={styles.icon}>
            <Ionicons name="logo-google" size={16} color="#4285F4" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.name}>Google</Text>
            <Text style={[styles.status, connected && { color: theme.accentInk }]}>
              {connected ? 'Connected · you can sign in with Google' : 'Not connected'}
            </Text>
          </View>
          {busy ? (
            <ActivityIndicator color={theme.textSecondary} />
          ) : connected ? (
            <Pressable onPress={disconnect} hitSlop={8}>
              <Text style={[styles.action, { color: theme.danger }]}>Disconnect</Text>
            </Pressable>
          ) : (
            <Pressable onPress={connect} hitSlop={8}>
              <Text style={[styles.action, { color: theme.accentInk }]}>Connect</Text>
            </Pressable>
          )}
        </View>
        {!!error && <Text style={styles.error}>{error}</Text>}
      </View>
    </>
  );
}

const makeStyles = (theme: ReturnType<typeof useTheme>) =>
  StyleSheet.create({
    sectionTitle: {
      color: theme.textSecondary,
      fontFamily: fonts.semibold,
      fontSize: 12,
      textTransform: 'uppercase',
      letterSpacing: 0.7,
      marginTop: 26,
      marginBottom: 10,
    },
    card: {
      backgroundColor: theme.surface,
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: radius.card,
      padding: 15,
      gap: 12,
      ...cardShadow,
    },
    body: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 12, lineHeight: 18 },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 11,
      backgroundColor: theme.background,
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    icon: {
      width: 36,
      height: 36,
      borderRadius: 9,
      backgroundColor: theme.surface,
      borderColor: theme.border,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    name: { color: theme.textPrimary, fontFamily: fonts.semibold, fontSize: 14 },
    status: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 11 },
    action: { fontFamily: fonts.semibold, fontSize: 13 },
    error: { color: theme.danger, fontFamily: fonts.regular, fontSize: 12 },
  });
