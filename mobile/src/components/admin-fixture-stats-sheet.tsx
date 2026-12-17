// Record one tournament fixture: the score, and who played, scored, assisted
// and was booked — for the event's organiser (Uniter staff on the phone).
//
// Player rows go to tournament_match_players (supabase_event_ringers.sql),
// which lib/stats.ts folds into every player's and team's record alongside
// friendlies. The score is the same tournament_matches write the quick score
// boxes make; it starts from the goals ticked here and can be changed (own
// goals). Saving replaces the fixture's player rows outright.

import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';

import { supabase } from '@/lib/supabase';
import { fonts, radius } from '~/theme';
import { useTheme } from '~/use-theme';

export type StatsPlayer = { player_id: string; name: string; team_id: string; is_ringer?: boolean };
export type StatsFixture = {
  id: string;
  home_team_id: string | null;
  home_team_name: string | null;
  away_team_id: string | null;
  away_team_name: string | null;
  home_score: number | null;
  away_score: number | null;
};
type Line = { played: boolean; goals: number; assists: number; yellow: number; red: boolean };
const blank: Line = { played: false, goals: 0, assists: 0, yellow: 0, red: false };

export function AdminFixtureStatsSheet({
  fixture,
  openMatchId,
  roster,
  userId,
  onClose,
  onSaved,
}: {
  fixture: StatsFixture;
  openMatchId: string;
  roster: StatsPlayer[];
  userId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const [lines, setLines] = useState<Record<string, Line>>({});
  const [home, setHome] = useState(fixture.home_score != null ? String(fixture.home_score) : '');
  const [away, setAway] = useState(fixture.away_score != null ? String(fixture.away_score) : '');
  const [scoreTouched, setScoreTouched] = useState(fixture.home_score != null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const { data, error: err } = await supabase
        .from('tournament_match_players')
        .select('player_id, goals, assists, yellow_cards, red_card')
        .eq('tournament_match_id', fixture.id);
      if (err) setError('Run supabase_event_ringers.sql in Supabase first — player stats are stored there.');
      const next: Record<string, Line> = {};
      for (const r of data ?? []) {
        next[r.player_id as string] = {
          played: true,
          goals: (r.goals as number) ?? 0,
          assists: (r.assists as number) ?? 0,
          yellow: (r.yellow_cards as number) ?? 0,
          red: Boolean(r.red_card),
        };
      }
      setLines(next);
      setLoading(false);
    })();
  }, [fixture.id]);

  const sides = useMemo(
    () => [
      { teamId: fixture.home_team_id, name: fixture.home_team_name ?? 'Home', players: roster.filter((p) => p.team_id === fixture.home_team_id) },
      { teamId: fixture.away_team_id, name: fixture.away_team_name ?? 'Away', players: roster.filter((p) => p.team_id === fixture.away_team_id) },
    ],
    [fixture, roster],
  );

  const goalsFor = (teamId: string | null) =>
    roster.filter((p) => p.team_id === teamId).reduce((n, p) => n + (lines[p.player_id]?.goals ?? 0), 0);
  const shownHome = scoreTouched ? home : String(goalsFor(fixture.home_team_id));
  const shownAway = scoreTouched ? away : String(goalsFor(fixture.away_team_id));

  const update = (pid: string, patch: Partial<Line>) =>
    setLines((prev) => {
      const cur = prev[pid] ?? blank;
      const next = { ...cur, ...patch };
      // Anything recorded means they played.
      if (patch.goals || patch.assists || patch.yellow || patch.red) next.played = true;
      return { ...prev, [pid]: next };
    });

  const save = async () => {
    const h = Number(shownHome);
    const a = Number(shownAway);
    if (shownHome === '' || shownAway === '' || Number.isNaN(h) || Number.isNaN(a) || h < 0 || a < 0) {
      return setError('Enter both scores.');
    }
    setSaving(true);
    setError(null);
    const rows = roster
      .filter((p) => lines[p.player_id]?.played)
      .map((p) => {
        const l = lines[p.player_id];
        return {
          tournament_match_id: fixture.id,
          open_match_id: openMatchId,
          team_id: p.team_id,
          player_id: p.player_id,
          goals: l.goals,
          assists: l.assists,
          yellow_cards: l.yellow,
          red_card: l.red,
          is_ringer: Boolean(p.is_ringer),
          recorded_by: userId,
        };
      });
    const { error: delErr } = await supabase.from('tournament_match_players').delete().eq('tournament_match_id', fixture.id);
    if (delErr) {
      setSaving(false);
      return setError(delErr.code === '42P01' ? 'Run supabase_event_ringers.sql in Supabase first.' : delErr.message);
    }
    if (rows.length) {
      const { error: insErr } = await supabase.from('tournament_match_players').insert(rows);
      if (insErr) {
        setSaving(false);
        return setError(insErr.message);
      }
    }
    const { error: upErr } = await supabase
      .from('tournament_matches')
      .update({ home_score: h, away_score: a, status: 'played' })
      .eq('id', fixture.id);
    setSaving(false);
    if (upErr) return setError(upErr.message);
    onSaved();
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.scrim} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={() => {}}>
          <View style={styles.head}>
            <Text style={styles.title}>Record result</Text>
            <Pressable onPress={onClose} hitSlop={10}>
              <Ionicons name="close" size={22} color={theme.textSecondary} />
            </Pressable>
          </View>

          <View style={styles.scoreRow}>
            <Text style={[styles.team, { textAlign: 'right' }]} numberOfLines={1}>{fixture.home_team_name ?? 'Home'}</Text>
            <TextInput
              value={shownHome}
              onChangeText={(v) => {
                setScoreTouched(true);
                setHome(v.replace(/\D/g, ''));
                if (!scoreTouched) setAway(shownAway);
              }}
              keyboardType="number-pad"
              style={styles.score}
            />
            <Text style={styles.muted}>–</Text>
            <TextInput
              value={shownAway}
              onChangeText={(v) => {
                setScoreTouched(true);
                setAway(v.replace(/\D/g, ''));
                if (!scoreTouched) setHome(shownHome);
              }}
              keyboardType="number-pad"
              style={styles.score}
            />
            <Text style={styles.team} numberOfLines={1}>{fixture.away_team_name ?? 'Away'}</Text>
          </View>
          <Text style={[styles.muted, { textAlign: 'center' }]}>
            {scoreTouched ? 'Score set by hand.' : 'The score follows the goals below until you change it.'}
          </Text>

          {loading ? (
            <ActivityIndicator color={theme.accent} style={{ marginVertical: 20 }} />
          ) : (
            <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ gap: 6, paddingBottom: 8 }}>
              {sides.map((side) => (
                <View key={side.teamId ?? side.name} style={{ gap: 6 }}>
                  <Text style={styles.side}>{side.name}</Text>
                  {side.players.length === 0 && <Text style={styles.muted}>No squad found for this team.</Text>}
                  {side.players.map((p) => {
                    const l = lines[p.player_id] ?? blank;
                    return (
                      <View key={p.player_id} style={[styles.player, !l.played && { opacity: 0.6 }]}>
                        <View style={styles.between}>
                          <Text style={styles.name} numberOfLines={1}>
                            {p.name}
                            {p.is_ringer ? <Text style={styles.muted}> · ringer</Text> : null}
                          </Text>
                          <View style={styles.row}>
                            <Text style={styles.muted}>Played</Text>
                            <Switch value={l.played} onValueChange={(v) => update(p.player_id, v ? { played: true } : { ...blank })} trackColor={{ true: theme.accent }} />
                          </View>
                        </View>
                        {l.played && (
                          <View style={[styles.row, { flexWrap: 'wrap', gap: 10 }]}>
                            <Counter label="Goals" value={l.goals} onChange={(n) => update(p.player_id, { goals: n })} styles={styles} theme={theme} />
                            <Counter label="Assists" value={l.assists} onChange={(n) => update(p.player_id, { assists: n })} styles={styles} theme={theme} />
                            <Counter label="Yellow" value={l.yellow} max={2} onChange={(n) => update(p.player_id, { yellow: n })} styles={styles} theme={theme} />
                            <Pressable onPress={() => update(p.player_id, { red: !l.red })} style={[styles.red, l.red && styles.redOn]}>
                              <Text style={[styles.redText, l.red && { color: '#fff' }]}>Red</Text>
                            </Pressable>
                          </View>
                        )}
                      </View>
                    );
                  })}
                </View>
              ))}
            </ScrollView>
          )}

          {error && <Text style={styles.error}>{error}</Text>}
          <Pressable onPress={save} disabled={saving || loading} style={[styles.primary, (saving || loading) && { opacity: 0.5 }]}>
            {saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>Save result</Text>}
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function Counter({
  label,
  value,
  onChange,
  max = 20,
  styles,
  theme,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  max?: number;
  styles: ReturnType<typeof makeStyles>;
  theme: ReturnType<typeof useTheme>;
}) {
  return (
    <View style={styles.row}>
      <Text style={styles.muted}>{label}</Text>
      <Pressable onPress={() => onChange(Math.max(0, value - 1))} style={styles.step} hitSlop={4}>
        <Ionicons name="remove" size={14} color={theme.textPrimary} />
      </Pressable>
      <Text style={styles.count}>{value}</Text>
      <Pressable onPress={() => onChange(Math.min(max, value + 1))} style={styles.step} hitSlop={4}>
        <Ionicons name="add" size={14} color={theme.textPrimary} />
      </Pressable>
    </View>
  );
}

const makeStyles = (theme: ReturnType<typeof useTheme>) =>
  StyleSheet.create({
    scrim: { flex: 1, backgroundColor: theme.scrim, justifyContent: 'flex-end' },
    sheet: {
      backgroundColor: theme.surface,
      borderTopLeftRadius: radius.card,
      borderTopRightRadius: radius.card,
      padding: 16,
      paddingBottom: 30,
      gap: 10,
      maxHeight: '92%',
    },
    head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    title: { color: theme.textPrimary, fontFamily: fonts.bold, fontSize: 17 },
    scoreRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    team: { flex: 1, color: theme.textPrimary, fontFamily: fonts.semibold, fontSize: 13 },
    score: {
      width: 48,
      textAlign: 'center',
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: radius.btn,
      paddingVertical: 8,
      color: theme.textPrimary,
      fontFamily: fonts.bold,
      fontSize: 18,
    },
    side: { color: theme.textSecondary, fontFamily: fonts.semibold, fontSize: 12, textTransform: 'uppercase', marginTop: 8 },
    player: { borderWidth: 1, borderColor: theme.border, borderRadius: radius.btn, padding: 10, gap: 8 },
    name: { flex: 1, color: theme.textPrimary, fontFamily: fonts.medium, fontSize: 13 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    step: { width: 24, height: 24, borderRadius: 12, backgroundColor: theme.surface2, alignItems: 'center', justifyContent: 'center' },
    count: { color: theme.textPrimary, fontFamily: fonts.bold, fontSize: 13, minWidth: 16, textAlign: 'center' },
    red: { borderWidth: 1, borderColor: '#F5C2C2', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 },
    redOn: { backgroundColor: theme.danger, borderColor: theme.danger },
    redText: { color: theme.danger, fontFamily: fonts.semibold, fontSize: 11 },
    muted: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 12 },
    error: { color: theme.danger, fontFamily: fonts.medium, fontSize: 13 },
    primary: { backgroundColor: theme.accent, borderRadius: radius.btn, paddingVertical: 13, alignItems: 'center' },
    primaryText: { color: '#fff', fontFamily: fonts.bold, fontSize: 15 },
  });
