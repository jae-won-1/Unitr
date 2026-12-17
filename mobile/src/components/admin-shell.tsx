// The frame of every admin screen on the phone — the port of the web's
// app/admin/layout.tsx: "Uniter Admin", a staff pill, and the tab strip.
//
// On the web the admin area is a section inside the player app. On the phone
// it is the whole app for a staff account (the root layout's Gate keeps an
// admin on /admin and an event's page), so the strip is the navigation and
// Sign out lives here rather than on a Profile the admin can't reach.
//
// Finance stays on the web: it reconciles the credit ledger, which the phone
// has no part in, and is a desk job rather than a pitch-side one.

import type { ReactNode } from 'react';
import { Linking, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';

import { useAuth } from '@/contexts/AuthContext';
import { LEGAL_BASE_URL } from '@/lib/legal';
import { fonts, radius } from '~/theme';
import { useTheme } from '~/use-theme';

export type AdminTab = 'hub' | 'create' | 'posts';

const TABS: { key: AdminTab; label: string; href: '/admin' | '/admin/create' | '/admin/posts' }[] = [
  { key: 'hub', label: 'Hub', href: '/admin' },
  { key: 'create', label: 'Host an event', href: '/admin/create' },
  { key: 'posts', label: 'Posts', href: '/admin/posts' },
];

export function AdminShell({
  tab,
  children,
  refreshing,
  onRefresh,
}: {
  tab: AdminTab;
  children: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const { signOut } = useAuth();

  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        onRefresh ? (
          <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={theme.textSecondary} />
        ) : undefined
      }>
      <View style={styles.head}>
        <Text style={styles.title}>Uniter Admin</Text>
        <View style={styles.staff}>
          <Text style={styles.staffText}>staff</Text>
        </View>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
        {TABS.map((t) => {
          const on = t.key === tab;
          return (
            <Pressable
              key={t.key}
              // replace, not push: the strip is the navigation, so there is no
              // stack of tabs to back through.
              onPress={() => !on && router.replace(t.href)}
              style={[styles.tab, on && styles.tabOn]}>
              <Text style={[styles.tabText, on && styles.tabTextOn]}>{t.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {children}

      {tab === 'hub' && (
        <View style={styles.footer}>
          <Pressable onPress={() => Linking.openURL(`${LEGAL_BASE_URL}/admin/finance`)} style={styles.footRow}>
            <Ionicons name="open-outline" size={14} color={theme.textSecondary} />
            <Text style={styles.footText}>Platform finance is on the web</Text>
          </Pressable>
          <Pressable onPress={() => signOut('/')} hitSlop={8}>
            <Text style={styles.signOut}>Sign out</Text>
          </Pressable>
        </View>
      )}
    </ScrollView>
  );
}

const makeStyles = (theme: ReturnType<typeof useTheme>) =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: theme.background },
    content: { padding: 20, paddingTop: 56, paddingBottom: 48, gap: 14 },
    head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    title: { color: theme.textPrimary, fontFamily: fonts.extrabold, fontSize: 23 },
    staff: {
      backgroundColor: theme.successBg,
      borderColor: theme.successBorder,
      borderWidth: 1,
      borderRadius: radius.pill,
      paddingHorizontal: 9,
      paddingVertical: 2,
    },
    staffText: { color: theme.accentInk, fontFamily: fonts.semibold, fontSize: 11 },
    tabs: { gap: 8 },
    tab: {
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: radius.pill,
      paddingHorizontal: 14,
      paddingVertical: 7,
      backgroundColor: theme.surface,
    },
    tabOn: { backgroundColor: theme.successBg, borderColor: theme.successBorder },
    tabText: { color: theme.textSecondary, fontFamily: fonts.semibold, fontSize: 12 },
    tabTextOn: { color: theme.accentInk },
    footer: { alignItems: 'center', gap: 14, marginTop: 18 },
    footRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    footText: { color: theme.textSecondary, fontFamily: fonts.medium, fontSize: 12 },
    signOut: { color: theme.danger, fontFamily: fonts.semibold, fontSize: 14 },
  });

/** Styles the admin screens share: cards, sections, buttons, fields. */
export const makeAdminStyles = (theme: ReturnType<typeof useTheme>) =>
  StyleSheet.create({
    center: { alignItems: 'center', paddingVertical: 30 },
    card: {
      backgroundColor: theme.surface,
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: radius.card,
      padding: 14,
    },
    empty: {
      backgroundColor: theme.surface,
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: radius.card,
      padding: 18,
      alignItems: 'center',
    },
    section: { color: theme.textPrimary, fontFamily: fonts.bold, fontSize: 15, marginTop: 4 },
    muted: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 12, lineHeight: 17 },
    body: { color: theme.textPrimary, fontFamily: fonts.regular, fontSize: 13, lineHeight: 19 },
    bold: { color: theme.textPrimary, fontFamily: fonts.bold, fontSize: 14 },
    error: { color: theme.danger, fontFamily: fonts.medium, fontSize: 13 },
    label: { color: theme.textSecondary, fontFamily: fonts.semibold, fontSize: 12, marginBottom: 6 },
    input: {
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: radius.btn,
      paddingHorizontal: 12,
      paddingVertical: 10,
      backgroundColor: theme.surface,
      color: theme.textPrimary,
      fontFamily: fonts.regular,
      fontSize: 14,
    },
    primary: { backgroundColor: theme.accent, borderRadius: radius.btn, paddingVertical: 14, alignItems: 'center' },
    primaryText: { color: '#fff', fontFamily: fonts.bold, fontSize: 15 },
    secondary: {
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: radius.btn,
      paddingVertical: 10,
      alignItems: 'center',
      flex: 1,
    },
    secondaryText: { color: theme.textPrimary, fontFamily: fonts.semibold, fontSize: 13 },
    dangerOutline: {
      borderWidth: 1,
      borderColor: '#F5C2C2',
      borderRadius: radius.btn,
      paddingVertical: 10,
      alignItems: 'center',
    },
    dangerOutlineText: { color: theme.danger, fontFamily: fonts.semibold, fontSize: 13 },
    danger: { backgroundColor: theme.danger, borderRadius: radius.btn, paddingVertical: 10, alignItems: 'center', flex: 1 },
    dangerText: { color: '#fff', fontFamily: fonts.bold, fontSize: 13 },
    pill: {
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: radius.pill,
      paddingHorizontal: 8,
      paddingVertical: 2,
      backgroundColor: theme.surface2,
    },
    pillText: { color: theme.textSecondary, fontFamily: fonts.semibold, fontSize: 10 },
    pillLive: { backgroundColor: theme.successBg, borderColor: theme.successBorder },
    pillLiveText: { color: theme.accentInk },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    divider: { borderTopWidth: 1, borderTopColor: theme.border, marginTop: 10, paddingTop: 10 },
    disabled: { opacity: 0.45 },
  });
