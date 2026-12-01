// The team card on Team finance — the phone's port of
// components/finance/TeamCardPanel.tsx. What pays for the team's event entries.
//
// Saved with Stripe's PaymentSheet in setup mode on the team's own Stripe
// customer (/api/finance/team-card), so any leader can use, change or unlink
// it. The advice under it is the design: use the DEBIT card of the bank
// account linked above, so what the squad pays in is what the card spends.
//
// With a card saved the panel is one row naming it; tapping it opens the
// card's details with Change card and Unlink card.

import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useStripe } from '@stripe/stripe-react-native';

import { cardLabel, failed, teamCardAction, type TeamCard } from '@/lib/team-finance';
import { Sheet } from '~/components/finance-sheets';
import { paymentIntentIdFrom } from '~/payments';
import { fonts, radius, cardShadow } from '~/theme';
import { useTheme } from '~/use-theme';

const expiry = (c: TeamCard) =>
  c.expMonth && c.expYear ? `${String(c.expMonth).padStart(2, '0')}/${String(c.expYear).slice(-2)}` : null;

const fundingLabel = (f: string | null) =>
  f === 'debit' ? 'Debit card' : f === 'credit' ? 'Credit card' : f === 'prepaid' ? 'Prepaid card' : 'Card';

// Stripe's PaymentSheet can't present while our own Modal is still sliding
// away (iOS refuses a second presentation), so Change card waits this long.
const MODAL_CLOSE_MS = 450;

export function TeamCardPanel({
  teamId,
  card: loaded,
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

  // What the last save or unlink returned, shown at once rather than waiting
  // on the dashboard to reload; the next load replaces it.
  const [card, setCard] = useState<TeamCard | null>(loaded);
  useEffect(() => setCard(loaded), [loaded]);

  const [showDetails, setShowDetails] = useState(false);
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
      if (saved.card) setCard(saved.card);
      await onChanged();
    } catch {
      setError("Couldn't reach Stripe. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  };

  const change = () => {
    setShowDetails(false);
    setTimeout(() => void add(), MODAL_CLOSE_MS);
  };

  const unlink = () => {
    if (!card) return;
    Alert.alert(`Unlink ${cardLabel(card)}?`, "Entries can't be paid for until a leader adds a card again.", [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Unlink',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          setError(null);
          const res = await teamCardAction(teamId, 'remove');
          setBusy(false);
          if (failed(res)) {
            setError(res.error);
            return;
          }
          setCard(null);
          setShowDetails(false);
          await onChanged();
        },
      },
    ]);
  };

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
      <Text style={styles.title}>Team card</Text>

      {card ? (
        <Pressable
          onPress={() => {
            setError(null);
            setShowDetails(true);
          }}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={`Team card ${cardLabel(card)}. Manage`}
          style={({ pressed }) => [styles.cardRow, (pressed || busy) && { opacity: 0.6 }]}>
          <Ionicons name="card-outline" size={22} color={theme.accentInk} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.cardName}>{cardLabel(card)}</Text>
            <Text style={styles.small}>
              {expiry(card) ? `Expires ${expiry(card)} · ` : ''}Pays for event entries
            </Text>
          </View>
          {busy ? (
            <ActivityIndicator color={theme.accentInk} />
          ) : (
            <>
              <Text style={styles.link}>Manage</Text>
              <Ionicons name="chevron-forward" size={16} color={theme.textSecondary} />
            </>
          )}
        </Pressable>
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
      {!!error && !showDetails && <Text style={styles.error}>{error}</Text>}

      {showDetails && card && (
        <Sheet
          title="Team card"
          subtitle="Pays for the team's event entries. Refunds come back to it."
          onClose={() => {
            if (!busy) setShowDetails(false);
          }}
          footer={
            <View style={{ gap: 8 }}>
              <Pressable onPress={change} disabled={busy} style={[styles.primary, { marginTop: 0 }, busy && { opacity: 0.5 }]}>
                <Text style={styles.primaryText}>Change card</Text>
              </Pressable>
              <Pressable onPress={unlink} disabled={busy} style={[styles.secondary, busy && { opacity: 0.5 }]}>
                {busy ? (
                  <ActivityIndicator color={theme.danger} />
                ) : (
                  <Text style={[styles.primaryText, { color: theme.danger }]}>Unlink card</Text>
                )}
              </Pressable>
            </View>
          }>
          <View style={[styles.cardRow, { marginTop: 0 }]}>
            <Ionicons name="card-outline" size={22} color={theme.accentInk} />
            <Text style={styles.cardName}>{cardLabel(card)}</Text>
          </View>
          <View style={styles.details}>
            <DetailRow label="Type" value={fundingLabel(card.funding)} styles={styles} />
            {expiry(card) && <DetailRow label="Expires" value={expiry(card)!} styles={styles} />}
            <DetailRow
              label="Added by"
              value={card.savedByMe ? 'You' : (card.savedByName ?? 'A leader')}
              styles={styles}
              last
            />
          </View>
          {card.funding === 'credit' && (
            <View style={[styles.warn, { marginTop: 0 }]}>
              <Text style={styles.warnText}>
                This is a credit card. What your squad pays goes to the team&apos;s bank account, not to this card —
                use that account&apos;s debit card so the two stay together.
              </Text>
            </View>
          )}
          {!!error && <Text style={[styles.error, { marginTop: 0, textAlign: 'center' }]}>{error}</Text>}
        </Sheet>
      )}
    </View>
  );
}

function DetailRow({
  label,
  value,
  styles,
  last,
}: {
  label: string;
  value: string;
  styles: ReturnType<typeof makeStyles>;
  last?: boolean;
}) {
  return (
    <View style={[styles.detailRow, last && { borderBottomWidth: 0 }]}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={styles.detailValue}>{value}</Text>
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
    details: { borderColor: theme.border, borderWidth: 1, borderRadius: radius.btn },
    detailRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderBottomColor: theme.border,
      borderBottomWidth: 1,
    },
    detailLabel: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 12 },
    detailValue: { color: theme.textPrimary, fontFamily: fonts.semibold, fontSize: 12 },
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
    secondary: {
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: radius.btn,
      paddingVertical: 12,
      alignItems: 'center',
    },
    primaryText: { color: '#fff', fontFamily: fonts.bold, fontSize: 14 },
    error: { color: theme.danger, fontFamily: fonts.medium, fontSize: 12, marginTop: 8 },
  });
