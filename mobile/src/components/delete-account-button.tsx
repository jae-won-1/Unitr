// The foot of Profile: delete this account — the port of
// components/DeleteAccountPanel.tsx, and what both stores require an app to
// offer. lib/delete-account.ts holds the rule and the call; this is the
// button and the two-step confirmation.
//
// A captain with a squad sees it greyed with the reason (hand the team to a
// co-captain first), per the house convention, so the way out is visible. A
// captain alone in their team is told the team closes too.

import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { accountDeletionCheck, deleteOwnAccount, type DeletionCheck } from '@/lib/delete-account';
import { hardNavigate } from '@/lib/hard-navigate';
import { fonts } from '~/theme';
import { useTheme } from '~/use-theme';

const WARNING =
  'You leave your squad, your saved card is removed and your profile is erased. This can’t be undone.\n\n' +
  'Payment records stay, because Uniter has to keep them — and anything you still owe your team stays owed. ' +
  'Team credit isn’t refunded.';

export function DeleteAccountButton({ userId }: { userId: string }) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const [check, setCheck] = useState<DeletionCheck | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void accountDeletionCheck(userId).then(setCheck);
  }, [userId]);
  const block = check === undefined ? undefined : check.block;

  const run = async () => {
    setBusy(true);
    const res = await deleteOwnAccount();
    if ('error' in res) {
      setBusy(false);
      Alert.alert("Couldn't delete your account", res.error);
      return;
    }
    hardNavigate('/sign-in');
  };

  const teamNote = check?.closesTeam
    ? `\n\nNobody else is in ${check.closesTeam.name}, so the team closes too. Any credit left in it is lost.`
    : '';

  const ask = () =>
    Alert.alert('Delete your account?', WARNING + teamNote, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete account', style: 'destructive', onPress: () => void run() },
    ]);

  const disabled = block !== null || busy;

  return (
    <View style={styles.wrap}>
      <Pressable onPress={ask} disabled={disabled} style={[styles.button, disabled && styles.off]}>
        {busy ? <ActivityIndicator color={theme.textSecondary} /> : <Text style={styles.text}>Delete account</Text>}
      </Pressable>
      {!!block && <Text style={styles.reason}>{block}</Text>}
    </View>
  );
}

const makeStyles = (theme: ReturnType<typeof useTheme>) =>
  StyleSheet.create({
    wrap: { marginTop: 10, marginBottom: 8 },
    button: { paddingVertical: 12, alignItems: 'center' },
    off: { opacity: 0.5 },
    text: { color: '#DC2626', fontFamily: fonts.semibold, fontSize: 14 },
    reason: {
      color: theme.textSecondary,
      fontFamily: fonts.regular,
      fontSize: 12,
      textAlign: 'center',
      lineHeight: 17,
    },
  });
