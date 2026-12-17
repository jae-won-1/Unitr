// The admin hub — the port of the web's app/admin/page.tsx, and the screen a
// Uniter staff account opens on (the root layout's Gate). Every event this
// admin hosts, upcoming and past, with what each has taken. Tapping one opens
// its page, where the organiser tools are (schedule, scores, remove a team,
// take it down).
//
// Same queries as the web page, including its fallback for a database without
// supabase_admin_hosting.sql (42703).

import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';

import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/lib/supabase';
import { fmtKickoff, isUpcomingDate, sortKey } from '@/lib/match-dates';
import { fmtPence, loadEventRevenue, type EventRevenue } from '@/lib/event-revenue';
import { AdminShell, makeAdminStyles } from '~/components/admin-shell';
import { fonts } from '~/theme';
import { useTheme } from '~/use-theme';

type HostedEvent = {
  id: string;
  title: string;
  match_type: string;
  pitch_name: string;
  venue_address: string | null;
  match_date: string;
  start_time: string;
  max_teams: number;
  price_per_team_pence: number;
  status: string;
  joined: number;
  revenue: EventRevenue;
};

const TYPE_LABEL: Record<string, string> = { tournament: 'Tournament', league: 'League', match: 'Friendly' };

export default function AdminHub() {
  const theme = useTheme();
  const s = makeAdminStyles(theme);
  const { user } = useAuth();
  const [events, setEvents] = useState<HostedEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    const { data, error: err } = await supabase
      .from('open_matches')
      .select('id, title, match_type, pitch_name, venue_address, match_date, start_time, max_teams, price_per_team_pence, status')
      .eq('organiser_admin_id', user.id);
    if (err) {
      setError(err.code === '42703' ? 'Run supabase_admin_hosting.sql in the Supabase SQL editor first.' : err.message);
      setLoading(false);
      setRefreshing(false);
      return;
    }
    const rows = data ?? [];
    const revenue = await loadEventRevenue(rows);
    const blank = { collectedPence: 0, payingTeams: 0, entries: 0, discountsPence: 0, potentialPence: 0, estimated: false };
    setEvents(
      rows.map((r) => {
        const rev = revenue.get(r.id) ?? blank;
        return { ...r, joined: rev.entries, revenue: rev } as HostedEvent;
      }),
    );
    setError(null);
    setLoading(false);
    setRefreshing(false);
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  const upcoming = events
    .filter((e) => isUpcomingDate(e.match_date))
    .sort((a, b) => sortKey(a.match_date, a.start_time).localeCompare(sortKey(b.match_date, b.start_time)));
  const past = events
    .filter((e) => !isUpcomingDate(e.match_date))
    .sort((a, b) => sortKey(b.match_date, b.start_time).localeCompare(sortKey(a.match_date, a.start_time)));
  const totalCollected = events.reduce((sum, e) => sum + e.revenue.collectedPence, 0);
  const totalPaying = events.reduce((sum, e) => sum + e.revenue.payingTeams, 0);
  const totalDiscounts = events.reduce((sum, e) => sum + e.revenue.discountsPence, 0);
  const estimated = events.some((e) => e.revenue.estimated);

  return (
    <AdminShell
      tab="hub"
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void load();
      }}>
      <Pressable onPress={() => router.replace('/admin/create')} style={s.primary}>
        <Text style={s.primaryText}>+ Host an event</Text>
      </Pressable>

      {loading ? (
        <View style={s.center}>
          <ActivityIndicator color={theme.accent} />
        </View>
      ) : error ? (
        <View style={s.empty}>
          <Text style={s.muted}>{error}</Text>
        </View>
      ) : (
        <>
          {/* Admin-hosted buy-ins stay with Uniter (the admin paid the venue
              outside the app), so this total is Uniter's own. */}
          <View style={s.card}>
            <View style={[s.row, { alignItems: 'flex-end' }]}>
              <View>
                <Text style={s.muted}>Revenue from your events</Text>
                <Text style={{ color: theme.textPrimary, fontFamily: fonts.extrabold, fontSize: 24 }}>
                  {fmtPence(totalCollected)}
                </Text>
              </View>
              <Text style={[s.muted, { textAlign: 'right' }]}>
                {events.length} event{events.length === 1 ? '' : 's'}
                {'\n'}
                {totalPaying} paid entr{totalPaying === 1 ? 'y' : 'ies'}
              </Text>
            </View>
            {totalDiscounts > 0 && (
              <Text style={[s.muted, s.divider]}>After {fmtPence(totalDiscounts)} of invitation discounts.</Text>
            )}
            {estimated && (
              <Text style={[s.muted, s.divider]}>
                Estimated from entries at list price — run supabase_credit_ledger.sql for exact figures.
              </Text>
            )}
          </View>

          {/* Both sections always render so the screen keeps a fixed shape. */}
          <EventSection title="Upcoming" events={upcoming} empty="Nothing hosted yet — post a tournament, league or friendly." />
          <EventSection title="Past" events={past} empty="Past events will appear here." />
        </>
      )}
    </AdminShell>
  );
}

function EventSection({ title, events, empty }: { title: string; events: HostedEvent[]; empty: string }) {
  const theme = useTheme();
  const s = makeAdminStyles(theme);
  return (
    <View style={{ gap: 8 }}>
      <Text style={s.section}>{title}</Text>
      {events.length === 0 ? (
        <View style={s.empty}>
          <Text style={s.muted}>{empty}</Text>
        </View>
      ) : (
        events.map((ev) => <EventCard key={ev.id} ev={ev} />)
      )}
    </View>
  );
}

function EventCard({ ev }: { ev: HostedEvent }) {
  const theme = useTheme();
  const s = makeAdminStyles(theme);
  const upcoming = isUpcomingDate(ev.match_date);
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/tournament/[id]', params: { id: ev.id } })}
      style={({ pressed }) => [s.card, pressed && { opacity: 0.85 }]}>
      <View style={s.row}>
        <Text style={[s.bold, { flex: 1 }]} numberOfLines={1}>
          {ev.title}
        </Text>
        <View style={[s.pill, s.pillLive]}>
          <Text style={[s.pillText, s.pillLiveText]}>{TYPE_LABEL[ev.match_type] ?? ev.match_type}</Text>
        </View>
      </View>
      <Text style={[s.muted, { marginTop: 3 }]} numberOfLines={1}>
        {ev.pitch_name}
        {ev.venue_address ? ` · ${ev.venue_address}` : ''}
      </Text>
      <View style={[s.row, { marginTop: 6 }]}>
        <Text style={s.muted}>{fmtKickoff(ev.match_date, ev.start_time)}</Text>
        <Text style={[s.body, { fontFamily: fonts.semibold, fontSize: 12 }]}>
          {ev.joined}/{ev.max_teams} teams
          <Text style={s.muted}> · {fmtPence(ev.price_per_team_pence)}/team</Text>
        </Text>
      </View>
      {ev.status !== 'open' && (
        <Text style={[s.muted, { marginTop: 4, textTransform: 'uppercase', fontFamily: fonts.semibold }]}>
          {ev.status}
        </Text>
      )}
      <View style={[s.row, s.divider]}>
        <Text style={s.muted}>{upcoming ? 'Taken so far' : 'Revenue'}</Text>
        <Text style={[s.body, { fontFamily: fonts.bold, fontSize: 12 }]}>
          {fmtPence(ev.revenue.collectedPence)}
          {ev.revenue.estimated ? ' est.' : ''}
          {upcoming && ev.revenue.potentialPence > ev.revenue.collectedPence && (
            <Text style={s.muted}> · {fmtPence(ev.revenue.potentialPence)} if full</Text>
          )}
        </Text>
      </View>
    </Pressable>
  );
}
