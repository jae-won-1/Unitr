// "Before you post: these already exist." The port of
// components/ExistingFitsHint.tsx, shown on Post a Match when games close to
// the team's availability poll are already open — joining one is quicker than
// posting and waiting for an opponent. Only the strong fits (exact / close, the
// tiers the bell notifies about) and only games the team could take. Renders
// nothing when there are none.

import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';

import {
  eventWhenWhere,
  postWhenWhere,
  useOpenMatchPosts,
  useOpenTournaments,
  useTeamAvailability,
} from '@/lib/game-feed';
import { bestFit, compareFits, fitDetail, NOTIFY_TIERS, type AvailabilityFit } from '@/lib/availability-match';
import { fmtKickoff } from '@/lib/match-dates';
import { useViewerGender } from '@/lib/viewer-gender';
import { fonts, radius } from '~/theme';
import { useTheme } from '~/use-theme';

export function ExistingFitsHint({ teamId, userId }: { teamId: string; userId: string }) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const { availability } = useTeamAvailability(teamId);
  const { posts } = useOpenMatchPosts(teamId);
  const { tournaments } = useOpenTournaments(teamId);
  const { viewer } = useViewerGender(userId);
  const category = viewer.teamCategory;

  if (!availability) return null;

  type Row = { key: string; name: string; when: string; fit: AvailabilityFit };
  const rows: Row[] = [];
  for (const p of posts) {
    if (category && p.genderCategory !== category) continue;
    const fit = bestFit(availability, postWhenWhere(p));
    if (fit && NOTIFY_TIERS.includes(fit.tier)) rows.push({ key: `p${p.id}`, name: p.team, when: p.date, fit });
  }
  for (const t of tournaments) {
    if (category && t.genderCategory !== category) continue;
    if (t.joinedTeamIds.includes(teamId) || t.joinedCount >= t.maxTeams) continue;
    const fit = bestFit(availability, eventWhenWhere(t));
    if (fit && NOTIFY_TIERS.includes(fit.tier)) {
      rows.push({ key: `t${t.id}`, name: t.title, when: fmtKickoff(t.matchDate, t.startTime), fit });
    }
  }
  if (rows.length === 0) return null;
  rows.sort((a, b) => compareFits(a.fit, b.fit));

  return (
    <View style={styles.box}>
      <Text style={styles.title}>
        {rows.length} game{rows.length === 1 ? '' : 's'} already fit{rows.length === 1 ? 's' : ''} your availability
      </Text>
      <Text style={styles.body}>Joining one is quicker than posting your own and waiting for an opponent.</Text>
      {rows.slice(0, 3).map((r) => (
        <View key={r.key} style={styles.row}>
          <Text style={styles.rowName} numberOfLines={1}>{r.name}</Text>
          <Text style={styles.rowWhen} numberOfLines={1}>{r.when}</Text>
          <Text style={styles.rowFit} numberOfLines={2}>{fitDetail(r.fit)}</Text>
        </View>
      ))}
      <Pressable style={({ pressed }) => [styles.button, pressed && { opacity: 0.85 }]} onPress={() => router.replace('/')}>
        <Text style={styles.buttonText}>{rows.length > 3 ? `See all ${rows.length} on Home` : 'See them on Home'}</Text>
      </Pressable>
    </View>
  );
}

const makeStyles = (theme: ReturnType<typeof useTheme>) =>
  StyleSheet.create({
    box: {
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: theme.accent,
      borderRadius: radius.card,
      padding: 14,
      gap: 8,
    },
    title: { color: theme.textPrimary, fontFamily: fonts.bold, fontSize: 15 },
    body: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 13, lineHeight: 19 },
    row: {
      backgroundColor: theme.surface2,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: radius.btn,
      paddingHorizontal: 12,
      paddingVertical: 9,
    },
    rowName: { color: theme.textPrimary, fontFamily: fonts.bold, fontSize: 14 },
    rowWhen: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 12, marginTop: 1 },
    rowFit: { color: theme.accentInk, fontFamily: fonts.semibold, fontSize: 12, marginTop: 2 },
    button: { backgroundColor: theme.accent, borderRadius: radius.btn, paddingVertical: 11, alignItems: 'center' },
    buttonText: { color: '#fff', fontFamily: fonts.bold, fontSize: 14 },
  });
