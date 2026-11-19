// Enter a tournament — the mobile port of components/EnterTournamentPanel.tsx,
// for the captain or a co-captain.
//
// The entry itself is the same server call the web makes: /api/tournaments/join
// checks the caller leads the team, re-applies any invitation discount, takes
// the buy-in from the team's account, enters the team and asks every squad
// member whether they can play. This sheet only confirms and reports.
//
// Where it differs from the web is the shortfall. The web offers a free-amount
// top-up of team credit; the phone offers to pay exactly the difference,
// named as what it is for — "£6 towards the £40 buy-in for Winter Cup" — and
// then enters automatically. It is the same money path underneath (a payment
// into the team's account via /api/create-credits-intent, credited by the
// Stripe webhook, then the buy-in taken from it), but no screen on the phone
// presents a balance to add money to, which is what an App Store reviewer
// reads as a digital wallet. See mobile/PORTED.md, Phase 3.
//
// On linked finance (lib/finance-mode.native.ts) none of that applies: the
// buy-in is charged to the TEAM CARD a leader saved in Team finance. The sheet
// asks for the price first (nothing charged), the leader confirms the total
// with the fee and the card, then it is charged. If the bank wants an
// approval it is finished here (handleNextAction) and the entry recorded; the
// Stripe webhook records it too. Calls are the shared lib/event-entry.ts.

import { useRef, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useStripe } from '@stripe/stripe-react-native';

import { supabase } from '@/lib/supabase';
import { authedPost } from '@/lib/authed-fetch';
import { waitForCredit } from '@/lib/credit-sync';
import { fmtFee } from '@/lib/joining-fee';
import { LINKED_FINANCE } from '@/lib/finance-mode';
import { finishEntry, payEntry, quoteEntry, type EntryAnswer } from '@/lib/event-entry';
import { cardLabel } from '@/lib/team-finance';
import { router, type Href } from 'expo-router';
import { TEAM_CREDIT_NON_REFUNDABLE } from '@/lib/team-credit-terms';
import { fmtKickoff } from '@/lib/match-dates';
import type { Tournament } from '@/lib/game-feed';
import { fonts, radius } from '~/theme';
import { useTheme } from '~/use-theme';
import { paymentIntentIdFrom, useSaveCardChoice } from '~/payments';
import { TopUpSheet } from '~/components/top-up-sheet';
import { TOP_UP } from '~/store-review';

type Stage =
  | { kind: 'confirm' }
  | { kind: 'short'; availablePence: number; shortPence: number }
  | { kind: 'waiting' } // paid, waiting for the payment to land before entering
  | { kind: 'done' };

// /api/create-credits-intent's minimum.
const MIN_PAYMENT_PENCE = 100;

export function EnterTournamentSheet({
  tournament: t,
  teamId,
  teamName,
  userId,
  onClose,
  onEntered,
}: {
  tournament: Tournament;
  teamId: string;
  teamName: string | null;
  userId: string;
  onClose: () => void;
  onEntered: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const { initPaymentSheet, presentPaymentSheet, handleNextAction } = useStripe();
  const saveCard = useSaveCardChoice(userId);
  const [stage, setStage] = useState<Stage>({ kind: 'confirm' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set once a shortfall payment has gone through. From then on a refusal for
  // want of funds means the payment hasn't landed yet — never an invitation
  // to pay again, which is how someone tapping twice would be charged twice.
  // A ref, not state: it's read in the same call that sets it.
  const paid = useRef(false);
  // Testing builds pay a shortfall the web's way — the Top Up sheet, pre-filled
  // with the gap — then retry by themselves (TOP_UP, src/store-review.ts).
  // Store builds keep the named payment below.
  const [topUpOpen, setTopUpOpen] = useState(false);
  const afterTopUp = async (didPay: boolean) => {
    setTopUpOpen(false);
    if (!didPay) return;
    paid.current = true;
    setBusy(true);
    setError(null);
    try {
      await tryEnter();
    } catch {
      setError("Couldn't reach Uniter. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const buyIn = Math.max(0, t.pricePerTeamPence - t.inviteDiscountPence);
  const organiser = t.organiserAdminName ?? t.organiserTeamName ?? t.pitchName;

  // Linked finance: an approved team-card payment whose entry isn't recorded
  // yet. While it is set, entering means "record what was paid for" — never a
  // second charge.
  const cardIntent = useRef<string | null>(null);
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
    if (cardIntent.current) return settle(await finishEntry(target, cardIntent.current));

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

    // The bank wants the leader to approve the charge.
    const { paymentIntent, error: actionError } = await handleNextAction(answer.clientSecret);
    if (actionError) {
      setError(actionError.message ?? "Your bank didn't approve the payment. Nothing was charged.");
      return false;
    }
    if (paymentIntent) cardIntent.current = answer.paymentIntentId;
    return settle(await finishEntry(target, answer.paymentIntentId));
  };

  // One attempt at entering. Returns true when entered.
  const tryEnter = async (): Promise<boolean> => {
    if (LINKED_FINANCE) return enterWithTeamCard();
    const res = await authedPost('/api/tournaments/join', { openMatchId: t.id, teamId, teamName });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setStage({ kind: 'done' });
      onEntered();
      return true;
    }
    // A team that has never had money paid in has no account row yet — the
    // same position as having nothing available.
    if (data.error === 'INSUFFICIENT_CREDIT' || data.error === 'No credit account for this team.') {
      if (paid.current) {
        setStage({ kind: 'waiting' });
        setError('Your payment hasn’t arrived yet — try again in a minute.');
        return false;
      }
      const available = typeof data.available === 'number' ? Math.max(0, data.available) : 0;
      setStage({ kind: 'short', availablePence: available, shortPence: Math.max(0, buyIn - available) });
      return false;
    }
    setError(data.error ?? "Couldn't enter the tournament. Please try again.");
    return false;
  };

  const enter = async () => {
    setBusy(true);
    setError(null);
    try {
      await tryEnter();
    } catch {
      setError("Couldn't reach Uniter. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const payShortfallAndEnter = async (shortPence: number) => {
    setBusy(true);
    setError(null);
    try {
      const amount = Math.max(shortPence, MIN_PAYMENT_PENCE);
      const { data: before } = await supabase.from('team_credits').select('balance_pence').eq('team_id', teamId).maybeSingle();

      const res = await authedPost('/api/create-credits-intent', { amountPence: amount, teamId });
      const data = await res.json();
      if (!data.clientSecret) {
        setError(data.error ?? 'Could not start the payment.');
        return;
      }
      const init = await initPaymentSheet({ merchantDisplayName: 'Uniter', paymentIntentClientSecret: data.clientSecret });
      if (init.error) {
        setError(init.error.message);
        return;
      }
      const present = await presentPaymentSheet();
      if (present.error) {
        if (present.error.code !== 'Canceled') setError(present.error.message);
        return;
      }
      paid.current = true;
      await saveCard.commit(paymentIntentIdFrom(data.clientSecret));

      // Charged. The Stripe webhook records it a moment later; enter once it
      // has, and never report a failure from here on — the money has moved.
      setStage({ kind: 'waiting' });
      const landed = await waitForCredit(teamId, before?.balance_pence ?? 0);
      if (landed === null) {
        // Still on its way. The entry can be retried with the button below.
        return;
      }
      await tryEnter();
    } catch {
      Alert.alert('Something went wrong', "Couldn't reach the payment service.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
    <Modal visible={!topUpOpen} transparent animationType="slide" onRequestClose={onClose}>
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
              {LINKED_FINANCE ? (
                <Text style={styles.body}>
                  The buy-in is charged to your team card and paid to {organiser}. You&apos;ll see the total with the
                  service fee before anything is charged. Afterwards, ask your squad for their shares in Team finance →
                  Settle match fees.
                </Text>
              ) : (
                <>
                  <Text style={styles.body}>
                    The buy-in is paid to {organiser}. Your squad&apos;s joining fees and match payments cover it first; if
                    they don&apos;t cover all of it, you&apos;ll be asked to pay the rest. Your players each pay their share
                    afterwards.
                  </Text>
                  <Text style={styles.creditNote}>{TEAM_CREDIT_NON_REFUNDABLE}</Text>
                </>
              )}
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
                  <Text style={styles.primaryText}>
                    {buyIn <= 0 ? 'Enter' : LINKED_FINANCE ? 'Continue' : `Enter for ${fmtFee(buyIn)}`}
                  </Text>
                )}
              </Pressable>
            </>
          )}

          {stage.kind === 'short' && (
            <>
              <Text style={styles.body}>
                {stage.availablePence > 0
                  ? `Your squad's payments cover ${fmtFee(stage.availablePence)} of the ${fmtFee(buyIn)} buy-in.`
                  : `Nothing has been paid into ${teamName ?? 'your team'} yet to cover the ${fmtFee(buyIn)} buy-in.`}{' '}
                Pay the remaining {fmtFee(Math.max(stage.shortPence, MIN_PAYMENT_PENCE))} now and the team is entered
                straight after. Your squad can pay you back through their shares.
              </Text>
              {saveCard.offer && (
                <Pressable onPress={() => saveCard.setChecked(!saveCard.checked)} style={styles.saveRow}>
                  <Ionicons name={saveCard.checked ? 'checkbox' : 'square-outline'} size={20} color={saveCard.checked ? theme.accent : theme.textSecondary} />
                  <Text style={styles.saveText}>Save this card for future payments</Text>
                </Pressable>
              )}
              {!!error && <Text style={styles.error}>{error}</Text>}
              <Pressable onPress={() => (TOP_UP ? setTopUpOpen(true) : payShortfallAndEnter(stage.shortPence))} disabled={busy} style={[styles.primary, busy && { opacity: 0.6 }]}>
                {busy ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={styles.primaryText}>
                    {TOP_UP ? 'Top up team credit' : `Pay ${fmtFee(Math.max(stage.shortPence, MIN_PAYMENT_PENCE))} towards the buy-in`}
                  </Text>
                )}
              </Pressable>
            </>
          )}

          {stage.kind === 'waiting' && (
            <>
              <Text style={styles.body}>
                {busy
                  ? 'Payment taken — entering your team…'
                  : 'Your payment went through, but it hasn’t shown up yet. Give it a minute, then try entering again — you won’t be charged twice.'}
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
                play, and each pays their share afterwards. Your games appear on the Calendar once the organiser draws
                up the schedule.
              </Text>
              <Pressable onPress={onClose} style={styles.primary}>
                <Text style={styles.primaryText}>Done</Text>
              </Pressable>
            </>
          )}
        </Pressable>
      </Pressable>
    </Modal>
    {TOP_UP && (
      <TopUpSheet
        visible={topUpOpen}
        teamId={teamId}
        userId={userId}
        suggestedPence={stage.kind === 'short' ? stage.shortPence : undefined}
        onClose={(didPay) => void afterTopUp(didPay)}
      />
    )}
    </>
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
    creditNote: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 11, lineHeight: 15 },
    primary: { backgroundColor: theme.accent, borderRadius: radius.btn, paddingVertical: 14, alignItems: 'center' },
    primaryText: { color: '#fff', fontFamily: fonts.bold, fontSize: 15 },
  });
