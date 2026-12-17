// Invite teams to an event — the port of the web's
// components/TournamentInvitePanel.tsx for Uniter staff. Same writes: one
// tournament_invitations row per team (with an optional discount off the
// buy-in, applied server-side when they enter) and a bell notification to
// each captain. Teams already entered or invited aren't offered.

import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';

import { supabase } from '@/lib/supabase';
import { fonts, radius } from '~/theme';
import { useTheme } from '~/use-theme';

type TeamRow = { id: string; name: string; location: string | null; level: string | null; captain_id: string | null };

const money = (p: number) => `£${(p / 100).toFixed(2)}`;

export function AdminInviteSheet({
  openMatchId,
  title,
  buyInPence,
  userId,
  inviterName,
  onClose,
}: {
  openMatchId: string;
  title: string;
  buyInPence: number;
  userId: string;
  inviterName: string;
  onClose: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const [teams, setTeams] = useState<TeamRow[]>([]);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [discount, setDiscount] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const [{ data: all }, { data: joined }, { data: invited }] = await Promise.all([
        supabase.from('teams').select('id, name, location, level, captain_id').order('name'),
        supabase.from('open_match_teams').select('team_id').eq('open_match_id', openMatchId),
        supabase.from('tournament_invitations').select('team_id').eq('open_match_id', openMatchId),
      ]);
      setExcluded(new Set([...(joined ?? []), ...(invited ?? [])].map((r) => r.team_id as string)));
      setTeams((all ?? []) as TeamRow[]);
      setLoading(false);
    })();
  }, [openMatchId]);

  const discountPence = Math.min(buyInPence, Math.max(0, Math.round(Number(discount || '0') * 100)));
  const available = useMemo(() => {
    const q = search.trim().toLowerCase();
    return teams
      .filter((t) => !excluded.has(t.id))
      .filter((t) => !q || `${t.name} ${t.location ?? ''} ${t.level ?? ''}`.toLowerCase().includes(q));
  }, [teams, excluded, search]);

  const send = async () => {
    if (selected.size === 0) return;
    setBusy(true);
    setError(null);
    const picked = teams.filter((t) => selected.has(t.id));
    const { error: insErr } = await supabase.from('tournament_invitations').upsert(
      picked.map((t) => ({
        open_match_id: openMatchId,
        team_id: t.id,
        team_name: t.name,
        invited_by: userId,
        inviter_kind: 'admin',
        discount_pence: discountPence,
        status: 'pending',
      })),
      { onConflict: 'open_match_id,team_id', ignoreDuplicates: true },
    );
    if (insErr) {
      setBusy(false);
      return setError(insErr.code === '42P01' ? 'Run supabase_tournament_invitations.sql in Supabase first.' : insErr.message);
    }
    const notifs = picked
      .filter((t) => t.captain_id)
      .map((t) => ({
        user_id: t.captain_id,
        type: 'tournament_invite',
        title: 'Tournament invitation',
        body: `${inviterName} invited ${t.name} to ${title}${discountPence > 0 ? ` — ${money(discountPence)} off the buy-in` : ''}`,
        link: `/play/tournament/${openMatchId}`,
      }));
    if (notifs.length) await supabase.from('notifications').insert(notifs);
    setSent((n) => n + picked.length);
    setExcluded((prev) => new Set([...prev, ...picked.map((t) => t.id)]));
    setSelected(new Set());
    setBusy(false);
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.scrim} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={() => {}}>
          <View style={styles.head}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>Invite teams</Text>
              <Text style={styles.muted}>to {title}</Text>
            </View>
            <Pressable onPress={onClose} hitSlop={10}>
              <Ionicons name="close" size={22} color={theme.textSecondary} />
            </Pressable>
          </View>

          {sent > 0 && <Text style={styles.ok}>{sent} invitation{sent === 1 ? '' : 's'} sent.</Text>}

          <View style={styles.discount}>
            <View style={{ flex: 1 }}>
              <Text style={styles.body}>Discount off the buy-in</Text>
              <Text style={styles.muted}>
                Buy-in {money(buyInPence)} · they pay {money(buyInPence - discountPence)}
              </Text>
            </View>
            <TextInput value={discount} onChangeText={setDiscount} keyboardType="decimal-pad" placeholder="£0" placeholderTextColor={theme.textSecondary} style={[styles.input, { width: 80 }]} />
          </View>

          <TextInput value={search} onChangeText={setSearch} placeholder="Search teams" placeholderTextColor={theme.textSecondary} style={styles.input} />

          {loading ? (
            <ActivityIndicator color={theme.accent} style={{ marginVertical: 20 }} />
          ) : (
            <ScrollView style={{ maxHeight: 340 }} contentContainerStyle={{ gap: 6 }}>
              {available.length === 0 && <Text style={styles.muted}>No teams left to invite.</Text>}
              {available.map((t) => {
                const on = selected.has(t.id);
                return (
                  <Pressable
                    key={t.id}
                    onPress={() =>
                      setSelected((prev) => {
                        const n = new Set(prev);
                        if (n.has(t.id)) n.delete(t.id);
                        else n.add(t.id);
                        return n;
                      })
                    }
                    style={[styles.team, on && styles.teamOn]}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.body}>{t.name}</Text>
                      {!!(t.location || t.level) && (
                        <Text style={styles.muted}>{[t.location, t.level].filter(Boolean).join(' · ')}</Text>
                      )}
                    </View>
                    <Ionicons name={on ? 'checkbox' : 'square-outline'} size={20} color={on ? theme.accentInk : theme.textSecondary} />
                  </Pressable>
                );
              })}
            </ScrollView>
          )}

          {error && <Text style={styles.error}>{error}</Text>}
          <Pressable onPress={send} disabled={busy || selected.size === 0} style={[styles.primary, (busy || selected.size === 0) && { opacity: 0.5 }]}>
            <Text style={styles.primaryText}>
              {busy ? 'Sending…' : selected.size ? `Invite ${selected.size} team${selected.size === 1 ? '' : 's'}` : 'Pick teams to invite'}
            </Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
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
    head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    title: { color: theme.textPrimary, fontFamily: fonts.bold, fontSize: 17 },
    body: { color: theme.textPrimary, fontFamily: fonts.medium, fontSize: 13 },
    muted: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 12 },
    ok: { color: theme.accentInk, fontFamily: fonts.semibold, fontSize: 12 },
    error: { color: theme.danger, fontFamily: fonts.medium, fontSize: 13 },
    discount: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: theme.border, borderRadius: radius.btn, padding: 10 },
    input: {
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: radius.btn,
      paddingHorizontal: 12,
      paddingVertical: 9,
      color: theme.textPrimary,
      fontFamily: fonts.regular,
      fontSize: 14,
    },
    team: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: theme.border, borderRadius: radius.btn, padding: 10 },
    teamOn: { backgroundColor: theme.successBg, borderColor: theme.successBorder },
    primary: { backgroundColor: theme.accent, borderRadius: radius.btn, paddingVertical: 13, alignItems: 'center' },
    primaryText: { color: '#fff', fontFamily: fonts.bold, fontSize: 15 },
  });
