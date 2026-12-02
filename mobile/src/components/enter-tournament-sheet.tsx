// Enter a tournament — the mobile port of components/EnterTournamentPanel.tsx,
// for the captain or a co-captain.
//
// The buy-in is charged to the TEAM CARD a leader saved in Team finance
// (docs/PAYMENT_PIVOT.md) — the phone has no team credit. The sheet asks
// /api/tournaments/join for the price first (nothing charged), the leader
// confirms the total with the fee and the card, then it is charged. If the
// bank wants an approval it is finished here (handleNextAction — on the
// host's Stripe account for a venue's or a team's event) and the entry
// recorded; the Stripe webhook records it too, so an app that dies after
// paying still ends up entered. Calls are the shared lib/event-entry.ts.

import { useRef, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useStripe } from '@stripe/stripe-react-native';
import { router, type Href } from 'expo-router';

import { fmtFee } from '@/lib/joining-fee';
import { finishEntry, payEntry, quoteEntry, type EntryAnswer } from '@/lib/event-entry';
import { cardLabel } from '@/lib/team-finance';
import { onStripeAccount } from '~/payments';
import { fmtKickoff } from '@/lib/match-dates';
import type { Tournament } from '@/lib/game-feed';
import { fonts, radius } from '~/theme';
import { useTheme } from '~/use-theme';

type Stage =
  | { kind: 'confirm' }
  | { kind: 'waiting' } // paid and approved, the entry not recorded yet
  | { kind: 'done' };

export function EnterTournamentSheet({
  tournament: t,
  teamId,
  teamName,
  onClose,
  onEntered,
}: {
  tournament: Tournament;
  teamId: string;
  teamName: string | null;
  /** Kept for callers; the team card, not the leader's own card, pays. */
  userId?: string;
  onClose: () => void;
  onEntered: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const { handleNextAction } = useStripe();
  const [stage, setStage] = useState<Stage>({ kind: 'confirm' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const buyIn = Math.max(0, t.pricePerTeamPence - t.inviteDiscountPence);
  const organiser = t.organiserAdminName ?? t.organiserTeamName ?? t.pitchName;

  // An approved team-card payment whose entry isn't recorded yet. While it is
  // set, entering means "record what was paid for" — never a second charge.
  // A ref, not state: it's read in the same call that sets it.
  const cardIntent = useRef<{ id: string; account: string | null } | null>(null);
  const [needsCard, setNeedsCard] = useState(false);
  const target = { openMatchId: t.id, teamId, teamName };

  // Every answer the team-card path ends on. Returns true when entered.
  const settle = (answer: EntryAnswer): boolean => {
    if (answer.kind === 'entered' || answer.kind === 'processing') {
      cardIntent.current = null;
      setStage({ kind: 'done' });
      onEntered();
      return true;
    }
    if (answer.kind === 'needs_card') {
      setNeedsCard(true);
      setError(answer.error);
      return false;
    }
    if (answer.kind === 'refused') {
      if (answer.refunded) cardIntent.current = null;
      if (cardIntent.current) {
        // Paid and approved, but not recorded yet — the webhook will; retrying
        // here only records, never charges.
        setStage({ kind: 'waiting' });
        setError("Your payment went through, but the entry isn't confirmed yet. Try again in a moment — you won't be charged twice.");
      } else {
        setError(answer.error);
      }
      return false;
    }
    return false;
  };

  const enterWithTeamCard = async (): Promise<boolean> => {
    setNeedsCard(false);
    if (cardIntent.current) {
      return settle(await finishEntry(target, cardIntent.current.id, cardIntent.current.account));
    }

    const quote = await quoteEntry(target);
    if (quote.kind !== 'quote') return settle(quote);
    if (quote.totals.totalPence > 0) {
      const { buyInPence, feePence, totalPence } = quote.totals;
      const goAhead = await new Promise<boolean>((resolve) => {
        Alert.alert(
          `Pay ${fmtFee(totalPence)}?`,
          `${fmtFee(buyInPence)} buy-in for ${t.title}${feePence > 0 ? `, plus a ${fmtFee(feePence)} service fee` : ''}. ` +
            `Charged to the team card, ${cardLabel(quote.card)}.`,
          [
            { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
            { text: 'Pay', onPress: () => resolve(true) },
          ],
          { cancelable: true, onDismiss: () => resolve(false) },
        );
      });
      if (!goAhead) return false;
    }

    const answer = await payEntry(target);
    if (answer.kind !== 'needs_action') return settle(answer);

    // The bank wants the leader to approve the charge — on the host's account
    // when it is a venue's or a team's event, so the SDK is pointed there.
    const approve = () => handleNextAction(answer.clientSecret);
    const { paymentIntent, error: actionError } = answer.stripeAccountId
      ? await onStripeAccount(answer.stripeAccountId, approve)
      : await approve();
    if (actionError) {
      setError(actionError.message ?? "Your bank didn't approve the payment. Nothing was charged.");
      return false;
    }
    if (paymentIntent) cardIntent.current = { id: answer.paymentIntentId, account: answer.stripeAccountId };
    return settle(await finishEntry(target, answer.paymentIntentId, answer.stripeAccountId));
  };

  const enter = async () => {
    setBusy(true);
    setError(null);
    try {
      await enterWithTeamCard();
    } catch {
      setError("Couldn't reach Uniter. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.scrim} onPress={busy ? undefined : onClose}>
        <Pressable style={styles.sheet} onPress={() => {}}>
          <View style={styles.header}>
            <Text style={styles.title}>{stage.kind === 'done' ? "You're in!" : 'Enter tournament'}</Text>
            <Pressable onPress={onClose} disabled={busy} hitSlop={10}>
              <Ionicons name="close" size={22} color={theme.textSecondary} />
            </Pressable>
          </View>

          <View style={styles.box}>
            <Text style={styles.event}>{t.title}</Text>
            <Text style={styles.sub}>
              {t.pitchName} · {fmtKickoff(t.matchDate, t.startTime)}
            </Text>
            <View style={styles.divider} />
            <Row label="Buy-in (per team)" value={fmtFee(buyIn)} styles={styles} strike={t.inviteDiscountPence > 0 ? fmtFee(t.pricePerTeamPence) : undefined} />
            {t.inviteDiscountPence > 0 && <Row label="Invitation discount" value={`−${fmtFee(t.inviteDiscountPence)}`} styles={styles} accent />}
            <Row label="Teams entered" value={`${t.joinedCount}/${t.maxTeams}`} styles={styles} />
          </View>

          {stage.kind === 'confirm' && (
            <>
              <Text style={styles.body}>
                {buyIn <= 0
                  ? `Nothing to pay — your team is entered as soon as you confirm.`
                  : `The buy-in is charged to your team card and paid to ${organiser}. You'll see the total with the service fee before anything is charged. Afterwards, ask your squad for their shares in Team finance → Settle match fees.`}
              </Text>
              {!!error && <Text style={styles.error}>{error}</Text>}
              {needsCard && (
                <Pressable
                  onPress={() => {
                    onClose();
                    router.push('/finance' as Href);
                  }}
                  style={[styles.saveRow, { justifyContent: 'center' }]}>
                  <Ionicons name="card-outline" size={18} color={theme.accentInk} />
                  <Text style={[styles.saveText, { color: theme.accentInk }]}>Add a team card in Team finance</Text>
                </Pressable>
              )}
              <Pressable onPress={enter} disabled={busy} style={[styles.primary, busy && { opacity: 0.6 }]}>
                {busy ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={styles.primaryText}>{buyIn <= 0 ? 'Enter' : 'Continue'}</Text>
                )}
              </Pressable>
            </>
          )}

          {stage.kind === 'waiting' && (
            <>
              <Text style={styles.body}>
                {busy
                  ? 'Payment taken — entering your team…'
                  : 'Your payment went through, but the entry isn’t confirmed yet. Give it a moment, then try again — you won’t be charged twice.'}
              </Text>
              {!!error && <Text style={styles.error}>{error}</Text>}
              <Pressable onPress={enter} disabled={busy} style={[styles.primary, busy && { opacity: 0.6 }]}>
                {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>Try entering again</Text>}
              </Pressable>
            </>
          )}

          {stage.kind === 'done' && (
            <>
              <Text style={styles.body}>
                {teamName ?? 'Your team'} has entered {t.title}. Everyone in the squad has been asked whether they can
                play. Ask them for their shares in Team finance → Settle match fees. Your games appear on the Calendar
                once the organiser draws up the schedule.
              </Text>
              <Pressable onPress={onClose} style={styles.primary}>
                <Text style={styles.primaryText}>Done</Text>
              </Pressable>
            </>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function Row({
  label,
  value,
  strike,
  accent,
  styles,
}: {
  label: string;
  value: string;
  strike?: string;
  accent?: boolean;
  styles: ReturnType<typeof makeStyles>;
}) {
  return (
    <View style={styles.row}>
      <Text style={[styles.rowLabel, accent && styles.accentText]}>{label}</Text>
      <Text style={[styles.rowValue, accent && styles.accentText]}>
        {strike && <Text style={styles.strike}>{strike} </Text>}
        {value}
      </Text>
    </View>
  );
}

const makeStyles = (theme: ReturnType<typeof useTheme>) =>
  StyleSheet.create({
    scrim: { flex: 1, backgroundColor: theme.scrim, justifyContent: 'flex-end' },
    sheet: {
      backgroundColor: theme.surface,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      padding: 20,
      paddingBottom: 34,
      gap: 12,
    },
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    title: { color: theme.textPrimary, fontFamily: fonts.bold, fontSize: 18 },
    box: { borderWidth: 1, borderColor: theme.border, borderRadius: radius.btn, padding: 14, gap: 6 },
    event: { color: theme.textPrimary, fontFamily: fonts.bold, fontSize: 15 },
    sub: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 12 },
    divider: { height: 1, backgroundColor: theme.border, marginVertical: 4 },
    row: { flexDirection: 'row', justifyContent: 'space-between' },
    rowLabel: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 12 },
    rowValue: { color: theme.textPrimary, fontFamily: fonts.bold, fontSize: 13 },
    accentText: { color: theme.accentInk },
    strike: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 11, textDecorationLine: 'line-through' },
    body: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 13, lineHeight: 19 },
    saveRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    saveText: { color: theme.textPrimary, fontFamily: fonts.medium, fontSize: 13 },
    error: { color: theme.danger, fontFamily: fonts.regular, fontSize: 12 },
    primary: { backgroundColor: theme.accent, borderRadius: radius.btn, paddingVertical: 14, alignItems: 'center' },
    primaryText: { color: '#fff', fontFamily: fonts.bold, fontSize: 15 },
  });
