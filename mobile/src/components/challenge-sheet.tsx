// Challenge a match post — the mobile port of components/ChallengePanel.tsx,
// for the captain or a co-captain.
//
// Each team pays its half of the pitch with its TEAM CARD (user, 2 Dec) —
// there is no team credit. The calls are the shared lib/friendly.ts, the same
// the web makes to /api/challenges/accept: a quote (nothing charged), then the
// charge. The challenger's half goes straight to the venue — or, for a post
// whose pitch is already paid for, to the posting team — and only once it is
// paid is the match written and the poster's half charged; if the match can't
// stand, the card is refunded (lib/friendly-server.ts). A bank approval is
// finished here (handleNextAction, on the account the money goes to), and the
// webhook records the match too, so an app that dies after approving still
// ends matched.

import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useStripe } from '@stripe/stripe-react-native';
import { router, type Href } from 'expo-router';

import { supabase } from '@/lib/supabase';
import { fmtFee } from '@/lib/joining-fee';
import { fmtKickoff } from '@/lib/match-dates';
import { cardLabel } from '@/lib/team-finance';
import { finishFriendly, payFriendly, quoteFriendly, type FriendlyAnswer, type FriendlyTarget } from '@/lib/friendly';
import type { MatchPost } from '@/lib/game-feed';
import { fonts, radius } from '~/theme';
import { useTheme } from '~/use-theme';
import { onStripeAccount } from '~/payments';

type Stage =
  | { kind: 'pick' }
  | { kind: 'waiting' } // paid and approved, the match not recorded yet
  | { kind: 'taken'; refunded: boolean }
  | { kind: 'done' };

export function ChallengeSheet({
  post,
  teamId,
  onClose,
  onMatched,
}: {
  post: MatchPost;
  teamId: string;
  /** Kept for callers; the team card, not the leader's own card, pays. */
  userId?: string;
  onClose: () => void;
  onMatched: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const { handleNextAction } = useStripe();

  const [stage, setStage] = useState<Stage>({ kind: 'pick' });
  const [selected, setSelected] = useState<string | null>(post.pitchOptions.length === 1 ? post.pitchOptions[0].id : null);
  const [avail, setAvail] = useState<Record<string, boolean> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsCard, setNeedsCard] = useState(false);
  // An approved payment whose match isn't recorded yet. While it is set,
  // confirming means "record what was paid for" — never a second charge.
  const approved = useRef<{ target: FriendlyTarget; id: string; account: string } | null>(null);

  // Which pitch options are still free at this slot — the web's check. A
  // secured post already owns its booking, which is the pitch both teams play on.
  useEffect(() => {
    if (post.pitchSecured) {
      setAvail(Object.fromEntries(post.pitchOptions.map((p) => [p.id, true])));
      return;
    }
    void Promise.all(
      post.pitchOptions.map(async (p) => {
        const { data } = await supabase
          .from('pitch_bookings')
          .select('id')
          .eq('pitch_id', p.id)
          .eq('match_date', post.match_date)
          .eq('start_time', p.time ?? post.match_time)
          .neq('status', 'cancelled')
          .maybeSingle();
        return [p.id, !data] as const;
      }),
    ).then((rows) => setAvail(Object.fromEntries(rows)));
  }, [post]);

  const pitch = post.pitchOptions.find((p) => p.id === selected) ?? null;
  const feePence = pitch ? Math.round(pitch.price * 100) : 0;
  const halfPence = feePence - Math.ceil(feePence / 2); // the poster absorbs the odd penny

  // Every answer the accept route ends on but "quote". True when matched.
  const settle = (answer: FriendlyAnswer): boolean => {
    if (answer.kind === 'matched' || answer.kind === 'processing') {
      approved.current = null;
      setStage({ kind: 'done' });
      onMatched();
      return true;
    }
    if (answer.kind === 'needs_card') {
      setNeedsCard(true);
      setError(answer.error);
      return false;
    }
    if (answer.kind === 'refused') {
      if (answer.refunded) approved.current = null;
      if (answer.code === 'TAKEN') {
        setStage({ kind: 'taken', refunded: Boolean(answer.refunded) });
        return false;
      }
      if (answer.code === 'SLOT_TAKEN' && selected) {
        setAvail((prev) => ({ ...(prev ?? {}), [selected]: false }));
        setSelected(null);
      }
      if (approved.current) {
        setStage({ kind: 'waiting' });
        setError("Your payment went through, but the match isn't confirmed yet. Try again in a moment — you won't be charged twice.");
      } else {
        setStage({ kind: 'pick' });
        setError(answer.error);
      }
    }
    return false;
  };

  const acceptWithTeamCard = async (): Promise<boolean> => {
    setNeedsCard(false);
    if (approved.current) {
      const a = approved.current;
      return settle(await finishFriendly(a.target, a.id, a.account));
    }
    if (!selected) return false;
    const target: FriendlyTarget = { postId: post.id, pitchOptionId: selected, teamId };

    const quote = await quoteFriendly(target);
    if (quote.kind !== 'quote') return settle(quote);
    const { halfPence: half, serviceFeePence, totalPence, secured } = quote.totals;
    const goAhead = await new Promise<boolean>((resolve) => {
      Alert.alert(
        `Pay ${fmtFee(totalPence)}?`,
        `Your half of the pitch, ${fmtFee(half)}${serviceFeePence > 0 ? `, plus a ${fmtFee(serviceFeePence)} service fee` : ''}. ` +
          `Charged to the team card, ${cardLabel(quote.card)}, and paid to ${secured ? post.team : 'the venue'}.`,
        [
          { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
          { text: 'Pay', onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) },
      );
    });
    if (!goAhead) return false;

    const answer = await payFriendly(target);
    if (answer.kind !== 'needs_action') return settle(answer);

    // The bank wants the leader to approve the charge, which lives on the
    // account the money goes to — so the SDK is pointed there.
    const { paymentIntent, error: actionError } = await onStripeAccount(answer.stripeAccountId, () =>
      handleNextAction(answer.clientSecret),
    );
    if (actionError) {
      setError(actionError.message ?? "Your bank didn't approve the payment. Nothing was charged.");
      return false;
    }
    if (paymentIntent) approved.current = { target, id: answer.paymentIntentId, account: answer.stripeAccountId };
    return settle(await finishFriendly(target, answer.paymentIntentId, answer.stripeAccountId));
  };

  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      await acceptWithTeamCard();
    } catch {
      setError("Couldn't reach Uniter. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const close = () => {
    if (!busy) onClose();
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={close}>
      <Pressable style={styles.scrim} onPress={close}>
        <Pressable style={styles.sheet} onPress={() => {}}>
          <View style={styles.header}>
            <Text style={styles.title}>
              {stage.kind === 'done' ? 'Match confirmed!' : stage.kind === 'taken' ? 'Already taken' : `Challenge ${post.team}`}
            </Text>
            <Pressable onPress={close} disabled={busy} hitSlop={10}>
              <Ionicons name="close" size={22} color={theme.textSecondary} />
            </Pressable>
          </View>
          <Text style={styles.sub}>
            {fmtKickoff(post.match_date, post.match_time)}
            {post.location ? ` · ${post.location}` : ''}
          </Text>

          {stage.kind === 'pick' && (
            <>
              <Text style={styles.label}>{post.pitchOptions.length > 1 ? 'Pick a pitch' : 'Pitch'}</Text>
              {avail === null ? (
                <ActivityIndicator color={theme.accent} />
              ) : (
                <ScrollView style={{ maxHeight: 260 }} contentContainerStyle={{ gap: 8 }}>
                  {post.pitchOptions.map((p) => {
                    const free = avail[p.id] !== false;
                    const on = selected === p.id;
                    return (
                      <Pressable
                        key={p.id}
                        disabled={!free}
                        onPress={() => setSelected(p.id)}
                        style={[styles.option, on && styles.optionOn, !free && { opacity: 0.4 }]}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.optionTitle}>{p.name}</Text>
                          <Text style={styles.optionSub}>
                            {p.time ?? post.match_time}
                            {free ? '' : ' · just booked by another team'}
                          </Text>
                        </View>
                        <View style={{ alignItems: 'flex-end' }}>
                          <Text style={styles.optionPrice}>{fmtFee(Math.round(p.price * 100))}</Text>
                          <Text style={styles.optionSub}>pitch</Text>
                        </View>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              )}
              {avail && post.pitchOptions.every((p) => avail[p.id] === false) && (
                <Text style={styles.error}>Every pitch option for this match has been booked. The posting team needs to update it first.</Text>
              )}
              {pitch && (
                <View style={styles.box}>
                  <Row label="Pitch fee" value={fmtFee(feePence)} styles={styles} />
                  <Row label="Your team's half" value={fmtFee(halfPence)} styles={styles} accent />
                  <Text style={styles.small}>
                    {post.pitchSecured
                      ? `${post.team} have already paid for the pitch — your half goes to them, from your team card.`
                      : `Each team pays its half with its team card, straight to the venue. You'll see the total before anything is charged.`}
                  </Text>
                </View>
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
              <Pressable onPress={accept} disabled={!pitch || busy} style={[styles.primary, (!pitch || busy) && { opacity: 0.5 }]}>
                {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>{pitch ? 'Continue' : 'Pick a pitch'}</Text>}
              </Pressable>
            </>
          )}

          {stage.kind === 'waiting' && (
            <>
              <Text style={styles.body}>
                {busy
                  ? 'Payment taken — confirming the match…'
                  : 'Your payment went through, but the match isn’t confirmed yet. Give it a moment, then try again — you won’t be charged twice.'}
              </Text>
              {!!error && <Text style={styles.error}>{error}</Text>}
              <Pressable onPress={accept} disabled={busy} style={[styles.primary, busy && { opacity: 0.6 }]}>
                {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>Try confirming again</Text>}
              </Pressable>
            </>
          )}

          {stage.kind === 'taken' && (
            <>
              <Text style={styles.body}>
                {stage.refunded
                  ? 'Another team took this match just before you. Your team card has been refunded.'
                  : 'Another team challenged this post just before you. Nothing was charged.'}
              </Text>
              <Pressable onPress={onClose} style={styles.primary}>
                <Text style={styles.primaryText}>Back to games</Text>
              </Pressable>
            </>
          )}

          {stage.kind === 'done' && (
            <>
              <Text style={styles.body}>
                You&apos;re playing {post.team} on {fmtKickoff(post.match_date, pitch?.time ?? post.match_time)}
                {pitch ? ` at ${pitch.name}` : ''}. Your half was paid with the team card — ask your squad for their
                shares in Team finance → Settle match fees. Both squads have been asked whether they can play, and
                it&apos;s on the Calendar.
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

function Row({ label, value, accent, styles }: { label: string; value: string; accent?: boolean; styles: ReturnType<typeof makeStyles> }) {
  return (
    <View style={styles.row}>
      <Text style={[styles.rowLabel, accent && styles.accentText]}>{label}</Text>
      <Text style={[styles.rowValue, accent && styles.accentText]}>{value}</Text>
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
      maxHeight: '90%',
    },
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    title: { color: theme.textPrimary, fontFamily: fonts.bold, fontSize: 18, flexShrink: 1 },
    sub: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 12, marginTop: -6 },
    label: { color: theme.textSecondary, fontFamily: fonts.bold, fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.8 },
    option: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.surface2,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 11,
    },
    optionOn: { backgroundColor: theme.successBg, borderColor: theme.accent },
    optionTitle: { color: theme.textPrimary, fontFamily: fonts.semibold, fontSize: 14 },
    optionSub: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 11 },
    optionPrice: { color: theme.textPrimary, fontFamily: fonts.bold, fontSize: 14 },
    box: { borderWidth: 1, borderColor: theme.border, borderRadius: radius.btn, padding: 14, gap: 6 },
    row: { flexDirection: 'row', justifyContent: 'space-between' },
    rowLabel: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 12 },
    rowValue: { color: theme.textPrimary, fontFamily: fonts.bold, fontSize: 13 },
    accentText: { color: theme.accentInk },
    small: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, marginTop: 2 },
    body: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 13, lineHeight: 19 },
    saveRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    saveText: { color: theme.textPrimary, fontFamily: fonts.medium, fontSize: 13 },
    error: { color: theme.danger, fontFamily: fonts.regular, fontSize: 12 },
    primary: { backgroundColor: theme.accent, borderRadius: radius.btn, paddingVertical: 14, alignItems: 'center' },
    primaryText: { color: '#fff', fontFamily: fonts.bold, fontSize: 15, textAlign: 'center' },
  });
