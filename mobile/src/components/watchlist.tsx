// My Team → Members → Watchlist — the phone's port of Watchlist in the web's
// components/my-team/MembersTab.tsx. Players a leader is thinking about
// signing; private, the player is never told. Offers go through the shared
// sendOffer (lib/transfer-market.ts), filed under the team's captain.

import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';

import { supabase } from '@/lib/supabase';
import { sendOffer } from '@/lib/transfer-market';
import { fonts, radius, cardShadow } from '~/theme';
import { useTheme } from '~/use-theme';
import { initialsOf } from '~/components/chat';

type WatchRow = { id: string; playerId: string; name: string; position: string | null; note: string | null };

export function Watchlist({ teamId, userId, isCaptain }: { teamId: string; userId: string; isCaptain: boolean }) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const [rows, setRows] = useState<WatchRow[]>([]);
  const [unavailable, setUnavailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [sent, setSent] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('player_watchlist')
      .select('id, player_id, note')
      .eq('team_id', teamId)
      .order('created_at', { ascending: false });
    if (error) {
      setUnavailable(true);
      setLoading(false);
      return;
    }
    // player_watchlist.player_id → auth.users, not profiles: names come from a second query.
    const list = (data ?? []) as { id: string; player_id: string; note: string | null }[];
    const ids = list.map((r) => r.player_id);
    const { data: profiles } = ids.length
      ? await supabase.from('profiles').select('id, full_name, position').in('id', ids)
      : { data: [] };
    const byId = new Map(
      ((profiles ?? []) as { id: string; full_name: string | null; position: string | null }[]).map((p) => [p.id, p]),
    );
    setRows(
      list.map((r) => ({
        id: r.id,
        playerId: r.player_id,
        name: byId.get(r.player_id)?.full_name ?? 'Player',
        position: byId.get(r.player_id)?.position ?? null,
        note: r.note,
      })),
    );
    setUnavailable(false);
    setLoading(false);
  }, [teamId]);

  useEffect(() => {
    if (isCaptain) void load();
    else setLoading(false);
  }, [isCaptain, load]);

  const remove = async (id: string) => {
    await supabase.from('player_watchlist').delete().eq('id', id);
    setRows((prev) => prev.filter((r) => r.id !== id));
  };

  const offer = async (playerId: string) => {
    setBusyId(playerId);
    await sendOffer(teamId, userId, playerId, null);
    setSent((prev) => new Set(prev).add(playerId));
    setBusyId(null);
  };

  if (loading) return <ActivityIndicator color={theme.accent} style={{ marginVertical: 20 }} />;

  if (!isCaptain) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyTitle}>Captain only</Text>
        <Text style={styles.emptyBody}>Scouting notes stay with whoever picks the squad.</Text>
      </View>
    );
  }

  if (unavailable) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyTitle}>Not set up yet</Text>
        <Text style={styles.emptyBody}>The watchlist isn&apos;t set up yet — run supabase_player_watchlist.sql.</Text>
      </View>
    );
  }

  if (rows.length === 0) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyTitle}>Nobody on the watchlist</Text>
        <Text style={styles.emptyBody}>Save players from the Transfer Market and decide later. They&apos;re never notified.</Text>
        <Pressable onPress={() => router.push('/transfer')} style={styles.primary}>
          <Text style={styles.primaryText}>Go Scouting</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={{ gap: 8 }}>
      {rows.map((r) => {
        const done = sent.has(r.playerId);
        const busy = busyId === r.playerId;
        return (
          <View key={r.id} style={styles.card}>
            <View style={styles.row}>
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>{initialsOf(r.name) || '?'}</Text>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.name} numberOfLines={1}>{r.name}</Text>
                <Text style={styles.sub}>{r.position ?? '—'}</Text>
              </View>
            </View>
            {!!r.note && <Text style={styles.note}>{r.note}</Text>}
            <View style={[styles.row, { marginTop: 10 }]}>
              <Pressable
                onPress={() => void offer(r.playerId)}
                disabled={busy || done}
                style={[styles.primary, { flex: 1, marginTop: 0 }, (busy || done) && { opacity: 0.5 }]}>
                <Text style={styles.primaryText}>{done ? 'Offer sent' : busy ? 'Sending…' : 'Send offer'}</Text>
              </Pressable>
              <Pressable onPress={() => void remove(r.id)} style={styles.secondary}>
                <Text style={styles.secondaryText}>Remove</Text>
              </Pressable>
            </View>
          </View>
        );
      })}
    </View>
  );
}

const makeStyles = (theme: ReturnType<typeof useTheme>) =>
  StyleSheet.create({
    empty: {
      backgroundColor: theme.surface,
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: radius.card,
      padding: 20,
      alignItems: 'center',
      gap: 4,
      ...cardShadow,
    },
    emptyTitle: { color: theme.textPrimary, fontFamily: fonts.semibold, fontSize: 14 },
    emptyBody: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 12, textAlign: 'center', lineHeight: 17 },
    card: {
      backgroundColor: theme.surface,
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: radius.card,
      padding: 12,
      ...cardShadow,
    },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    avatar: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: theme.accent2,
      alignItems: 'center',
      justifyContent: 'center',
    },
    avatarText: { color: '#fff', fontFamily: fonts.bold, fontSize: 13 },
    name: { color: theme.textPrimary, fontFamily: fonts.semibold, fontSize: 14 },
    sub: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 11, marginTop: 1 },
    note: { color: theme.textSecondary, fontFamily: fonts.regular, fontStyle: 'italic', fontSize: 11, marginTop: 8 },
    primary: {
      marginTop: 10,
      backgroundColor: theme.accent,
      borderRadius: radius.btn,
      paddingHorizontal: 18,
      paddingVertical: 9,
      alignItems: 'center',
    },
    primaryText: { color: '#fff', fontFamily: fonts.bold, fontSize: 12 },
    secondary: {
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: radius.btn,
      paddingHorizontal: 14,
      paddingVertical: 9,
    },
    secondaryText: { color: theme.textSecondary, fontFamily: fonts.semibold, fontSize: 12 },
  });
