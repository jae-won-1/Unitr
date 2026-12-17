// The strips above the next fixture on Home: what needs the viewer's attention.
//
// Role decides which appear, matching the web Home:
//   new_user  → whether a join request they sent is still waiting
//   player    → games the captain still needs an answer on
//   captain   → the same availability list (a captain is a squad member too,
//               and owes an answer like anyone else), plus join requests to
//               approve, squad suggestions to review, and Team finance.
//
// The availability list is loadUpcomingEvents + loadSquadAnswers, both shared.
// loadSquadAnswers returning WHO answered rather than just how many is what
// lets "3 available · 1 out" expand into names in place — one query either way,
// the names ride along with the count rather than being fetched on the tap.
//
// Any squad member with an unpaid payment request gets a "You owe" strip that
// opens Team finance, where it is paid; the same screen is one tap away from a
// greyed Available button. A leader's Team money row is one Team finance
// button — requests, who has paid, the bank account, the team card and Settle
// match fees all live there (docs/PAYMENT_PIVOT.md; there is no team credit).

import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, type Href } from 'expo-router';

import { supabase } from '@/lib/supabase';
import {
  loadUpcomingEvents,
  loadSquadAnswers,
  writeMyStatus,
  type UpcomingEvent,
  type SquadAnswers,
  type ConfirmStatus,
} from '@/lib/event-availability';
import { useAvailabilityGate, owedSummary } from '@/lib/availability-gate';
import { fmtFee } from '@/lib/joining-fee';
import { fmtKickoff } from '@/lib/match-dates';
import { PollSheet } from '~/components/poll-sheet';
import { CaptainPollSheet } from '~/components/captain-poll-sheet';
import { useAvailabilityPoll } from '@/lib/availability-poll';
import { useOwed } from '@/lib/use-owed';
import { fonts, radius, cardShadow } from '~/theme';
import { useTheme } from '~/use-theme';


export function StatusStrips({
  role,
  userId,
  teamId,
  isCaptain,
  refreshKey = 0,
}: {
  role: string;
  userId: string;
  teamId: string | null;
  isCaptain: boolean;
  /** Bumped by Home on pull-to-refresh and on returning to the tab. Payments
   *  land from other screens and other devices, and nothing here
   *  would otherwise notice. */
  refreshKey?: number;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);

  const [events, setEvents] = useState<UpcomingEvent[]>([]);
  const [answers, setAnswers] = useState<Record<string, SquadAnswers>>({});
  const [joinRequests, setJoinRequests] = useState(0);
  const [suggestions, setSuggestions] = useState(0);
  // The captain's poll tile: how many of the squad have answered the live poll.
  const [pollReplies, setPollReplies] = useState(0);
  const [squadSize, setSquadSize] = useState(0);
  const [myPending, setMyPending] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // What's owed is unpaid payment requests, paid on the Team Finance screen.
  const fin = useOwed(teamId);
  const openPay = () => router.push('/finance' as Href);
  // The captain's live poll — proposed dates, as opposed to games already
  // committed to (those are the per-game answers further down).
  const { request: poll, myAnswer: pollAnswer, reload: reloadPoll } = useAvailabilityPoll(teamId, userId);
  const [pollOpen, setPollOpen] = useState(false);
  // The captain's tile opens a sheet over Home, as on the web, rather than a
  // page: the poll's votes, the confirmed games' answers and Start a poll all
  // live in it. `voteFromSheet` sends the captain back to it after voting.
  const [captainSheet, setCaptainSheet] = useState<'status' | 'create' | null>(null);
  const [voteFromSheet, setVoteFromSheet] = useState(false);
  // Bumped on every refresh (Home bumps refreshKey on returning from Team
  // finance) so each EventAnswer remounts and re-reads its availability gate —
  // a payment is exactly what lifts it.
  const [gateKey, setGateKey] = useState(0);

  const load = useCallback(async () => {
    // A teamless viewer's only strip is the request they are waiting on.
    if (!teamId) {
      const { data } = await supabase
        .from('team_members')
        .select('team_id, status')
        .eq('player_id', userId)
        .eq('status', 'pending')
        .maybeSingle();
      if (data?.team_id) {
        const { data: t } = await supabase
          .from('teams')
          .select('name')
          .eq('id', data.team_id)
          .maybeSingle();
        setMyPending((t as { name?: string } | null)?.name ?? 'a team');
      } else {
        setMyPending(null);
      }
      setLoading(false);
      return;
    }

    const ev = await loadUpcomingEvents(teamId, userId);
    setEvents(ev);

    if (isCaptain) {
      // The tally rides along with the names — see the note at the top.
      setAnswers(await loadSquadAnswers(teamId, ev));

      const jr = await supabase
        .from('team_members')
        .select('id', { count: 'exact', head: true })
        .eq('team_id', teamId)
        .eq('status', 'pending');
      setJoinRequests(jr.count ?? 0);

      // Missing-migration guard: match_suggestions may not exist yet, and a
      // failed select must not take the whole strip down with it.
      const sg = await supabase
        .from('match_suggestions')
        .select('id', { count: 'exact', head: true })
        .eq('team_id', teamId);
      setSuggestions(sg.error ? 0 : (sg.count ?? 0));

      // Squad = approved members + the captain, who has no team_members row.
      const sq = await supabase
        .from('team_members')
        .select('id', { count: 'exact', head: true })
        .eq('team_id', teamId)
        .eq('status', 'approved');
      setSquadSize((sq.count ?? 0) + 1);
    }
    setLoading(false);
  }, [teamId, userId, isCaptain]);

  useEffect(() => {
    void load();
  }, [load]);

  // Everything this strip shows, re-read in place — no spinner, so a refresh
  // never blanks the strip.
  useEffect(() => {
    if (refreshKey === 0) return;
    void load();
    void reloadPoll();
    void fin.reload();
    setGateKey((k) => k + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new key should trigger this
  }, [refreshKey]);

  useEffect(() => {
    if (!isCaptain || !poll) {
      setPollReplies(0);
      return;
    }
    void supabase
      .from('availability_responses')
      .select('id', { count: 'exact', head: true })
      .eq('request_id', poll.id)
      .then(({ count }) => setPollReplies(count ?? 0));
  }, [isCaptain, poll]);

  if (loading) return null;

  // ── new_user ────────────────────────────────────────────────────────
  // A join request leaves the requester classed as new_user until a captain
  // acts, which looks identical to never having asked — so say so explicitly.
  if (!teamId) {
    if (!myPending) return null;
    return (
      <View style={[styles.strip, styles.stripWarn]}>
        <Ionicons name="hourglass-outline" size={18} color="#B07400" />
        <View style={styles.stripBody}>
          <Text style={styles.stripTitleWarn}>Request pending</Text>
          <Text style={styles.stripSub}>
            Waiting for {myPending} to approve you.
          </Text>
        </View>
      </View>
    );
  }

  const unanswered = events.filter((e) => e.myStatus === 'pending');
  const owed = fin.feeOwedPence + fin.duesOwedPence + fin.otherOwedPence;
  const owedLine =
    fin.feeOwedPence + fin.duesOwedPence > 0
      ? 'Pay in Team finance to vote available for games'
      : 'Open Team finance to pay';

  // Red badges: what is waiting on the VIEWER. A request they still owe on, and
  // a question they haven't answered — the live poll plus each game the team
  // is committed to. Each clears the moment they pay or answer.
  const financeDue = fin.myOpenRequests;
  const answersDue = (poll && poll.date_options.length > 0 && pollAnswer === null ? 1 : 0) + unanswered.length;

  // The web tile's badge: the captain's own missing vote outranks the squad
  // count, because it's the one number on the tile they can fix right now.
  const unansweredMine = events.filter((e) => e.myStatus === 'pending').length;
  const pollBadge = !poll
    ? unansweredMine > 0
      ? { label: 'Your reply', warn: true }
      : null
    : pollAnswer === null
      ? { label: 'Your vote', warn: false }
      : pollReplies < squadSize
        ? { label: `${squadSize - pollReplies} left`, warn: true }
        : { label: 'Complete', warn: false };

  return (
    <View style={styles.wrap}>
      {owed > 0 && (
        <Pressable onPress={openPay} style={[styles.strip, styles.stripOwe]}>
          <Ionicons name="card-outline" size={18} color={theme.danger} />
          <View style={styles.stripBody}>
            <Text style={styles.stripTitleOwe}>You owe {fmtFee(owed)}</Text>
            <Text style={styles.stripSub}>{owedLine}</Text>
          </View>
          <Text style={styles.stripAction}>Pay</Text>
          {financeDue > 0 && <RedBadge count={financeDue} styles={styles} />}
        </Pressable>
      )}

      {/* A squad player with nothing owing: still a way in, to see what
          they've paid. (Owing, the red strip above is the way in.) */}
      {!isCaptain && owed === 0 && (
        <Pressable onPress={() => router.push('/finance' as Href)} style={[styles.strip, styles.stripPoll]}>
          <Ionicons name="wallet-outline" size={18} color={theme.accentInk} />
          <View style={styles.stripBody}>
            <Text style={styles.stripTitlePoll}>Team finance</Text>
            <Text style={styles.stripSub}>You&apos;re all paid up</Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color={theme.textSecondary} />
        </Pressable>
      )}

      {isCaptain && (
        <View>
          <Text style={styles.sectionTitle}>Team money</Text>
          {/* One button, as on the web: requests, who has paid, the bank
              account, the team card and Settle match fees all live on the
              Team Finance screen. */}
          <Pressable onPress={() => router.push('/finance' as Href)} style={[styles.card, styles.pollTile, { marginTop: 0 }]}>
            <View style={[styles.pollIcon, { backgroundColor: theme.accent }]}>
              <Ionicons name="wallet-outline" size={20} color="#fff" />
              {financeDue > 0 && <RedBadge count={financeDue} styles={styles} corner />}
            </View>
            <View style={styles.stripBody}>
              <Text style={styles.pollTitle}>Team finance</Text>
              <Text style={styles.stripSub}>
                {fin.openRequests > 0
                  ? `${fin.openRequests} request${fin.openRequests === 1 ? '' : 's'} still being paid`
                  : 'Ask the squad for money, see who has paid'}
              </Text>
            </View>
            {fin.openRequests > 0 && (
              <View style={[styles.pollBadge, styles.pollBadgeWarn]}>
                <Text style={[styles.pollBadgeText, { color: '#B45309' }]}>{fin.openRequests} open</Text>
              </View>
            )}
            <Ionicons name="chevron-forward" size={16} color={theme.textSecondary} />
          </Pressable>
          <Pressable
            onPress={() => setCaptainSheet(poll || events.length > 0 ? 'status' : 'create')}
            style={[styles.card, styles.pollTile]}>
            <View style={styles.pollIcon}>
              <Ionicons name="checkbox-outline" size={20} color="#fff" />
              {answersDue > 0 && <RedBadge count={answersDue} styles={styles} corner />}
            </View>
            <View style={styles.stripBody}>
              <Text style={styles.pollTitle}>Availability Poll</Text>
              <Text style={styles.stripSub}>
                {!poll
                  ? events.length > 0
                    ? `${events.length} confirmed game${events.length === 1 ? '' : 's'} · tap to set availability`
                    : 'No poll running · tap to start one'
                  : `${pollReplies} of ${squadSize} replied${pollAnswer === null ? " · you haven't voted yet" : pollReplies >= squadSize ? ' · all in' : ` · waiting on ${Math.max(0, squadSize - pollReplies)}`}`}
              </Text>
            </View>
            {pollBadge && (
              <View style={[styles.pollBadge, pollBadge.warn ? styles.pollBadgeWarn : styles.pollBadgeDone]}>
                <Text style={[styles.pollBadgeText, { color: pollBadge.warn ? '#B45309' : theme.accentInk }]}>
                  {pollBadge.label}
                </Text>
              </View>
            )}
            <Ionicons name="chevron-forward" size={16} color={theme.textSecondary} />
          </Pressable>
        </View>
      )}

      {isCaptain && (joinRequests > 0 || suggestions > 0) && (
        <View style={styles.tileRow}>
          {joinRequests > 0 && (
            <Tile
              icon="person-add-outline"
              value={String(joinRequests)}
              label={joinRequests === 1 ? 'join request' : 'join requests'}
              styles={styles}
              theme={theme}
              accent
              // Where they're answered: My Team → Members.
              onPress={() => router.push({ pathname: '/my-team', params: { tab: 'members', sub: 'requests' } })}
            />
          )}
          {suggestions > 0 && (
            <Tile
              icon="bulb-outline"
              value={String(suggestions)}
              label={suggestions === 1 ? 'suggestion' : 'suggestions'}
              styles={styles}
              theme={theme}
            />
          )}
        </View>
      )}

      {!isCaptain && poll && poll.date_options.length > 0 && (
        <Pressable
          onPress={() => setPollOpen(true)}
          style={[styles.strip, styles.stripPoll, pollAnswer === null && styles.stripPollDue]}>
          <Ionicons name="calendar-outline" size={18} color={pollAnswer === null ? '#B07400' : theme.accentInk} />
          <View style={styles.stripBody}>
            <Text style={pollAnswer === null ? styles.stripTitleWarn : styles.stripTitlePoll}>
              {pollAnswer === null ? (isCaptain ? 'Your vote on the dates' : 'Your captain proposed dates') : 'Proposed dates'}
            </Text>
            <Text style={styles.stripSub}>
              {pollAnswer === null
                ? `${poll.date_options.length} option${poll.date_options.length === 1 ? '' : 's'} — which could you play?`
                : pollAnswer.length === 0
                  ? 'You said none work · tap to change'
                  : `${pollAnswer.length} date${pollAnswer.length === 1 ? '' : 's'} sent · tap to change`}
            </Text>
          </View>
          {answersDue > 0 && <RedBadge count={answersDue} styles={styles} />}
          <Ionicons name="chevron-forward" size={16} color={theme.textSecondary} />
        </Pressable>
      )}

      {!isCaptain && unanswered.length > 0 && (
        <View style={styles.card}>
          <View style={styles.cardLabelRow}>
            <Text style={[styles.cardLabel, { marginBottom: 0 }]}>
              {isCaptain ? 'Your squad needs answers' : 'Your captain needs an answer'}
            </Text>
            <RedBadge count={unanswered.length} styles={styles} />
          </View>
          {unanswered.map((e) => (
            <EventAnswer
              key={`${e.key}:${gateKey}`}
              event={e}
              teamId={teamId}
              userId={userId}
              tally={isCaptain ? answers[e.key] : undefined}
              onAnswered={load}
              onPay={openPay}
              styles={styles}
              theme={theme}
            />
          ))}
        </View>
      )}

      {poll && (
        <PollSheet
          visible={pollOpen}
          request={poll}
          myAnswer={pollAnswer}
          teamId={teamId}
          userId={userId}
          onClose={(answered) => {
            setPollOpen(false);
            if (answered) void reloadPoll();
            if (voteFromSheet) {
              setVoteFromSheet(false);
              setCaptainSheet('status');
            }
          }}
          onPay={() => {
            setPollOpen(false);
            setVoteFromSheet(false);
            openPay();
          }}
        />
      )}
      {isCaptain && (
        <CaptainPollSheet
          visible={captainSheet !== null}
          view={captainSheet ?? 'status'}
          onView={setCaptainSheet}
          onClose={() => setCaptainSheet(null)}
          teamId={teamId}
          userId={userId}
          poll={poll}
          myAnswer={pollAnswer}
          squadSize={squadSize}
          confirmedGames={
            events.length > 0
              ? events.map((e) => (
                  <EventAnswer
                    key={`${e.key}:${gateKey}`}
                    event={e}
                    teamId={teamId}
                    userId={userId}
                    tally={answers[e.key]}
                    onAnswered={load}
                    onPay={() => {
                      setCaptainSheet(null);
                      openPay();
                    }}
                    styles={styles}
                    theme={theme}
                  />
                ))
              : null
          }
          onVote={() => {
            setCaptainSheet(null);
            setVoteFromSheet(true);
            setPollOpen(true);
          }}
          onCreated={async () => {
            await reloadPoll();
            setCaptainSheet(null);
            setVoteFromSheet(true);
            setPollOpen(true);
          }}
        />
      )}
    </View>
  );
}

// The red count, as on the bell: something new is waiting on you here.
function RedBadge({ count, styles, corner = false }: { count: number; styles: ReturnType<typeof makeStyles>; corner?: boolean }) {
  return (
    <View style={[styles.redBadge, corner && styles.redBadgeCorner]} accessibilityLabel={`${count} new`}>
      <Text style={styles.redBadgeText}>{count > 9 ? '9+' : count}</Text>
    </View>
  );
}

function Tile({
  icon,
  value,
  label,
  styles,
  theme,
  accent = false,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  value: string;
  label: string;
  styles: ReturnType<typeof makeStyles>;
  theme: ReturnType<typeof useTheme>;
  accent?: boolean;
  onPress?: () => void;
}) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={[styles.tile, accent && styles.tileAccent]}>
      <Ionicons name={icon} size={16} color={accent ? theme.accentInk : theme.textSecondary} />
      <Text style={[styles.tileValue, accent && { color: theme.accentInk }]}>{value}</Text>
      <Text style={styles.tileLabel}>{label}</Text>
    </Pressable>
  );
}

// One fixture awaiting this player's answer. The captain's copy carries the
// squad tally, which expands into the two groups of names in place — the line
// is inert until somebody has actually answered.
function EventAnswer({
  event,
  teamId,
  userId,
  tally,
  onAnswered,
  onPay,
  styles,
  theme,
}: {
  event: UpcomingEvent;
  teamId: string;
  userId: string;
  tally?: SquadAnswers;
  onAnswered: () => void;
  onPay: () => void;
  styles: ReturnType<typeof makeStyles>;
  theme: ReturnType<typeof useTheme>;
}) {
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const gate = useAvailabilityGate(teamId, userId);

  const answer = async (status: ConfirmStatus) => {
    if (busy) return;
    setBusy(true);
    await writeMyStatus(event.target, { playerId: userId, teamId, status });
    setBusy(false);
    onAnswered();
  };

  const answered = (tally?.confirmed.length ?? 0) + (tally?.declined.length ?? 0);

  return (
    <View style={styles.event}>
      <Text style={styles.eventTitle}>{event.title}</Text>
      <Text style={styles.eventWhen}>
        {fmtKickoff(event.matchDate, event.matchTime)}
        {event.venueName ? ` · ${event.venueName}` : ''}
      </Text>
      {event.myStatus !== 'pending' && (
        <Text style={[styles.eventWhen, { color: event.myStatus === 'confirmed' ? theme.accentInk : theme.danger }]}>
          You said: {event.myStatus === 'confirmed' ? 'Available' : "Can't play"}
        </Text>
      )}

      {tally && answered > 0 && (
        <Pressable onPress={() => setExpanded((v) => !v)} style={styles.tallyRow}>
          <Text style={styles.tally}>
            {tally.confirmed.length} available · {tally.declined.length} out
          </Text>
          <Ionicons
            name={expanded ? 'chevron-up' : 'chevron-down'}
            size={13}
            color={theme.textSecondary}
          />
        </Pressable>
      )}
      {expanded && tally && (
        <View style={styles.names}>
          {tally.confirmed.length > 0 && (
            <Text style={styles.nameLine}>
              <Text style={styles.nameLabel}>In: </Text>
              {tally.confirmed.map((p) => p.name).join(', ')}
            </Text>
          )}
          {tally.declined.length > 0 && (
            <Text style={styles.nameLine}>
              <Text style={styles.nameLabel}>Out: </Text>
              {tally.declined.map((p) => p.name).join(', ')}
            </Text>
          )}
        </View>
      )}

      <View style={styles.answerRow}>
        <Pressable
          // Gated: owing the team money means you cannot claim a place.
          onPress={gate.blocked ? undefined : () => answer('confirmed')}
          disabled={gate.blocked || busy}
          style={[styles.answerBtn, styles.answerIn, gate.blocked && styles.answerOff]}>
          {busy ? (
            <ActivityIndicator size="small" color="#fff" />
          ) : (
            <Text style={[styles.answerText, gate.blocked && styles.answerTextOff]}>
              Available
            </Text>
          )}
        </Pressable>
        <Pressable
          // Never gated — ruling yourself out claims no place.
          onPress={() => answer('declined')}
          disabled={busy}
          style={[styles.answerBtn, styles.answerOut]}>
          <Text style={styles.answerOutText}>Can&apos;t play</Text>
        </Pressable>
      </View>

      {gate.blocked && !gate.loading && (
        <Text style={styles.gateNote}>
          Pay {owedSummary(gate)} to put yourself forward. You can still say you can&apos;t play.{' '}
          <Text style={styles.gateLink} onPress={onPay}>
            Pay now
          </Text>
        </Text>
      )}
    </View>
  );
}

const makeStyles = (theme: ReturnType<typeof useTheme>) =>
  StyleSheet.create({
    sectionTitle: {
      color: theme.textPrimary,
      fontFamily: fonts.extrabold,
      fontSize: 15,
      textTransform: 'uppercase',
      marginTop: 8,
      marginBottom: 10,
    },
    pollTile: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 14 },
    pollIcon: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: theme.accent2,
      alignItems: 'center',
      justifyContent: 'center',
    },
    redBadge: {
      minWidth: 19,
      height: 19,
      borderRadius: 10,
      paddingHorizontal: 5,
      backgroundColor: theme.danger,
      alignItems: 'center',
      justifyContent: 'center',
    },
    redBadgeCorner: { position: 'absolute', top: -4, right: -4, borderWidth: 2, borderColor: theme.surface, minWidth: 21, height: 21, borderRadius: 11 },
    redBadgeText: { color: '#fff', fontFamily: fonts.bold, fontSize: 10 },
    cardLabelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
    pollBadge: { borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 2 },
    pollBadgeWarn: { backgroundColor: '#FFF7ED', borderColor: '#FED7AA' },
    pollBadgeDone: { backgroundColor: theme.successBg, borderColor: theme.successBorder },
    pollBadgeText: { fontFamily: fonts.bold, fontSize: 10 },
    pollTitle: { color: theme.textPrimary, fontFamily: fonts.bold, fontSize: 15 },
    wrap: { gap: 10, marginTop: 18 },
    strip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 11,
      borderRadius: radius.card,
      borderWidth: 1,
      padding: 14,
      marginTop: 18,
    },
    stripWarn: { backgroundColor: '#FFF6E3', borderColor: '#F5DCA6' },
    stripBody: { flex: 1 },
    stripTitleWarn: { color: '#B07400', fontFamily: fonts.semibold, fontSize: 14 },
    // Inside wrap, which already spaces its children — the standalone strip's
    // own top margin would double it.
    stripPoll: { backgroundColor: theme.surface, borderColor: theme.border, marginTop: 0 },
    stripPollDue: { backgroundColor: '#FFF6E3', borderColor: '#F5DCA6' },
    stripTitlePoll: { color: theme.textPrimary, fontFamily: fonts.semibold, fontSize: 14 },
    stripOwe: { backgroundColor: '#FDECEC', borderColor: '#F5C2C2', marginTop: 0 },
    stripTitleOwe: { color: theme.danger, fontFamily: fonts.semibold, fontSize: 14 },
    stripAction: { color: theme.danger, fontFamily: fonts.bold, fontSize: 13 },
    stripSub: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 12, marginTop: 1 },

    tileRow: { flexDirection: 'row', gap: 9 },
    tile: {
      flex: 1,
      backgroundColor: theme.surface,
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: radius.card,
      paddingVertical: 12,
      paddingHorizontal: 10,
      alignItems: 'center',
      gap: 3,
      ...cardShadow,
    },
    tileAccent: { backgroundColor: theme.successBg, borderColor: theme.successBorder },
    tileValue: { color: theme.textPrimary, fontFamily: fonts.extrabold, fontSize: 18 },
    tileLabel: {
      color: theme.textSecondary,
      fontFamily: fonts.medium,
      fontSize: 10,
      textAlign: 'center',
    },

    card: {
      backgroundColor: theme.surface,
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: radius.card,
      padding: 15,
      ...cardShadow,
    },
    cardLabel: {
      color: theme.textSecondary,
      fontFamily: fonts.semibold,
      fontSize: 11,
      textTransform: 'uppercase',
      letterSpacing: 0.6,
      marginBottom: 10,
    },
    event: { gap: 3, paddingTop: 4 },
    eventTitle: { color: theme.textPrimary, fontFamily: fonts.semibold, fontSize: 15 },
    eventWhen: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 12 },
    tallyRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 5 },
    tally: { color: theme.accentInk, fontFamily: fonts.semibold, fontSize: 12 },
    names: { gap: 2, marginTop: 4 },
    nameLine: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 12, lineHeight: 17 },
    nameLabel: { fontFamily: fonts.semibold, color: theme.textPrimary },
    answerRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
    answerBtn: {
      flex: 1,
      borderRadius: radius.btn,
      paddingVertical: 10,
      alignItems: 'center',
      justifyContent: 'center',
    },
    answerIn: { backgroundColor: theme.accent },
    answerOff: { backgroundColor: theme.surface2, borderWidth: 1, borderColor: theme.border },
    answerOut: { backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border },
    answerText: { color: '#fff', fontFamily: fonts.semibold, fontSize: 13 },
    answerTextOff: { color: theme.textSecondary },
    answerOutText: { color: theme.textSecondary, fontFamily: fonts.semibold, fontSize: 13 },
    gateNote: {
      color: theme.textSecondary,
      fontFamily: fonts.regular,
      fontSize: 11,
      lineHeight: 16,
      marginTop: 6,
    },
    gateLink: { color: theme.accentInk, fontFamily: fonts.semibold },
  });
