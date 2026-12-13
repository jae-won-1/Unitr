// The captain's availability poll — the mobile port of the captain half of
// app/my-team/collect-availability/page.tsx.
//
// Two states. With a live poll: the squad's answers per proposed slot (count,
// "Best", who's in), and Close poll. Without one (or on "New poll"): propose
// 1–5 slots and send. Creating goes through the shared createAvailabilityPoll
// (lib/availability-poll.ts), which carries the one-live-poll-per-team rule —
// posting a new poll deletes the old one and its answers first — so the phone
// can't end up with two.
//
// Not ported: the web's "select up to 3 dates → post matches" hand-off, which
// opens the match-posting flow. Posting a match isn't on mobile yet.

import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';

import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/lib/supabase';
import { loadLedTeam } from '@/lib/team-leadership';
import {
  deleteAvailabilityPoll,
  type DateOption,
} from '@/lib/availability-poll';
import { fonts, radius, cardShadow } from '~/theme';
import { useTheme } from '~/use-theme';
import { PollComposer } from '~/components/poll-composer';
import { initialsOf } from '~/components/chat';
import { goBack } from '~/go-back';

type Poll = { id: string; date_options: DateOption[] };
type Response = { player_id: string; available_date_ids: string[]; profiles: { full_name: string } | null };

const MONTHS: Record<string, number> = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };

// Same test as the web page: an option whose kick-off has passed is dropped.
function isExpired(opt: DateOption): boolean {
  const m = opt.date.match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);
  if (!m) return false;
  const mo = MONTHS[m[2].toUpperCase()];
  if (mo === undefined) return false;
  const [h, min] = opt.time.split(':').map(Number);
  return new Date(Number(m[3]), mo, Number(m[1]), h, min) < new Date();
}

export default function CaptainPoll() {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const { user } = useAuth();
  const [team, setTeam] = useState<{ id: string; captain_id: string } | null | undefined>(undefined);
  const [poll, setPoll] = useState<Poll | null>(null);
  const [responses, setResponses] = useState<Response[]>([]);
  const [squadSize, setSquadSize] = useState(0);
  const [loading, setLoading] = useState(true);
  const [composing, setComposing] = useState(false);

  const load = useCallback(async () => {
    if (!user) return;
    const t = await loadLedTeam<{ id: string; captain_id: string }>(user.id, 'id, captain_id');
    setTeam(t ?? null);
    if (!t) {
      setLoading(false);
      return;
    }
    const { count } = await supabase
      .from('team_members')
      .select('*', { count: 'exact', head: true })
      .eq('team_id', t.id)
      .eq('status', 'approved');
    setSquadSize(count ?? 0);

    const { data: req } = await supabase
      .from('availability_requests')
      .select('id, date_options')
      .eq('team_id', t.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!req) {
      setPoll(null);
      setLoading(false);
      return;
    }
    const active = (req.date_options as DateOption[]).filter((o) => !isExpired(o));
    if (active.length === 0) {
      // Every slot has passed — the web closes such a poll on the captain's
      // view, so the squad stops being asked about the past.
      await deleteAvailabilityPoll(req.id);
      setPoll(null);
      setLoading(false);
      return;
    }
    setPoll({ id: req.id, date_options: active });
    const { data: resps } = await supabase
      .from('availability_responses')
      .select('player_id, available_date_ids, profiles(full_name)')
      .eq('request_id', req.id);
    setResponses((resps ?? []) as unknown as Response[]);
    setLoading(false);
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  const close = () =>
    Alert.alert('Close this poll?', 'The squad’s answers are deleted with it.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Close poll',
        style: 'destructive',
        onPress: async () => {
          if (!poll) return;
          await deleteAvailabilityPoll(poll.id);
          setPoll(null);
          setResponses([]);
        },
      },
    ]);

  const count = (id: string) => responses.filter((r) => r.available_date_ids.includes(id)).length;
  const best = poll?.date_options.reduce((b, d) => (count(d.id) > count(b.id) ? d : b), poll.date_options[0]);

  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Pressable onPress={() => goBack()} style={styles.back} hitSlop={10}>
        <Ionicons name="chevron-back" size={22} color={theme.textPrimary} />
        <Text style={styles.backText}>Back</Text>
      </Pressable>
      <Text style={styles.heading}>Availability poll</Text>

      {loading ? (
        <ActivityIndicator color={theme.accent} style={{ marginTop: 30 }} />
      ) : !team ? (
        <Text style={styles.muted}>Only the team captain or a co-captain can run a poll.</Text>
      ) : composing || !poll ? (
        <PollComposer
          teamId={team.id}
          captainId={team.captain_id ?? user?.id ?? ''}
          intro={`Add the dates you're considering. Your squad votes on which they can make.${poll ? ' Sending replaces the current poll and its answers.' : ''}`}
          onCancel={poll ? () => setComposing(false) : undefined}
          onSent={() => {
            setComposing(false);
            setLoading(true);
            void load();
          }}
        />
      ) : (
        <>
          <View style={styles.summary}>
            <Text style={styles.summaryText}>
              {responses.length}/{squadSize} players answered
            </Text>
            <Pressable onPress={() => setComposing(true)} style={styles.smallBtn}>
              <Text style={styles.smallBtnText}>New poll</Text>
            </Pressable>
          </View>
          {poll.date_options.map((opt) => {
            const n = count(opt.id);
            const pct = squadSize > 0 ? Math.round((n / squadSize) * 100) : 0;
            const isBest = best?.id === opt.id && n > 0;
            const inNames = responses.filter((r) => r.available_date_ids.includes(opt.id));
            return (
              <View key={opt.id} style={[styles.card, isBest && { borderColor: theme.accent }]}>
                <View style={styles.optHead}>
                  <View style={styles.cal}>
                    <Text style={styles.calMon}>{opt.month}</Text>
                    <Text style={styles.calDay}>{opt.day}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Text style={styles.optTitle}>{opt.dayName}</Text>
                      {isBest && (
                        <View style={styles.bestPill}>
                          <Text style={styles.bestText}>Best</Text>
                        </View>
                      )}
                    </View>
                    <Text style={styles.optSub}>
                      KO {opt.time}
                      {opt.location ? ` · ${opt.location}` : ''}
                    </Text>
                  </View>
                  <Text style={styles.optCount}>
                    {n}/{squadSize}
                  </Text>
                </View>
                <View style={styles.bar}>
                  <View style={[styles.barFill, { width: `${pct}%` }]} />
                </View>
                {inNames.length > 0 && (
                  <View style={styles.discs}>
                    {inNames.map((r) => (
                      <View key={r.player_id} style={styles.disc}>
                        <Text style={styles.discText}>{initialsOf(r.profiles?.full_name ?? 'Player')}</Text>
                      </View>
                    ))}
                  </View>
                )}
              </View>
            );
          })}
          <Pressable onPress={close} style={styles.textBtn}>
            <Text style={[styles.textBtnText, { color: theme.danger }]}>Close poll</Text>
          </Pressable>
        </>
      )}
    </ScrollView>
  );
}

const makeStyles = (theme: ReturnType<typeof useTheme>) =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: theme.background },
    content: { padding: 20, paddingTop: 56, paddingBottom: 48, gap: 12 },
    back: { flexDirection: 'row', alignItems: 'center', gap: 2, alignSelf: 'flex-start' },
    backText: { color: theme.textPrimary, fontFamily: fonts.medium, fontSize: 15 },
    heading: { color: theme.textPrimary, fontFamily: fonts.extrabold, fontSize: 24 },
    muted: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 13, lineHeight: 19 },
    summary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    summaryText: { color: theme.textPrimary, fontFamily: fonts.semibold, fontSize: 14 },
    smallBtn: { borderWidth: 1, borderColor: theme.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 7 },
    smallBtnText: { color: theme.textSecondary, fontFamily: fonts.semibold, fontSize: 12 },
    card: {
      backgroundColor: theme.surface,
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: radius.card,
      padding: 14,
      gap: 10,
      ...cardShadow,
    },
    optHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    cal: { width: 46, height: 46, borderRadius: 12, backgroundColor: theme.background, alignItems: 'center', justifyContent: 'center' },
    calMon: { color: theme.textSecondary, fontFamily: fonts.bold, fontSize: 9 },
    calDay: { color: theme.textPrimary, fontFamily: fonts.extrabold, fontSize: 19, lineHeight: 22 },
    optTitle: { color: theme.textPrimary, fontFamily: fonts.semibold, fontSize: 14 },
    optSub: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 12 },
    optCount: { color: theme.accentInk, fontFamily: fonts.bold, fontSize: 14 },
    bestPill: { backgroundColor: theme.successBg, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 },
    bestText: { color: theme.accentInk, fontFamily: fonts.bold, fontSize: 10 },
    bar: { height: 6, borderRadius: 3, backgroundColor: theme.background, overflow: 'hidden' },
    barFill: { height: 6, borderRadius: 3, backgroundColor: theme.accent },
    discs: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
    disc: {
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: theme.successBg,
      borderWidth: 1,
      borderColor: theme.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    discText: { color: theme.accentInk, fontFamily: fonts.bold, fontSize: 10 },
    textBtn: { alignItems: 'center', paddingVertical: 8 },
    textBtnText: { color: theme.textSecondary, fontFamily: fonts.semibold, fontSize: 13 },
  });
