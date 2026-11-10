// Links to the terms and privacy policy — the port of components/LegalLinks.tsx.
// The documents live on the website (lib/legal.ts), so the phone opens them in
// the browser rather than keeping a second copy that could drift.

import { Linking, StyleSheet, Text } from 'react-native';

import { PRIVACY_URL, TERMS_URL } from '@/lib/legal';
import { fonts } from '~/theme';
import { useTheme } from '~/use-theme';

/** Under a sign-up button: what pressing it agrees to. */
export function SignUpAgreement() {
  const styles = makeStyles(useTheme());
  return (
    <Text style={styles.note}>
      By continuing you confirm you are 18 or over and agree to the{' '}
      <Text style={styles.link} onPress={() => void Linking.openURL(TERMS_URL)}>Terms</Text> and{' '}
      <Text style={styles.link} onPress={() => void Linking.openURL(PRIVACY_URL)}>Privacy policy</Text>.
    </Text>
  );
}

/** A quiet row of links, for the foot of Profile. */
export function LegalFooterLinks() {
  const styles = makeStyles(useTheme());
  return (
    <Text style={[styles.note, { marginBottom: 24 }]}>
      <Text style={styles.link} onPress={() => void Linking.openURL(TERMS_URL)}>Terms</Text>
      {'  ·  '}
      <Text style={styles.link} onPress={() => void Linking.openURL(PRIVACY_URL)}>Privacy policy</Text>
    </Text>
  );
}

const makeStyles = (theme: ReturnType<typeof useTheme>) =>
  StyleSheet.create({
    note: {
      color: theme.textSecondary,
      fontFamily: fonts.regular,
      fontSize: 12,
      textAlign: 'center',
      marginTop: 12,
      lineHeight: 18,
    },
    link: { color: theme.accentInk, fontFamily: fonts.semibold, textDecorationLine: 'underline' },
  });
