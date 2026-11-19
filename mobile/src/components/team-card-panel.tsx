// The team card on Team finance — the phone's port of
// components/finance/TeamCardPanel.tsx. What pays for the team's event entries.
//
// Saved with Stripe's PaymentSheet in setup mode on the team's own Stripe
// customer (/api/finance/team-card), so any leader can use, replace or remove
// it. The advice under it is the design: use the DEBIT card of the bank
// account linked above, so what the squad pays in is what the card spends.

import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useStripe } from '@stripe/stripe-react-native';

import { cardLabel, failed, teamCardAction, type TeamCard } from '@/lib/team-finance';
import { paymentIntentIdFrom } from '~/payments';
import { fonts, radius, cardShadow } from '~/theme';
import { useTheme } from '~/use-theme';

export function TeamCardPanel({
  teamId,
  card,
  unavailable,
  onChanged,
}: {
  teamId: string;
  card: TeamCard | null;
  /** Set while supabase_team_card.sql hasn't been run. */
  unavailable?: string;
  onChanged: () => void | Promise<void>;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const { initPaymentSheet, presentPaymentSheet } = useStripe();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const add = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await teamCardAction(teamId, 'setup');
      if (failed(res) || !res.clientSecret) {
        setError(failed(res) ? res.error : "Couldn't start adding the card.");
        return;
      }
      const init = await initPaymentSheet({ merchantDisplayName: 'Uniter', setupIntentClientSecret: res.clientSecret });
      if (init.error) {
        setError(init.error.message);
        return;
      }
      const present = await presentPaymentSheet();
      if (present.error) {
        if (present.error.code !== 'Canceled') setError(present.error.message);
        return;
      }
      // A SetupIntent's secret is "{seti_id}_secret_{…}", like a payment's.
      const saved = await teamCardAction(teamId, 'save', paymentIntentIdFrom(res.clientSecret));
      if (failed(saved)) {
        setError(saved.error);
        return;
      }
      await onChanged();
    } catch {
      setError("Couldn't reach Stripe. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  };

  const remove = () =>
    Alert.alert('Remove the team card?', "Entries can't be paid for until a leader adds one again.", [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          setError(null);
          const res = await teamCardAction(teamId, 'remove');
          setBusy(false);
          if (failed(res)) setError(res.error);
          else await onChanged();
        },
      },
    ]);

  if (unavailable) {
    return (
      <View style={[styles.card, { opacity: 0.6 }]}>
        <Text style={styles.title}>Team card</Text>
        <Text style={styles.small}>{unavailable}</Text>
      </View>
    );
  }

  return (
    <View style={styles.card}>
      <View style={styles.between}>
        <Text style={styles.title}>Team card</Text>
        {card && (
          <Pressable onPress={() => void add()} disabled={busy} hitSlop={8}>
            <Text style={[styles.link, busy && { opacity: 0.5 }]}>Replace</Text>
          </Pressable>
        )}
      </View>

      {card ? (
        <>
          <View style={styles.cardRow}>
            <Ionicons name="card-outline" size={22} color={theme.accentInk} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.cardName}>{cardLabel(card)}</Text>
              <Text style={styles.small}>
                {card.expMonth && card.expYear
                  ? `Expires ${String(card.expMonth).padStart(2, '0')}/${String(card.expYear).slice(-2)} · `
                  : ''}
                Saved by {card.savedByMe ? 'you' : (card.savedByName ?? 'a leader')}
              </Text>
            </View>
          </View>
          {card.funding === 'credit' && (
            <View style={styles.warn}>
              <Text style={styles.warnText}>
                This is a credit card. What your squad pays goes to the team&apos;s bank account, not to this card —
                use that account&apos;s debit card so the two stay together.
              </Text>
            </View>
          )}
          <Text style={[styles.small, { marginTop: 8 }]}>Pays for the team&apos;s event entries. Refunds come back to it.</Text>
          <Pressable onPress={remove} disabled={busy} hitSlop={8} style={{ alignSelf: 'flex-start', marginTop: 10 }}>
            <Text style={[styles.link, { color: theme.danger }]}>Remove card</Text>
          </Pressable>
        </>
      ) : (
        <>
          <Text style={[styles.small, { marginTop: 4, fontSize: 12, lineHeight: 17 }]}>
            The card your team pays for event entries with. Use the debit card of the bank account linked above: what
            your squad pays in goes to that account, so it&apos;s the money this card spends. Any captain or co-captain
            can use it.
          </Text>
          <Pressable onPress={() => void add()} disabled={busy} style={[styles.primary, busy && { opacity: 0.5 }]}>
            {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>Add team card</Text>}
          </Pressable>
        </>
      )}
      {!!error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

const makeStyles = (theme: ReturnType<typeof useTheme>) =>
  StyleSheet.create({
    card: {
      backgroundColor: theme.surface,
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: radius.card,
      padding: 16,
      ...cardShadow,
    },
    between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    title: { color: theme.textPrimary, fontFamily: fonts.semibold, fontSize: 14 },
    link: { color: theme.accentInk, fontFamily: fonts.bold, fontSize: 12 },
    small: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 11, lineHeight: 16 },
    cardRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      marginTop: 8,
      backgroundColor: theme.panel,
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: radius.btn,
      paddingHorizontal: 14,
      paddingVertical: 11,
    },
    cardName: { color: theme.textPrimary, fontFamily: fonts.semibold, fontSize: 14 },
    warn: {
      marginTop: 8,
      backgroundColor: '#FFF6E3',
      borderColor: '#F5DCA6',
      borderWidth: 1,
      borderRadius: radius.btn,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    warnText: { color: '#8A5A00', fontFamily: fonts.regular, fontSize: 11, lineHeight: 16 },
    primary: { backgroundColor: theme.accent, borderRadius: radius.btn, paddingVertical: 12, alignItems: 'center', marginTop: 12 },
    primaryText: { color: '#fff', fontFamily: fonts.bold, fontSize: 14 },
    error: { color: theme.danger, fontFamily: fonts.medium, fontSize: 12, marginTop: 8 },
  });
