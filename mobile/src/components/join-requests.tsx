// Join requests — pending team_members rows waiting for a leader's answer.
//
// Shown in two places, like the web: at the top of My Team → Members, and on
// the Notifications screen, where each one is answered in place the way a
// follow request is. Listing and answering are lib/join-requests.ts, shared
// with the web. Approving writes the same approved team_members row the web
// button writes, so the database triggers that hang off it — the joining-fee
// snapshot and the welcome DM — fire unchanged.

import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';

import { answerJoinRequest, loadJoinRequests, type JoinRequest } from '@/lib/join-requests';
import { fonts, radius, cardShadow } from '~/theme';
import { useTheme } from '~/use-theme';
import { initialsOf } from '~/components/chat';

export function JoinRequests({
  teamId,
  onChanged,
  onCount,
  onOpenAll,
  reloadKey = 0,
}: {
  teamId: string;
  /** Someone was approved or declined. */
  onChanged?: () => void;
  /** How many are waiting, whenever that is (re)counted. */
  onCount?: (n: number) => void;
  /** Makes the heading a link to where they are managed (Notifications). */
  onOpenAll?: () => void;
  /** Bump to re-read — a screen coming back into focus. */
  reloadKey?: number;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const [requests, setRequests] = useState<JoinRequest[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const rows = await loadJoinRequests(teamId);
    setRequests(rows);
    onCount?.(rows.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onCount is the caller's setter; re-reading on its identity would loop
  }, [teamId]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  const answer = async (id: string, status: 'approved' | 'rejected') => {
    setBusyId(id);
    setError(null);
    const res = await answerJoinRequest(id, status);
    // Gone either way — answered here, or already answered somewhere else.
    const next = requests.filter((r) => r.id !== id);
    setRequests(next);
    onCount?.(next.length);
    setBusyId(null);
    if (res.error) setError(res.error);
    onChanged?.();
  };

  if (requests.length === 0 && !error) return null;

  return (
    <View>
      <Pressable onPress={onOpenAll} disabled={!onOpenAll} style={styles.titleRow}>
        <Text style={styles.title}>Join requests</Text>
        {requests.length > 0 && (
          <View style={styles.count}>
            <Text style={styles.countText}>{requests.length}</Text>
          </View>
        )}
        {onOpenAll && (
          <>
            <View style={{ flex: 1 }} />
            <Text style={styles.openAll}>My Team</Text>
            <Ionicons name="chevron-forward" size={14} color={theme.accentInk} />
          </>
        )}
      </Pressable>
      {!!error && <Text style={styles.error}>{error}</Text>}
      <View style={{ gap: 8 }}>
        {requests.map((r) => {
          const busy = busyId === r.id;
          return (
            <View key={r.id} style={styles.card}>
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>{initialsOf(r.name) || '?'}</Text>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.name} numberOfLines={1}>{r.name}</Text>
                <Text style={styles.sub}>{r.position ?? 'Wants to join'}</Text>
              </View>
              {busy ? (
                <ActivityIndicator color={theme.accent} />
              ) : (
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Pressable onPress={() => answer(r.id, 'rejected')} disabled={busyId !== null} style={styles.decline}>
                    <Text style={styles.declineText}>Decline</Text>
                  </Pressable>
                  <Pressable onPress={() => answer(r.id, 'approved')} disabled={busyId !== null} style={styles.approve}>
                    <Text style={styles.approveText}>Approve</Text>
                  </Pressable>
                </View>
              )}
            </View>
          );
        })}
      </View>
    </View>
  );
}

const makeStyles = (theme: ReturnType<typeof useTheme>) =>
  StyleSheet.create({
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
    title: {
      color: theme.textSecondary,
      fontFamily: fonts.semibold,
      fontSize: 12,
      textTransform: 'uppercase',
      letterSpacing: 0.7,
    },
    count: { backgroundColor: theme.danger, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 1 },
    countText: { color: '#fff', fontFamily: fonts.bold, fontSize: 11 },
    openAll: { color: theme.accentInk, fontFamily: fonts.semibold, fontSize: 12 },
    error: { color: theme.danger, fontFamily: fonts.medium, fontSize: 12, marginBottom: 8 },
    card: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 11,
      backgroundColor: theme.surface,
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: radius.card,
      paddingHorizontal: 14,
      paddingVertical: 12,
      ...cardShadow,
    },
    avatar: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: theme.successBg,
      borderWidth: 1,
      borderColor: theme.successBorder,
      alignItems: 'center',
      justifyContent: 'center',
    },
    avatarText: { color: theme.accentInk, fontFamily: fonts.bold, fontSize: 12 },
    name: { color: theme.textPrimary, fontFamily: fonts.semibold, fontSize: 14 },
    sub: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 12 },
    decline: { borderWidth: 1, borderColor: theme.border, borderRadius: 10, paddingHorizontal: 11, paddingVertical: 7 },
    declineText: { color: theme.textSecondary, fontFamily: fonts.semibold, fontSize: 12 },
    approve: { backgroundColor: theme.accent, borderRadius: 10, paddingHorizontal: 11, paddingVertical: 7 },
    approveText: { color: '#fff', fontFamily: fonts.bold, fontSize: 12 },
  });
