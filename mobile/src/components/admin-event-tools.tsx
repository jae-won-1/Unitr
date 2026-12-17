// The organiser's half of an event's page, for Uniter staff on the phone —
// the port of the admin parts of the web's app/play/tournament/[id]/page.tsx:
//
//   • Takings           what the event has actually taken (lib/event-revenue)
//   • Schedule          match length + break → a random round-robin, previewed
//                       before anything is written, each game given a referee
//                       from a team not playing in it (who is notified)
//   • Results           the only place a fixture's score is written, plus
//                       each player's goals, assists and cards
//                       (~/components/admin-fixture-stats-sheet)
//   • Invite teams      with a discount (~/components/admin-invite-sheet)
//   • Player ratings    1–10 per player, in a folding list
//   • Remove a team     refunded first, then removed (/api/events/kick-team)
//   • Take it down      cancelled and every buy-in refunded (/api/events/take-down)
//
// Same writes, same rules and same wording as the web page. Left on the web:
// adding a single fixture by hand and re-rolling a referee.
//
// Rendered by app/tournament/[id].tsx for an admin on one of Uniter's own
// events. Scheduling and results are the hosting admin's; removing a team and
// taking down are any staff member's, before kickoff — as on the web.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';

import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/lib/supabase';
import { withOptionalColumn } from '@/lib/optional-column';
import { isKickoffPast } from '@/lib/match-dates';
import { fmtPence, loadEventRevenue, type EventRevenue } from '@/lib/event-revenue';
import { takeDownEvent } from '@/lib/take-down-event';
import { kickTeamFromEvent } from '@/lib/kick-team';
import { LINKED_FINANCE } from '@/lib/finance-mode';
import { makeAdminStyles } from '~/components/admin-shell';
import { AdminFixtureStatsSheet } from '~/components/admin-fixture-stats-sheet';
import { AdminInviteSheet } from '~/components/admin-invite-sheet';
import { fonts } from '~/theme';
import { useTheme } from '~/use-theme';

export type AdminEvent = {
  id: string;
  title: string;
  match_date: string;
  start_time: string;
  end_time: string;
  max_teams: number;
  price_per_team_pence: number;
  status: string;
  organiser_admin_name?: string | null;
};
type JoinedTeam = { team_id: string; team_name: string };
export type AdminFixture = {
  id: string;
  scheduled_time: string | null;
  home_team_id: string | null;
  away_team_id: string | null;
  home_team_name: string | null;
  away_team_name: string | null;
  home_score: number | null;
  away_score: number | null;
  status: string;
};
type RosterPlayer = { player_id: string; name: string; team_id: string; team_name: string; is_ringer?: boolean };

const timeToMin = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + (m || 0);
};
const minToTime = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const fmtDuration = (mins: number) =>
  mins >= 60 ? `${Math.floor(mins / 60)}h${mins % 60 ? ` ${mins % 60}m` : ''}` : `${mins} min`;
function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const DEFAULT_MATCH_MINUTES = 20;
const DEFAULT_BREAK_MINUTES = 5;

export function AdminEventTools({
  event,
  teams,
  fixtures,
  isHost,
  onChanged,
}: {
  event: AdminEvent;
  teams: JoinedTeam[];
  fixtures: AdminFixture[];
  /** The admin who posted it — schedule and results are theirs. */
  isHost: boolean;
  onChanged: () => Promise<void> | void;
}) {
  const theme = useTheme();
  const s = makeAdminStyles(theme);

  const [revenue, setRevenue] = useState<EventRevenue | null>(null);
  const [roster, setRoster] = useState<RosterPlayer[]>([]);
  const [matchMinutes, setMatchMinutes] = useState(String(DEFAULT_MATCH_MINUTES));
  const [breakMinutes, setBreakMinutes] = useState(String(DEFAULT_BREAK_MINUTES));
  const [scoreDraft, setScoreDraft] = useState<Record<string, { h: string; a: string }>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { user } = useAuth();
  const [statsFor, setStatsFor] = useState<AdminFixture | null>(null);
  const [inviting, setInviting] = useState(false);
  const [ratingsOpen, setRatingsOpen] = useState(false);
  const [ratings, setRatings] = useState<Record<string, number>>({});
  const [ratingError, setRatingError] = useState<string | null>(null);

  const [kicking, setKicking] = useState<JoinedTeam | null>(null);
  const [kickReason, setKickReason] = useState('');
  const [kickBusy, setKickBusy] = useState(false);
  const [kickError, setKickError] = useState<string | null>(null);
  const [kickNote, setKickNote] = useState<string | null>(null);

  const [confirmingDown, setConfirmingDown] = useState(false);
  const [downReason, setDownReason] = useState('');
  const [downBusy, setDownBusy] = useState(false);
  const [downError, setDownError] = useState<string | null>(null);
  const [downNote, setDownNote] = useState<string | null>(null);

  const cancelled = event.status === 'cancelled';
  const started = isKickoffPast(event.match_date, event.start_time);
  const teamKey = teams.map((t) => t.team_id).join(',');

  // Takings — reloaded whenever the entry list changes.
  useEffect(() => {
    if (!isHost) return;
    void loadEventRevenue([{ id: event.id, price_per_team_pence: event.price_per_team_pence, max_teams: event.max_teams }]).then(
      (m) => setRevenue(m.get(event.id) ?? null),
    );
  }, [isHost, event.id, event.price_per_team_pence, event.max_teams, teamKey]);

  // The referee pool: approved members + captain of every entered team.
  const loadRoster = useCallback(async () => {
    const teamIds = teams.map((t) => t.team_id);
    if (!teamIds.length) return setRoster([]);
    const nameByTeam = new Map(teams.map((t) => [t.team_id, t.team_name]));
    const [{ data: members }, { data: teamRows }] = await Promise.all([
      supabase.from('team_members').select('player_id, team_id').in('team_id', teamIds).eq('status', 'approved'),
      supabase.from('teams').select('id, captain_id').in('id', teamIds),
    ]);
    const ids = [
      ...new Set([
        ...(members ?? []).map((m) => m.player_id as string),
        ...(teamRows ?? []).map((r) => r.captain_id as string).filter(Boolean),
      ]),
    ];
    const { data: profiles } = ids.length
      ? await supabase.from('profiles').select('id, full_name').in('id', ids)
      : { data: [] as { id: string; full_name: string }[] };
    const nameOf = new Map((profiles ?? []).map((p) => [p.id as string, p.full_name as string]));
    const pool: RosterPlayer[] = [];
    for (const m of members ?? []) {
      pool.push({
        player_id: m.player_id as string,
        name: nameOf.get(m.player_id as string) ?? 'Player',
        team_id: m.team_id as string,
        team_name: nameByTeam.get(m.team_id as string) ?? '',
      });
    }
    for (const r of teamRows ?? []) {
      if (r.captain_id && !pool.some((p) => p.player_id === r.captain_id)) {
        pool.push({
          player_id: r.captain_id as string,
          name: nameOf.get(r.captain_id as string) ?? 'Captain',
          team_id: r.id as string,
          team_name: nameByTeam.get(r.id as string) ?? '',
        });
      }
    }
    // Ringers who joined a team for this event play for it too.
    const { data: ringers } = await supabase
      .from('ringer_signups')
      .select('player_id, team_id')
      .eq('open_match_id', event.id);
    const extra = (ringers ?? []).filter((r) => !pool.some((p) => p.player_id === r.player_id));
    if (extra.length) {
      const { data: rp } = await supabase.from('profiles').select('id, full_name').in('id', extra.map((r) => r.player_id as string));
      const rn = new Map((rp ?? []).map((p) => [p.id as string, p.full_name as string]));
      for (const r of extra) {
        pool.push({
          player_id: r.player_id as string,
          name: rn.get(r.player_id as string) ?? 'Ringer',
          team_id: r.team_id as string,
          team_name: nameByTeam.get(r.team_id as string) ?? '',
          is_ringer: true,
        });
      }
    }
    setRoster(pool);
    // teamKey stands in for `teams`, which is a new array on every load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamKey]);
  useEffect(() => {
    if (isHost) void loadRoster();
  }, [isHost, loadRoster]);

  // Saved ratings for this event (feeds the profile's "Event rating").
  useEffect(() => {
    if (!isHost) return;
    void supabase
      .from('admin_player_ratings')
      .select('player_id, rating')
      .eq('open_match_id', event.id)
      .then(({ data }) => setRatings(Object.fromEntries((data ?? []).map((r) => [r.player_id as string, r.rating as number]))));
  }, [isHost, event.id]);

  const rate = async (p: RosterPlayer, rating: number) => {
    if (!user) return;
    setRatingError(null);
    const prev = ratings[p.player_id];
    setRatings((r) => ({ ...r, [p.player_id]: rating }));
    // Upsert without `note`, so a note written on the web survives.
    const { error: rErr } = await supabase.from('admin_player_ratings').upsert(
      {
        open_match_id: event.id,
        player_id: p.player_id,
        team_id: p.team_id,
        team_name: p.team_name,
        rated_by: user.id,
        rating,
      },
      { onConflict: 'open_match_id,player_id' },
    );
    if (rErr) {
      setRatings((r) => ({ ...r, [p.player_id]: prev }));
      setRatingError(rErr.code === '42P01' ? 'Run supabase_admin_hosting.sql in Supabase first.' : rErr.message);
    }
  };

  // What the current settings would produce, before anything is written.
  const plan = useMemo(() => {
    const pairs: [JoinedTeam, JoinedTeam][] = [];
    for (let i = 0; i < teams.length; i++) for (let j = i + 1; j < teams.length; j++) pairs.push([teams[i], teams[j]]);
    const match = Number(matchMinutes);
    const brk = Number(breakMinutes);
    const valid = Number.isFinite(match) && match >= 5 && Number.isFinite(brk) && brk >= 0;
    const slot = match + brk;
    const startMin = timeToMin(event.start_time);
    const endMin = event.end_time ? timeToMin(event.end_time) : startMin;
    // The last game needs no break after it.
    const finishMin = pairs.length && valid ? startMin + pairs.length * slot - brk : startMin;
    const overrunMin = valid ? Math.max(0, finishMin - endMin) : 0;
    const fitMatch =
      pairs.length && Number.isFinite(brk) && brk >= 0 ? Math.floor((endMin - startMin + brk) / pairs.length) - brk : 0;
    return { pairs, match, brk, valid, slot, startMin, finishMin, overrunMin, fitMatch };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamKey, matchMinutes, breakMinutes, event.start_time, event.end_time]);

  const pickReferee = (homeId: string, awayId: string): RosterPlayer | null => {
    const eligible = roster.filter((p) => p.team_id !== homeId && p.team_id !== awayId);
    return eligible.length ? eligible[Math.floor(Math.random() * eligible.length)] : null;
  };

  const generate = async () => {
    if (teams.length < 2) return;
    if (!plan.valid) return setError('Set a match length of at least 5 minutes and a break of 0 or more.');
    setBusy(true);
    setError(null);
    const rows = shuffle(plan.pairs).map(([home, away], i) => {
      const ref = pickReferee(home.team_id, away.team_id);
      return {
        open_match_id: event.id,
        round_label: 'Group',
        slot_index: i,
        scheduled_time: minToTime(plan.startMin + i * plan.slot),
        duration_minutes: plan.match,
        home_team_id: home.team_id,
        home_team_name: home.team_name,
        away_team_id: away.team_id,
        away_team_name: away.team_name,
        referee_player_id: ref?.player_id ?? null,
        referee_name: ref?.name ?? null,
        referee_team_id: ref?.team_id ?? null,
        referee_team_name: ref?.team_name ?? null,
        status: 'scheduled',
      };
    });
    // Replaces any existing schedule.
    await supabase.from('tournament_matches').delete().eq('open_match_id', event.id);
    const { error: insErr } = await withOptionalColumn('duration_minutes', async (include) => {
      const r = await supabase
        .from('tournament_matches')
        .insert(include ? rows : rows.map(({ duration_minutes: _d, ...rest }) => rest));
      return { data: null, error: r.error };
    });
    if (insErr) {
      setBusy(false);
      return setError(insErr.code === '42P01' ? 'Run supabase_tournament_schedule.sql in Supabase first.' : insErr.message);
    }
    const notifs = rows
      .filter((r) => r.referee_player_id)
      .map((r) => ({
        user_id: r.referee_player_id,
        type: 'referee_assignment',
        title: "You're refereeing a tournament game",
        body: `${r.home_team_name} vs ${r.away_team_name}${r.scheduled_time ? ` at ${r.scheduled_time}` : ''} · ${event.title}`,
        link: `/play/tournament/${event.id}`,
      }));
    if (notifs.length) await supabase.from('notifications').insert(notifs);
    await onChanged();
    setBusy(false);
  };

  const clearSchedule = async () => {
    setBusy(true);
    await supabase.from('tournament_matches').delete().eq('open_match_id', event.id);
    await onChanged();
    setBusy(false);
  };

  const saveResult = async (fx: AdminFixture) => {
    const d = scoreDraft[fx.id];
    const h = Number(d?.h);
    const a = Number(d?.a);
    if (!d || d.h === '' || d.a === '' || Number.isNaN(h) || Number.isNaN(a) || h < 0 || a < 0) {
      return setError('Enter both scores to save a result.');
    }
    setBusy(true);
    setError(null);
    const { error: upErr } = await supabase
      .from('tournament_matches')
      .update({ home_score: h, away_score: a, status: 'played' })
      .eq('id', fx.id);
    if (upErr) {
      setBusy(false);
      return setError(upErr.message);
    }
    setScoreDraft((prev) => {
      const next = { ...prev };
      delete next[fx.id];
      return next;
    });
    await onChanged();
    setBusy(false);
  };

  const handleKick = async () => {
    if (!kicking) return;
    setKickBusy(true);
    setKickError(null);
    const res = await kickTeamFromEvent(event.id, kicking.team_id, kickReason.trim());
    setKickBusy(false);
    if ('error' in res) return setKickError(res.error);
    const { teamName, refundedPence } = res.result;
    setKickNote(
      refundedPence > 0
        ? `${teamName} removed. ${fmtPence(refundedPence)} went back to ${LINKED_FINANCE ? 'the card that paid' : 'their team credit'}.`
        : `${teamName} removed. They had paid no buy-in, so nothing was refunded.`,
    );
    setKicking(null);
    setKickReason('');
    await onChanged();
  };

  const handleTakeDown = async () => {
    setDownBusy(true);
    setDownError(null);
    const res = await takeDownEvent(event.id, downReason.trim());
    setDownBusy(false);
    if ('error' in res) return setDownError(res.error);
    const { refundedPence, refundedTeams, refundedRingers = 0, refundedRingerPence = 0, warning } = res.result;
    const ringerNote = refundedRingers > 0
      ? ` ${fmtPence(refundedRingerPence)} refunded to ${refundedRingers} ringer${refundedRingers === 1 ? '' : 's'}.`
      : '';
    setDownNote(
      warning ??
        (refundedTeams > 0
          ? `Taken down. ${fmtPence(refundedPence)} returned to ${refundedTeams} team${refundedTeams === 1 ? '' : 's'}.${ringerNote}`
          : `Taken down. No buy-ins had been taken, so nothing was refunded.${ringerNote}`),
    );
    setConfirmingDown(false);
    setDownReason('');
    await onChanged();
  };

  // Staff, Uniter's own event, before kickoff: a refund after the football
  // has been played would be paying back a game that happened.
  const canRemove = !cancelled && !started;

  return (
    <View style={{ gap: 12, marginTop: 8 }}>
      <Text style={s.section}>Organiser</Text>

      {isHost && revenue && (
        <View style={s.card}>
          <View style={s.row}>
            <Text style={s.muted}>{started ? 'Revenue' : 'Taken so far'}</Text>
            <Text style={s.bold}>
              {fmtPence(revenue.collectedPence)}
              {revenue.estimated ? ' est.' : ''}
            </Text>
          </View>
          <Text style={[s.muted, { marginTop: 4 }]}>
            {revenue.payingTeams} paid entr{revenue.payingTeams === 1 ? 'y' : 'ies'}
            {!started && revenue.potentialPence > revenue.collectedPence
              ? ` · ${fmtPence(revenue.potentialPence)} if full`
              : ''}
            {revenue.discountsPence > 0 ? ` · ${fmtPence(revenue.discountsPence)} of invitation discounts` : ''}
          </Text>
        </View>
      )}

      {isHost && !cancelled && (
        <View style={[s.card, { gap: 10 }]}>
          <Text style={s.bold}>Schedule</Text>
          {teams.length < 2 ? (
            <Text style={s.muted}>A schedule can be drawn up once at least two teams have entered.</Text>
          ) : (
            <>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <View style={{ flex: 1 }}>
                  <Text style={s.label}>Match length (min)</Text>
                  <TextInput value={matchMinutes} onChangeText={setMatchMinutes} keyboardType="number-pad" style={s.input} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={s.label}>Break between (min)</Text>
                  <TextInput value={breakMinutes} onChangeText={setBreakMinutes} keyboardType="number-pad" style={s.input} />
                </View>
              </View>
              {plan.valid ? (
                <Text style={s.muted}>
                  {plan.pairs.length} game{plan.pairs.length === 1 ? '' : 's'} · {minToTime(plan.startMin)} –{' '}
                  {minToTime(plan.finishMin)}
                  {plan.overrunMin > 0
                    ? ` — runs ${fmtDuration(plan.overrunMin)} past the booked end (${event.end_time}).${
                        plan.fitMatch >= 5 ? ` ${plan.fitMatch} min matches would fit.` : ''
                      }`
                    : ''}
                </Text>
              ) : (
                <Text style={s.error}>A match needs at least 5 minutes, and a break can&apos;t be negative.</Text>
              )}
              {plan.overrunMin > 0 && plan.fitMatch >= 5 && (
                <Pressable onPress={() => setMatchMinutes(String(plan.fitMatch))} hitSlop={6}>
                  <Text style={[s.body, { color: theme.accentInk, fontFamily: fonts.semibold }]}>
                    Use {plan.fitMatch} min matches
                  </Text>
                </Pressable>
              )}
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Pressable
                  onPress={generate}
                  disabled={busy || !plan.valid}
                  style={[s.primary, { flex: 1, paddingVertical: 10 }, (busy || !plan.valid) && s.disabled]}>
                  {busy ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <Text style={[s.primaryText, { fontSize: 13 }]}>
                      {fixtures.length ? 'Regenerate schedule' : 'Generate schedule'}
                    </Text>
                  )}
                </Pressable>
                {fixtures.length > 0 && (
                  <Pressable onPress={clearSchedule} disabled={busy} style={[s.secondary, busy && s.disabled]}>
                    <Text style={s.secondaryText}>Clear</Text>
                  </Pressable>
                )}
              </View>
              {fixtures.length > 0 && (
                <Text style={s.muted}>Regenerating replaces every game, including any scores already saved.</Text>
              )}
            </>
          )}
        </View>
      )}

      {isHost && fixtures.length > 0 && (
        <View style={[s.card, { gap: 4 }]}>
          <Text style={s.bold}>Results</Text>
          {fixtures.map((fx, i) => {
            const d = scoreDraft[fx.id] ?? {
              h: fx.home_score != null ? String(fx.home_score) : '',
              a: fx.away_score != null ? String(fx.away_score) : '',
            };
            const set = (patch: Partial<{ h: string; a: string }>) =>
              setScoreDraft((prev) => ({ ...prev, [fx.id]: { ...d, ...patch } }));
            const dirty = !!scoreDraft[fx.id];
            return (
              <View key={fx.id} style={[i > 0 && s.divider, i === 0 && { marginTop: 6 }]}>
                <Text style={s.muted}>
                  {fx.scheduled_time ?? `#${i + 1}`}
                  {fx.status === 'played' ? ' · saved' : ''}
                </Text>
                <View style={[s.row, { marginTop: 4 }]}>
                  <Text style={[s.body, { flex: 1, textAlign: 'right' }]} numberOfLines={1}>
                    {fx.home_team_name ?? 'TBC'}
                  </Text>
                  <TextInput
                    value={d.h}
                    onChangeText={(v) => set({ h: v.replace(/\D/g, '') })}
                    keyboardType="number-pad"
                    style={[s.input, { width: 44, textAlign: 'center', paddingHorizontal: 4, paddingVertical: 6 }]}
                  />
                  <Text style={s.muted}>–</Text>
                  <TextInput
                    value={d.a}
                    onChangeText={(v) => set({ a: v.replace(/\D/g, '') })}
                    keyboardType="number-pad"
                    style={[s.input, { width: 44, textAlign: 'center', paddingHorizontal: 4, paddingVertical: 6 }]}
                  />
                  <Text style={[s.body, { flex: 1 }]} numberOfLines={1}>
                    {fx.away_team_name ?? 'TBC'}
                  </Text>
                </View>
                <Pressable onPress={() => setStatsFor(fx)} hitSlop={6} style={{ marginTop: 6 }}>
                  <Text style={[s.body, { color: theme.accentInk, fontFamily: fonts.semibold }]}>
                    Players, goals &amp; assists ›
                  </Text>
                </Pressable>
                {dirty && (
                  <Pressable
                    onPress={() => saveResult(fx)}
                    disabled={busy}
                    style={[s.primary, { paddingVertical: 8, marginTop: 8 }, busy && s.disabled]}>
                    <Text style={[s.primaryText, { fontSize: 13 }]}>Save result</Text>
                  </Pressable>
                )}
              </View>
            );
          })}
        </View>
      )}

      {error && <Text style={s.error}>{error}</Text>}

      {isHost && !cancelled && !started && teams.length < event.max_teams && (
        <Pressable onPress={() => setInviting(true)} style={[s.card, s.row]}>
          <Text style={s.bold}>Invite teams</Text>
          <Text style={s.muted}>With a discount if you like ›</Text>
        </Pressable>
      )}

      {/* Player ratings — the list folds away, since it is every player in
          every entered squad. */}
      {isHost && roster.length > 0 && (
        <View style={s.card}>
          <Pressable onPress={() => setRatingsOpen((o) => !o)} style={s.row} hitSlop={6}>
            <Text style={s.bold}>Player ratings</Text>
            <Text style={s.muted}>
              {Object.keys(ratings).length}/{roster.length} rated {ratingsOpen ? '▲' : '▼'}
            </Text>
          </Pressable>
          {ratingsOpen && (
            <View style={{ gap: 10, marginTop: 10 }}>
              <Text style={s.muted}>1–10 for how each player did. It shows on their profile as an event rating.</Text>
              {teams.map((t) => {
                const players = roster.filter((p) => p.team_id === t.team_id);
                if (players.length === 0) return null;
                return (
                  <View key={t.team_id} style={{ gap: 8 }}>
                    <Text style={[s.label, { marginBottom: 0 }]}>{t.team_name}</Text>
                    {players.map((p) => (
                      <View key={p.player_id} style={{ gap: 4 }}>
                        <Text style={s.body}>
                          {p.name}
                          {p.is_ringer ? <Text style={s.muted}> · ringer</Text> : null}
                        </Text>
                        <View style={{ flexDirection: 'row', gap: 4 }}>
                          {Array.from({ length: 10 }, (_, k) => k + 1).map((n) => {
                            const on = ratings[p.player_id] === n;
                            return (
                              <Pressable
                                key={n}
                                onPress={() => void rate(p, n)}
                                style={[s.pill, { flex: 1, alignItems: 'center', paddingHorizontal: 0, paddingVertical: 5 }, on && s.pillLive]}>
                                <Text style={[s.pillText, { fontSize: 12 }, on && s.pillLiveText]}>{n}</Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      </View>
                    ))}
                  </View>
                );
              })}
              {ratingError && <Text style={s.error}>{ratingError}</Text>}
            </View>
          )}
        </View>
      )}

      {statsFor && user && (
        <AdminFixtureStatsSheet
          fixture={statsFor}
          openMatchId={event.id}
          roster={roster}
          userId={user.id}
          onClose={() => setStatsFor(null)}
          onSaved={() => {
            setStatsFor(null);
            setScoreDraft((prev) => {
              const next = { ...prev };
              delete next[statsFor.id];
              return next;
            });
            void onChanged();
          }}
        />
      )}
      {inviting && user && (
        <AdminInviteSheet
          openMatchId={event.id}
          title={event.title}
          buyInPence={event.price_per_team_pence}
          userId={user.id}
          inviterName={event.organiser_admin_name ?? 'Uniter'}
          onClose={() => setInviting(false)}
        />
      )}

      {canRemove && teams.length > 0 && (
        <View style={[s.card, { gap: 8 }]}>
          <Text style={s.bold}>Entered teams</Text>
          {teams.map((t) => (
            <View key={t.team_id} style={{ gap: 8 }}>
              <View style={s.row}>
                <Text style={[s.body, { flex: 1 }]} numberOfLines={1}>
                  {t.team_name || 'Team'}
                </Text>
                {kicking?.team_id !== t.team_id && (
                  <Pressable
                    onPress={() => {
                      setKicking(t);
                      setKickReason('');
                      setKickError(null);
                      setKickNote(null);
                    }}
                    hitSlop={6}>
                    <Text style={s.dangerOutlineText}>Remove</Text>
                  </Pressable>
                )}
              </View>
              {kicking?.team_id === t.team_id && (
                <View style={{ gap: 8 }}>
                  <Text style={s.muted}>
                    Their buy-in is refunded, then they&apos;re taken out of the event and its fixtures. Their captain
                    is told the reason. Regenerate the schedule afterwards.
                  </Text>
                  <TextInput
                    value={kickReason}
                    onChangeText={setKickReason}
                    autoFocus
                    placeholder="Reason — shown to their captain"
                    placeholderTextColor={theme.textSecondary}
                    style={s.input}
                  />
                  {kickError && <Text style={s.error}>{kickError}</Text>}
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <Pressable onPress={() => setKicking(null)} disabled={kickBusy} style={[s.secondary, kickBusy && s.disabled]}>
                      <Text style={s.secondaryText}>Cancel</Text>
                    </Pressable>
                    <Pressable
                      onPress={handleKick}
                      disabled={kickBusy || !kickReason.trim()}
                      style={[s.danger, (kickBusy || !kickReason.trim()) && s.disabled]}>
                      <Text style={s.dangerText}>{kickBusy ? 'Removing…' : 'Remove and refund'}</Text>
                    </Pressable>
                  </View>
                </View>
              )}
            </View>
          ))}
        </View>
      )}
      {kickNote && <Text style={s.muted}>{kickNote}</Text>}

      {canRemove && (
        <View style={[s.card, { gap: 8 }]}>
          <Text style={s.bold}>Take this event down</Text>
          {!confirmingDown ? (
            <>
              <Text style={s.muted}>
                Cancels it for everyone and refunds every buy-in. Each entered captain is told the reason.
              </Text>
              <Pressable onPress={() => setConfirmingDown(true)} style={s.dangerOutline}>
                <Text style={s.dangerOutlineText}>Take down event</Text>
              </Pressable>
            </>
          ) : (
            <>
              <Text style={s.muted}>This can&apos;t be undone.</Text>
              <TextInput
                value={downReason}
                onChangeText={setDownReason}
                autoFocus
                placeholder="Reason — e.g. pitch double-booked, too few teams"
                placeholderTextColor={theme.textSecondary}
                style={s.input}
              />
              {downError && <Text style={s.error}>{downError}</Text>}
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Pressable
                  onPress={() => {
                    setConfirmingDown(false);
                    setDownError(null);
                  }}
                  disabled={downBusy}
                  style={[s.secondary, downBusy && s.disabled]}>
                  <Text style={s.secondaryText}>Keep it up</Text>
                </Pressable>
                <Pressable
                  onPress={handleTakeDown}
                  disabled={downBusy || !downReason.trim()}
                  style={[s.danger, (downBusy || !downReason.trim()) && s.disabled]}>
                  <Text style={s.dangerText}>{downBusy ? 'Taking down…' : 'Take down and refund'}</Text>
                </Pressable>
              </View>
            </>
          )}
        </View>
      )}
      {downNote && <Text style={s.muted}>{downNote}</Text>}
    </View>
  );
}
