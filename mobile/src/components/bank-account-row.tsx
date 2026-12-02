// The team's linked bank account on Team finance, once Stripe can take card
// payments on it — the phone's port of the ready state of AccountPanel in
// app/my-team/finance/page.tsx. One row naming the bank (Monzo Bank ••0796);
// tapping it opens the sort code, last 4, payout schedule and who linked it,
// read from Stripe (/api/finance/account action "details") — Uniter stores
// none of it. Only the holder can change it, in their own Stripe dashboard.

import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as WebBrowser from 'expo-web-browser';

import {
  accountAction,
  bankLabel,
  failed,
  type BankAccountDetails,
  type FinanceAccount,
} from '@/lib/team-finance';
import { Sheet } from '~/components/finance-sheets';
import { fonts, radius, cardShadow } from '~/theme';
import { useTheme } from '~/use-theme';

export function BankAccountRow({ teamId, account }: { teamId: string; account: FinanceAccount }) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const [details, setDetails] = useState<BankAccountDetails | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void accountAction(teamId, 'details').then((res) => {
      if (!live) return;
      if (failed(res)) setError(res.error);
      else setDetails(res.details ?? null);
    });
    return () => {
      live = false;
    };
  }, [teamId]);

  const openDashboard = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await accountAction(teamId, 'dashboard');
      if (failed(res)) setError(res.error);
      else if (res.url) await WebBrowser.openBrowserAsync(res.url);
    } catch {
      setError("Couldn't open Stripe. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  };

  const holder = account.linkedByMe ? 'You' : (account.linkedByName ?? 'A leader');
  const payouts = details ? (details.payouts ? (details.payoutSchedule ?? 'On') : 'Paused by Stripe') : '…';

  return (
    <View style={styles.card}>
      <Text style={styles.title}>Bank account</Text>
      <Pressable
        onPress={() => {
          setError(null);
          setShowDetails(true);
        }}
        accessibilityRole="button"
        accessibilityLabel={`Team bank account ${details ? bankLabel(details) : ''}. View`}
        style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}>
        <Ionicons name="business-outline" size={22} color={theme.accentInk} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.name} numberOfLines={1}>
            {details ? bankLabel(details) : 'Bank account linked'}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
            <Ionicons name="checkmark-circle" size={12} color={theme.accentInk} />
            <Text style={styles.small}>Linked · your squad can pay by card</Text>
          </View>
        </View>
        <Text style={styles.link}>View</Text>
        <Ionicons name="chevron-forward" size={16} color={theme.textSecondary} />
      </Pressable>
      {!!error && !showDetails && <Text style={styles.error}>{error}</Text>}

      {showDetails && (
        <Sheet
          title="Team bank account"
          subtitle="Card payments from your squad are paid out here by Stripe. Uniter never holds the money."
          onClose={() => {
            if (!busy) setShowDetails(false);
          }}
          footer={
            account.linkedByMe ? (
              <View style={{ gap: 8 }}>
                <Pressable onPress={() => void openDashboard()} disabled={busy} style={[styles.primary, busy && { opacity: 0.5 }]}>
                  {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>Open Stripe dashboard</Text>}
                </Pressable>
                <Text style={[styles.small, { textAlign: 'center' }]}>
                  Change the bank account, see payouts or refund a payment there, signed in with your Stripe login.
                </Text>
              </View>
            ) : (
              <Text style={[styles.small, { textAlign: 'center' }]}>
                Only {account.linkedByName ?? 'the leader who linked it'} can change it, in their Stripe dashboard.
              </Text>
            )
          }>
          <View style={[styles.row, { marginTop: 0 }]}>
            <Ionicons name="business-outline" size={22} color={theme.accentInk} />
            <Text style={styles.name}>{details ? bankLabel(details) : 'Loading…'}</Text>
          </View>
          <View style={styles.details}>
            {details?.sortCode && <DetailRow label="Sort code" value={details.sortCode} styles={styles} />}
            {details?.last4 && <DetailRow label="Account number" value={`••••${details.last4}`} styles={styles} />}
            <DetailRow label="Card payments" value={details ? (details.cardPayments ? 'On' : 'Off') : '…'} styles={styles} />
            <DetailRow label="Payouts" value={payouts} styles={styles} />
            <DetailRow label="Linked by" value={holder} styles={styles} last />
          </View>
          {details?.needsAttention && (
            <View style={styles.warn}>
              <Text style={styles.warnText}>
                Stripe needs something more from {account.linkedByMe ? 'you' : (account.linkedByName ?? 'the account holder')} —
                check the Stripe dashboard.
              </Text>
            </View>
          )}
          {!!error && <Text style={[styles.error, { marginTop: 0, textAlign: 'center' }]}>{error}</Text>}
        </Sheet>
      )}
    </View>
  );
}

function DetailRow({
  label,
  value,
  styles,
  last,
}: {
  label: string;
  value: string;
  styles: ReturnType<typeof makeStyles>;
  last?: boolean;
}) {
  return (
    <View style={[styles.detailRow, last && { borderBottomWidth: 0 }]}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={[styles.detailValue, { flexShrink: 1, textAlign: 'right' }]}>{value}</Text>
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
      padding: 16,
      ...cardShadow,
    },
    title: { color: theme.textPrimary, fontFamily: fonts.semibold, fontSize: 14 },
    link: { color: theme.accentInk, fontFamily: fonts.bold, fontSize: 12 },
    small: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 11, lineHeight: 16 },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      marginTop: 8,
      backgroundColor: theme.panel,
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: radius.btn,
      paddingHorizontal: 14,
      paddingVertical: 11,
    },
    name: { color: theme.textPrimary, fontFamily: fonts.semibold, fontSize: 14 },
    details: { borderColor: theme.border, borderWidth: 1, borderRadius: radius.btn },
    detailRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      gap: 12,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderBottomColor: theme.border,
      borderBottomWidth: 1,
    },
    detailLabel: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 12 },
    detailValue: { color: theme.textPrimary, fontFamily: fonts.semibold, fontSize: 12 },
    warn: {
      backgroundColor: '#FFF6E3',
      borderColor: '#F5DCA6',
      borderWidth: 1,
      borderRadius: radius.btn,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    warnText: { color: '#8A5A00', fontFamily: fonts.regular, fontSize: 11, lineHeight: 16 },
    primary: { backgroundColor: theme.accent, borderRadius: radius.btn, paddingVertical: 12, alignItems: 'center' },
    primaryText: { color: '#fff', fontFamily: fonts.bold, fontSize: 14 },
    error: { color: theme.danger, fontFamily: fonts.medium, fontSize: 12, marginTop: 8 },
  });
