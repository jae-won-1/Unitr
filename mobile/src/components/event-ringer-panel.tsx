// "Need a ringer?" for a team entered in an event — the captain's half of
// event ringers (lib/ringer-server.ts). Shown on the event's page to the
// captain and co-captains, from entry until kickoff.
//
// The captain says how many players, which positions and what each pays
// (£0–£50). The money goes straight into the team's linked account, so a
// paid request needs Team finance's bank account — the route says so if not.
// A request is public (Find Games → Fill In) or invite-only; either way named
// players can be invited, and each gets a bell notification.
//
// Writes go through /api/ringer/request and /api/ringer/invite; reads are
// plain queries (requests and signups are public, invitations readable by
// the team's leaders).

import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';

import { supabase } from '@/lib/supabase';
import { authedPost } from '@/lib/authed-fetch';
import { feeOnTop } from '@/lib/payment-fee';
import { fonts, radius, cardShadow } from '~/theme';
import { useTheme } from '~/use-theme';

const POSITIONS = ['GK', 'DEF', 'MID', 'ATT'];
const MAX_SPOTS = 10;

type RequestRow = {
  id: string;
  positions: string[] | null;
  spots: number;
  notes: string | null;
  price_pence: number;
  status: string;
  invite_only: boolean | null;
};
type Person = { id: string; name: string };
type Invite = Person & { status: string };

const money = (p: number) => `£${(p / 100).toFixed(2)}`;

export function EventRingerPanel({ openMatchId, teamId }: { openMatchId: string; teamId: string }) {
  const theme = useTheme();
  const styles = makeStyles(theme);

  const [request, setRequest] = useState<RequestRow | null | undefined>(undefined);
  const [signups, setSignups] = useState<Person[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [squad, setSquad] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState(false);

  const [spots, setSpots] = useState(1);
  const [positions, setPositions] = useState<string[]>([]);
  const [price, setPrice] = useState('5');
  const [notes, setNotes] = useState('');
  const [inviteOnly, setInviteOnly] = useState(false);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Person[]>([]);
  const [picked, setPicked] = useState<Person[]>([]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    const full = await supabase
      .from('ringer_requests')
      .select('id, positions, spots, notes, price_pence, status, invite_only')
      .eq('open_match_id', openMatchId)
      .eq('team_id', teamId)
      .maybeSingle();
    if (full.error) {
      setError("Ringers aren't set up on this database yet — run supabase_event_ringers.sql.");
      setRequest(null);
      return;
    }
    const row = (full.data as RequestRow | null) ?? null;
    setRequest(row && row.status !== 'cancelled' ? row : null);
    if (row && row.status !== 'cancelled') {
      setSpots(row.spots ?? 1);
      setPositions(row.positions ?? []);
      setPrice(((row.price_pence ?? 0) / 100).toFixed(2).replace(/\.00$/, ''));
      setNotes(row.notes ?? '');
      setInviteOnly(Boolean(row.invite_only));
    }

    const [{ data: members }, { data: team }] = await Promise.all([
      supabase.from('team_members').select('player_id').eq('team_id', teamId).eq('status', 'approved'),
      supabase.from('teams').select('captain_id').eq('id', teamId).maybeSingle(),
    ]);
    setSquad(new Set([...(members ?? []).map((m) => m.player_id as string), team?.captain_id as string]));

    if (!row || row.status === 'cancelled') {
      setSignups([]);
      setInvites([]);
      return;
    }
    const [{ data: su }, { data: inv }] = await Promise.all([
      supabase.from('ringer_signups').select('player_id').eq('request_id', row.id),
      supabase.from('ringer_invitations').select('player_id, status').eq('request_id', row.id),
    ]);
    const ids = [...new Set([...(su ?? []), ...(inv ?? [])].map((r) => r.player_id as string))];
    const { data: profs } = ids.length
      ? await supabase.from('profiles').select('id, full_name').in('id', ids)
      : { data: [] as { id: string; full_name: string }[] };
    const nameOf = new Map((profs ?? []).map((p) => [p.id as string, (p.full_name as string) ?? 'Player']));
    setSignups((su ?? []).map((s) => ({ id: s.player_id as string, name: nameOf.get(s.player_id as string) ?? 'Player' })));
    setInvites(
      (inv ?? [])
        .filter((i) => i.status !== 'cancelled')
        .map((i) => ({ id: i.player_id as string, name: nameOf.get(i.player_id as string) ?? 'Player', status: i.status as string })),
    );
  }, [openMatchId, teamId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Registered players by name — never this team's own squad.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      return;
    }
    let live = true;
    const t = setTimeout(async () => {
      const { data } = await supabase
        .from('profiles')
        .select('id, full_name')
        .eq('account_type', 'player')
        .ilike('full_name', `%${q.replace(/[%_]/g, '')}%`)
        .limit(15);
      if (!live) return;
      const invited = new Set([...invites.map((i) => i.id), ...signups.map((s) => s.id)]);
      setResults(
        (data ?? [])
          .filter((p) => !squad.has(p.id as string) && !invited.has(p.id as string))
          .map((p) => ({ id: p.id as string, name: (p.full_name as string) ?? 'Player' })),
      );
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query, squad, invites, signups]);

  const pricePence = Math.round(Number(price || '0') * 100);

  const save = async () => {
    if (Number.isNaN(pricePence) || pricePence < 0) return setError('Enter a price of £0 or more.');
    setBusy(true);
    setError(null);
    setNote(null);
    const res = await authedPost('/api/ringer/request', {
      openMatchId, teamId, spots, positions, pricePence, notes, inviteOnly,
    });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setError(body.error ?? "Couldn't save the request.");
    setEditing(false);
    setNote(request ? 'Request updated.' : inviteOnly ? 'Request saved — invite players below.' : 'Posted — it is in Find Games now.');
    await load();
  };

  const cancel = async () => {
    setBusy(true);
    setError(null);
    const res = await authedPost('/api/ringer/request', { openMatchId, teamId, action: 'cancel' });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setError(body.error ?? "Couldn't cancel the request.");
    setNote('Request cancelled. Ringers already in stay in.');
    await load();
  };

  const sendInvites = async () => {
    if (!request || picked.length === 0) return;
    setBusy(true);
    setError(null);
    const res = await authedPost('/api/ringer/invite', { requestId: request.id, action: 'invite', playerIds: picked.map((p) => p.id) });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setError(body.error ?? "Couldn't send the invitations.");
    setNote(`${body.invited ?? picked.length} invitation${(body.invited ?? picked.length) === 1 ? '' : 's'} sent.`);
    setPicked([]);
    setQuery('');
    await load();
  };

  const withdraw = async (playerId: string) => {
    if (!request) return;
    await authedPost('/api/ringer/invite', { requestId: request.id, action: 'cancel', playerId });
    await load();
  };

  if (request === undefined) {
    return (
      <View style={styles.card}>
        <ActivityIndicator color={theme.accent} />
      </View>
    );
  }

  const showForm = editing || !request;
  const filled = !!request && request.status === 'filled';

  return (
    <View style={[styles.card, { gap: 10 }]}>
      <View style={styles.row}>
        <Ionicons name="person-add-outline" size={18} color={theme.accentInk} />
        <Text style={styles.title}>Need a ringer?</Text>
      </View>
      <Text style={styles.muted}>
        Short after a drop-out? Ask for players — they pay the price you set, straight into the team&apos;s account.
      </Text>

      {request && !editing && (
        <View style={styles.summary}>
          <Text style={styles.body}>
            {signups.length}/{request.spots} joined · {request.price_pence > 0 ? `${money(request.price_pence)} each` : 'free'}
            {request.invite_only ? ' · invite only' : ' · in Find Games'}
            {filled ? ' · full' : ''}
          </Text>
          {(request.positions ?? []).length > 0 && <Text style={styles.muted}>Positions: {(request.positions ?? []).join(', ')}</Text>}
          {signups.map((s) => (
            <View key={s.id} style={styles.row}>
              <Ionicons name="checkmark-circle" size={14} color={theme.accentInk} />
              <Text style={styles.body}>{s.name}</Text>
            </View>
          ))}
          <View style={styles.btnRow}>
            <Pressable onPress={() => setEditing(true)} style={styles.secondary}>
              <Text style={styles.secondaryText}>Edit</Text>
            </Pressable>
            <Pressable onPress={cancel} disabled={busy} style={[styles.secondary, busy && styles.off]}>
              <Text style={[styles.secondaryText, { color: theme.danger }]}>Cancel request</Text>
            </Pressable>
          </View>
        </View>
      )}

      {showForm && (
        <View style={{ gap: 10 }}>
          <View style={styles.between}>
            <Text style={styles.label}>Players needed</Text>
            <View style={styles.row}>
              <Pressable onPress={() => setSpots((n) => Math.max(1, n - 1))} style={styles.step} hitSlop={6}>
                <Ionicons name="remove" size={16} color={theme.textPrimary} />
              </Pressable>
              <Text style={[styles.title, { minWidth: 22, textAlign: 'center' }]}>{spots}</Text>
              <Pressable onPress={() => setSpots((n) => Math.min(MAX_SPOTS, n + 1))} style={styles.step} hitSlop={6}>
                <Ionicons name="add" size={16} color={theme.textPrimary} />
              </Pressable>
            </View>
          </View>

          <View>
            <Text style={styles.label}>Positions (none = any)</Text>
            <View style={styles.chips}>
              {POSITIONS.map((p) => {
                const on = positions.includes(p);
                return (
                  <Pressable
                    key={p}
                    onPress={() => setPositions((prev) => (on ? prev.filter((x) => x !== p) : [...prev, p]))}
                    style={[styles.chip, on && styles.chipOn]}>
                    <Text style={[styles.chipText, on && { color: theme.accentInk }]}>{p}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View>
            <Text style={styles.label}>Price per ringer (£)</Text>
            <TextInput value={price} onChangeText={setPrice} keyboardType="decimal-pad" style={styles.input} placeholder="0 = free" placeholderTextColor={theme.textSecondary} />
            <Text style={[styles.muted, { marginTop: 4 }]}>
              {pricePence > 0
                ? `They pay ${money(pricePence + feeOnTop(pricePence))} (incl. ${money(feeOnTop(pricePence))} card fee); ${money(pricePence)} reaches the team.`
                : 'Free — no payment, they just join.'}
            </Text>
          </View>

          <TextInput
            value={notes}
            onChangeText={setNotes}
            placeholder="Anything they should know (optional)"
            placeholderTextColor={theme.textSecondary}
            multiline
            style={[styles.input, { minHeight: 60, textAlignVertical: 'top' }]}
          />

          <View style={styles.between}>
            <View style={{ flex: 1 }}>
              <Text style={styles.body}>Invite only</Text>
              <Text style={styles.muted}>Off: anyone can find it under Fill In.</Text>
            </View>
            <Switch value={inviteOnly} onValueChange={setInviteOnly} trackColor={{ true: theme.accent }} />
          </View>

          <View style={styles.btnRow}>
            {request && (
              <Pressable onPress={() => setEditing(false)} style={styles.secondary}>
                <Text style={styles.secondaryText}>Back</Text>
              </Pressable>
            )}
            <Pressable onPress={save} disabled={busy} style={[styles.primary, busy && styles.off]}>
              {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>{request ? 'Save' : 'Post request'}</Text>}
            </Pressable>
          </View>
        </View>
      )}

      {request && !filled && !editing && (
        <View style={{ gap: 8 }}>
          <Text style={styles.label}>Invite players</Text>
          {invites.map((i) => (
            <View key={i.id} style={styles.between}>
              <Text style={styles.body}>
                {i.name} <Text style={styles.muted}>· {i.status === 'pending' ? 'invited' : i.status}</Text>
              </Text>
              {i.status === 'pending' && (
                <Pressable onPress={() => withdraw(i.id)} hitSlop={6}>
                  <Text style={[styles.muted, { color: theme.danger }]}>Withdraw</Text>
                </Pressable>
              )}
            </View>
          ))}
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search players by name"
            placeholderTextColor={theme.textSecondary}
            style={styles.input}
          />
          {results.map((p) => {
            const on = picked.some((x) => x.id === p.id);
            return (
              <Pressable
                key={p.id}
                onPress={() => setPicked((prev) => (on ? prev.filter((x) => x.id !== p.id) : [...prev, p]))}
                style={styles.between}>
                <Text style={styles.body}>{p.name}</Text>
                <Ionicons name={on ? 'checkbox' : 'square-outline'} size={18} color={on ? theme.accentInk : theme.textSecondary} />
              </Pressable>
            );
          })}
          {picked.length > 0 && (
            <Pressable onPress={sendInvites} disabled={busy} style={[styles.primary, busy && styles.off]}>
              <Text style={styles.primaryText}>Invite {picked.length} player{picked.length === 1 ? '' : 's'}</Text>
            </Pressable>
          )}
        </View>
      )}

      {error && <Text style={styles.error}>{error}</Text>}
      {note && <Text style={styles.muted}>{note}</Text>}
    </View>
  );
}

const makeStyles = (theme: ReturnType<typeof useTheme>) =>
  StyleSheet.create({
    card: {
      backgroundColor: theme.surface,
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: radius.card,
      padding: 14,
      ...cardShadow,
    },
    row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    title: { color: theme.textPrimary, fontFamily: fonts.bold, fontSize: 15 },
    body: { color: theme.textPrimary, fontFamily: fonts.medium, fontSize: 13 },
    muted: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 12, lineHeight: 17 },
    label: { color: theme.textSecondary, fontFamily: fonts.semibold, fontSize: 12, marginBottom: 4 },
    error: { color: theme.danger, fontFamily: fonts.medium, fontSize: 13 },
    summary: { gap: 6, backgroundColor: theme.panel, borderRadius: radius.btn, padding: 10 },
    input: {
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: radius.btn,
      paddingHorizontal: 12,
      paddingVertical: 9,
      color: theme.textPrimary,
      fontFamily: fonts.regular,
      fontSize: 14,
      backgroundColor: theme.background,
    },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    chip: { borderWidth: 1, borderColor: theme.border, borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 5 },
    chipOn: { backgroundColor: theme.successBg, borderColor: theme.successBorder },
    chipText: { color: theme.textPrimary, fontFamily: fonts.semibold, fontSize: 12 },
    step: { width: 30, height: 30, borderRadius: 15, backgroundColor: theme.surface2, alignItems: 'center', justifyContent: 'center' },
    btnRow: { flexDirection: 'row', gap: 8 },
    primary: { flex: 1, backgroundColor: theme.accent, borderRadius: radius.btn, paddingVertical: 11, alignItems: 'center' },
    primaryText: { color: '#fff', fontFamily: fonts.bold, fontSize: 14 },
    secondary: { flex: 1, borderWidth: 1, borderColor: theme.border, borderRadius: radius.btn, paddingVertical: 10, alignItems: 'center' },
    secondaryText: { color: theme.textPrimary, fontFamily: fonts.semibold, fontSize: 13 },
    off: { opacity: 0.5 },
  });
