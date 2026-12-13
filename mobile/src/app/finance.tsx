// Team Finance — the phone's port of app/my-team/finance/page.tsx
// (docs/PAYMENT_PIVOT.md). What replaces the team-credit row once the app is
// on linked finance (lib/finance-mode.native.ts).
//
// A leader gets two sub-tabs: the Dashboard (tracked balance, the team's bank
// account, every payment request as a post) and Settle match fees. The + in
// the header creates a request or sets the joining fee. A member gets the
// dashboard alone, showing only what was sent to them, with a Pay button on
// anything they still owe.
//
// Everything is read through /api/finance/dashboard, which decides who may see
// what; this screen holds no Supabase query of its own. Three things are the
// phone's own:
//
//   • Paying uses Stripe's PaymentSheet instead of the Payment Element, after
//     a confirmation that spells out the share, the service fee and the total
//     — the breakdown the web shows above its card form.
//   • Linking the bank account opens Stripe's hosted page in the in-app
//     browser (the web's embedded form is a browser component). Stripe returns
//     to /api/finance/app-return, which hands back to this screen.
//   • Settle match fees is the web's sub-tab on the shared loaders.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import * as ExpoLinking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { useStripe } from '@stripe/stripe-react-native';

import { useAuth } from '@/contexts/AuthContext';
import { useLeadership } from '@/lib/team-leadership';
import { LINKED_FINANCE } from '@/lib/finance-mode';
import {
  fmtDate,
  loadMatchFixtures,
  loadSettleRoster,
  loadTournamentEntries,
  sortSettleFixtures,
  type HistoryFixture,
  type RosterPlayer,
} from '@/lib/settle-payments';
import {
  accountAction,
  afterCardPayment,
  applyFilter,
  confirmRequestPayment,
  createRequest,
  DEFAULT_FILTER,
  failed,
  FINANCE_POLL_MS,
  isComplete,
  isDefaultFilter,
  KIND_LABEL,
  loadDashboard,
  loadDashboardAfterPayment,
  owes,
  pounds,
  startRequestPayment,
  trackedBalanceNote,
  type FinanceAccount,
  type FinanceDashboard,
  type FinanceFilter,
  type FinanceRequest,
} from '@/lib/team-finance';
import {
  CreateRequestSheet,
  FilterSheet,
  PickRow,
  RequestDetailSheet,
  SetBalanceSheet,
} from '~/components/finance-sheets';
import { onStripeAccount, paymentIntentIdFrom } from '~/payments';
import { TeamCardPanel } from '~/components/team-card-panel';
import { BankAccountRow } from '~/components/bank-account-row';
import { fonts, radius, cardShadow } from '~/theme';
import { useTheme } from '~/use-theme';
import { goBack } from '~/go-back';

type Theme = ReturnType<typeof useTheme>;

const CARD_BLOCKED =
  "Card payments open once your captain has linked the team's bank account. Until then, pay them directly and they'll tick you off.";

const FILTER_LABEL: Record<FinanceFilter['show'], string> = { active: 'Active', completed: 'Completed', all: 'All' };

// London's date, so "overdue" doesn't depend on the phone's timezone. Built by
// hand rather than with a locale: Hermes' Intl support varies by build.
function todayKey(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/London',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    const key = `${get('year')}-${get('month')}-${get('day')}`;
    if (/^\d{4}-\d{2}-\d{2}$/.test(key)) return key;
  } catch {
    // fall through to the device's own date
  }
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export default function TeamFinance() {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const { teamId, captainId, loading: teamLoading } = useLeadership(userId);
  const { initPaymentSheet, presentPaymentSheet } = useStripe();

  const [dashboard, setDashboard] = useState<FinanceDashboard | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState<'dashboard' | 'settle'>('dashboard');
  const [filter, setFilter] = useState<FinanceFilter>(DEFAULT_FILTER);
  const [showFilter, setShowFilter] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [showSetBalance, setShowSetBalance] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [payingId, setPayingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Loads can overlap — back from Stripe, the first load and the one after the
  // account refresh are in flight together — so only the latest may land.
  const loadSeq = useRef(0);
  // Set while a payment just made is waiting for the server to record it:
  // the regular poll stays out of the way, or it could land an answer from
  // before the payment and flip the row back to owed.
  const awaitingPayment = useRef(false);
  const reload = useCallback(async () => {
    if (!teamId || !LINKED_FINANCE) return;
    const seq = ++loadSeq.current;
    const res = await loadDashboard(teamId);
    if (seq !== loadSeq.current) return;
    setRefreshing(false);
    if (failed(res)) {
      setLoadError(res.error);
      return;
    }
    setLoadError(null);
    setDashboard(res);
  }, [teamId]);

  // Requests arrive while the screen sits open — a leader sets the joining
  // fee, a teammate pays — so coming back to it asks again.
  // While it is on screen it keeps asking, so a teammate paying shows up
  // without pulling to refresh (Supabase realtime isn't enabled on this
  // project), and coming back to the app asks at once.
  useFocusEffect(
    useCallback(() => {
      void reload();
      const timer = setInterval(() => {
        if (AppState.currentState === 'active' && !awaitingPayment.current) void reload();
      }, FINANCE_POLL_MS);
      const sub = AppState.addEventListener('change', (state) => {
        if (state === 'active' && !awaitingPayment.current) void reload();
      });
      return () => {
        clearInterval(timer);
        sub.remove();
      };
    }, [reload]),
  );

  // The viewer just paid a request. Show it at once — the money has moved —
  // then keep asking until the server has recorded it, so a reload that beats
  // the webhook can't put "Pay" back on the screen.
  const showPaid = useCallback(
    async (requestId: string, sharePence: number) => {
      if (!teamId || !userId) return;
      setDashboard((d) => (d ? afterCardPayment(d, requestId, userId, sharePence) : d));
      awaitingPayment.current = true;
      const seq = ++loadSeq.current;
      try {
        const res = await loadDashboardAfterPayment(teamId, requestId, userId);
        if (seq !== loadSeq.current || failed(res)) return;
        // Not recorded yet after ~20s: keep the paid view and let the poll
        // bring the server's answer when it has one.
        if (res.settled) setDashboard(res.dashboard);
      } finally {
        awaitingPayment.current = false;
      }
    },
    [teamId, userId],
  );

  const shown = useMemo(() => (dashboard ? applyFilter(dashboard.requests, filter) : []), [dashboard, filter]);

  // ── Paying one request ──────────────────────────────────────────────
  // The server decides everything about the charge: the share is what this
  // member's row still owes, the fee is added on top, and the money goes to
  // the team's linked account (/api/finance/pay-intent).
  const pay = async (request: FinanceRequest) => {
    if (payingId) return;
    setPayingId(request.id);
    setNotice(null);
    try {
      const start = await startRequestPayment(request.id);
      if (failed(start)) {
        Alert.alert('Could not start payment', start.error);
        return;
      }
      const goAhead = await new Promise<boolean>((resolve) => {
        Alert.alert(
          `Pay ${pounds(start.totalPence)}?`,
          start.feePence > 0
            ? `${request.title}: ${pounds(start.sharePence)}, plus a ${pounds(start.feePence)} service fee. Your team receives ${pounds(start.sharePence)}, paid into its own bank account.`
            : `${request.title}. Your team receives ${pounds(start.sharePence)}, paid into its own bank account.`,
          [
            { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
            { text: 'Continue', onPress: () => resolve(true) },
          ],
          { cancelable: true, onDismiss: () => resolve(false) },
        );
      });
      if (!goAhead) return;

      // A direct charge on the team's own account: the SDK is pointed at it
      // for the sheet, and back at Uniter afterwards (src/payments.ts).
      const outcome = await onStripeAccount(start.stripeAccountId, async () => {
        const init = await initPaymentSheet({
          // The team is the seller now, not Uniter.
          merchantDisplayName: 'Your team',
          paymentIntentClientSecret: start.clientSecret,
        });
        if (init.error) return { error: init.error, stage: 'init' as const };
        const present = await presentPaymentSheet();
        return present.error ? { error: present.error, stage: 'present' as const } : null;
      });
      if (outcome?.stage === 'init') {
        Alert.alert('Could not start payment', outcome.error.message);
        return;
      }
      if (outcome) {
        if (outcome.error.code !== 'Canceled') Alert.alert('Payment failed', outcome.error.message);
        return;
      }

      // Charged. From here nothing may read as a failure — the money has
      // moved. Tick the row now rather than waiting on the webhook. No "save
      // this card": a saved card lives on Uniter's account, not the team's.
      const intentId = paymentIntentIdFrom(start.clientSecret);
      await confirmRequestPayment(intentId, start.stripeAccountId);
      setOpenId(null);
      setNotice(`Paid — ${pounds(start.sharePence)} has gone to your team.`);
      void showPaid(request.id, start.sharePence);
    } catch {
      Alert.alert('Something went wrong', "Couldn't reach the payment service. Please try again.");
    } finally {
      setPayingId(null);
    }
  };

  const header = (
    <View style={styles.headerRow}>
      <Pressable onPress={() => goBack()} hitSlop={10} accessibilityLabel="Back">
        <Ionicons name="chevron-back" size={24} color={theme.textPrimary} />
      </Pressable>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.heading}>Team finance</Text>
        <Text style={styles.subheading}>
          {dashboard?.isLeader ? 'Ask for money, see who has paid' : 'What you owe your team'}
        </Text>
      </View>
      {dashboard?.isLeader && !dashboard.setupNeeded && (
        <Pressable onPress={() => setShowCreate(true)} accessibilityLabel="New payment request or joining fee" style={styles.plus}>
          <Ionicons name="add" size={24} color="#fff" />
        </Pressable>
      )}
    </View>
  );

  const shell = (body: React.ReactNode) => (
    <ScrollView
      style={styles.page}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void reload();
          }}
          tintColor={theme.textSecondary}
        />
      }>
      {header}
      {body}
    </ScrollView>
  );
  const spinner = <ActivityIndicator color={theme.accent} style={{ marginTop: 40 }} />;
  const message = (text: string) => <Text style={styles.message}>{text}</Text>;

  if (!LINKED_FINANCE) return shell(message("Team finance isn't switched on yet."));
  if (!userId) return shell(message("Sign in to see your team's finance."));
  if (teamLoading) return shell(spinner);
  if (!teamId) return shell(message('Join or create a team to use team finance.'));
  if (loadError) return shell(message(loadError));
  if (!dashboard) return shell(spinner);
  if (dashboard.setupNeeded) return shell(message(dashboard.setupNeeded));

  const { isLeader, account } = dashboard;
  const open = openId ? (dashboard.requests.find((r) => r.id === openId) ?? null) : null;
  const joiningFee = dashboard.requests.find((r) => r.kind === 'joining_fee') ?? null;
  const myOwed = dashboard.requests.reduce((sum, r) => sum + owes(r.mine), 0);
  const myOpen = dashboard.requests.filter((r) => owes(r.mine) > 0).length;
  const balance = dashboard.balancePence ?? 0;


  return shell(
    <>
      {isLeader && (
        <View style={styles.segment}>
          {(
            [
              ['dashboard', 'Dashboard'],
              ['settle', 'Settle match fees'],
            ] as const
          ).map(([id, label]) => (
            <Pressable key={id} onPress={() => setTab(id)} style={[styles.segmentBtn, tab === id && { backgroundColor: theme.accent }]}>
              <Text style={[styles.segmentText, tab === id && { color: '#fff', fontFamily: fonts.bold }]}>{label}</Text>
            </Pressable>
          ))}
        </View>
      )}

      {notice && (
        <View style={styles.notice}>
          <Text style={styles.noticeText}>{notice}</Text>
          <Pressable onPress={() => setNotice(null)} hitSlop={10} accessibilityLabel="Dismiss">
            <Ionicons name="close" size={16} color={theme.textSecondary} />
          </Pressable>
        </View>
      )}

      {isLeader && tab === 'settle' && captainId ? (
        <SettleMatchFees
          teamId={teamId}
          captainId={captainId}
          userId={userId}
          requests={dashboard.requests}
          entrySpend={dashboard.entrySpend}
          matchSpend={dashboard.matchSpend}
          onIssued={async () => {
            await reload();
            setTab('dashboard');
          }}
        />
      ) : (
        <View style={{ gap: 14 }}>
          {isLeader ? (
            <>
              <View style={styles.card}>
                <View style={styles.between}>
                  <Text style={styles.cardLabel}>Team balance</Text>
                  <Pressable onPress={() => setShowSetBalance(true)} hitSlop={8}>
                    <Text style={styles.linkText}>Set balance</Text>
                  </Pressable>
                </View>
                <Text style={[styles.big, balance < 0 && { color: theme.danger }]}>
                  {balance < 0 ? '−' : ''}
                  {pounds(Math.abs(balance))}
                </Text>
                <Text style={styles.small}>{trackedBalanceNote}</Text>
              </View>
              <AccountPanel teamId={teamId} account={account} onChanged={reload} onNotice={setNotice} />
              <TeamCardPanel
                teamId={teamId}
                card={dashboard.teamCard ?? null}
                unavailable={dashboard.teamCardUnavailable}
                onChanged={reload}
              />
            </>
          ) : (
            <View style={[styles.oweCard, myOwed > 0 ? styles.oweCardDue : styles.oweCardClear]}>
              {myOwed > 0 ? (
                <>
                  <Text style={[styles.cardLabel, { color: theme.danger }]}>You owe</Text>
                  <Text style={styles.big}>{pounds(myOwed)}</Text>
                  <Text style={styles.small}>
                    Across {myOpen} request{myOpen === 1 ? '' : 's'}.{!account.ready ? ` ${CARD_BLOCKED}` : ''}
                  </Text>
                </>
              ) : (
                <Text style={styles.allPaid}>You&apos;re all paid up ✓</Text>
              )}
            </View>
          )}

          <View style={[styles.between, { marginTop: 4 }]}>
            <Text style={styles.sectionTitle}>Payment requests</Text>
            <Pressable onPress={() => setShowFilter(true)} style={[styles.filterBtn, !isDefaultFilter(filter) && styles.filterBtnOn]}>
              <Ionicons name="funnel-outline" size={12} color={isDefaultFilter(filter) ? theme.textPrimary : theme.accentInk} />
              <Text style={[styles.filterText, !isDefaultFilter(filter) && { color: theme.accentInk }]}>{FILTER_LABEL[filter.show]}</Text>
            </Pressable>
          </View>

          {shown.length === 0 ? (
            <Text style={styles.message}>
              {dashboard.requests.length === 0
                ? isLeader
                  ? 'No payment requests yet. Tap + to ask your squad for money or set a joining fee.'
                  : 'Nothing has been asked of you yet.'
                : 'Nothing matches that filter.'}
            </Text>
          ) : (
            <View style={{ gap: 10 }}>
              {shown.map((r) => (
                <RequestPost
                  key={r.id}
                  request={r}
                  isLeader={isLeader}
                  canPayByCard={account.ready}
                  paying={payingId === r.id}
                  payDisabled={payingId !== null}
                  onOpen={() => setOpenId(r.id)}
                  onPay={() => void pay(r)}
                  styles={styles}
                  theme={theme}
                />
              ))}
            </View>
          )}

          {isLeader && dashboard.entries.length > 0 && (
            <View style={{ marginTop: 6 }}>
              <Text style={[styles.sectionTitle, { marginBottom: 8 }]}>Balance changes</Text>
              <View style={{ gap: 6 }}>
                {dashboard.entries.map((e) => (
                  <View key={e.id} style={styles.entry}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.entryTitle} numberOfLines={1}>
                        {e.note ?? (e.kind === 'spend' ? 'Paid by team card' : e.kind === 'expense' ? 'Expense' : 'Correction')}
                      </Text>
                      <Text style={styles.small}>{shortDate(e.createdAt)}</Text>
                    </View>
                    <Text style={[styles.entryAmount, { color: e.amountPence < 0 ? theme.danger : theme.accentInk }]}>
                      {e.amountPence < 0 ? '−' : '+'}
                      {pounds(Math.abs(e.amountPence))}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          )}
        </View>
      )}

      {showFilter && (
        <FilterSheet
          filter={filter}
          onClose={() => setShowFilter(false)}
          onDone={(f) => {
            setFilter(f);
            setShowFilter(false);
          }}
        />
      )}

      {open && (
        <RequestDetailSheet
          request={open}
          isLeader={isLeader}
          userId={userId}
          canPayByCard={account.ready}
          cardBlockedReason={CARD_BLOCKED}
          paying={payingId === open.id}
          onClose={() => setOpenId(null)}
          onChanged={reload}
          onPay={(r) => void pay(r)}
        />
      )}

      {showCreate && (
        <CreateRequestSheet
          teamId={teamId}
          squad={dashboard.squad}
          userId={userId}
          joiningFee={joiningFee}
          onClose={() => setShowCreate(false)}
          onCreated={reload}
        />
      )}

      {showSetBalance && (
        <SetBalanceSheet teamId={teamId} currentPence={balance} onClose={() => setShowSetBalance(false)} onSaved={reload} />
      )}
    </>,
  );
}

// ── One request, as a post ────────────────────────────────────────────
function RequestPost({
  request,
  isLeader,
  canPayByCard,
  paying,
  payDisabled,
  onOpen,
  onPay,
  styles,
  theme,
}: {
  request: FinanceRequest;
  isLeader: boolean;
  canPayByCard: boolean;
  paying: boolean;
  payDisabled: boolean;
  onOpen: () => void;
  onPay: () => void;
  styles: Styles;
  theme: Theme;
}) {
  const mineOwes = owes(request.mine);
  const overdue = Boolean(request.dueDate) && request.dueDate! < todayKey() && !isComplete(request);
  const paidShare = request.memberCount > 0 ? request.paidCount / request.memberCount : 0;
  const general = request.kind === 'general';

  return (
    <Pressable onPress={onOpen} style={styles.card}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={[styles.kind, !general && styles.kindAccent]}>
            <Text style={[styles.kindText, !general && { color: theme.accentInk }]}>{KIND_LABEL[request.kind]}</Text>
          </View>
          <Text style={styles.postTitle} numberOfLines={1}>{request.title}</Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={styles.postAmount}>{pounds(request.mine?.amountPence ?? request.amountPence)}</Text>
          {isLeader && <Text style={styles.small}>each</Text>}
        </View>
      </View>

      {!!request.description && (
        <Text style={[styles.small, { marginTop: 6, fontSize: 12 }]} numberOfLines={2}>{request.description}</Text>
      )}

      <Text style={[styles.small, { marginTop: 8 }]}>
        {!!request.dueDate && (
          <Text style={overdue ? { color: theme.danger, fontFamily: fonts.semibold } : undefined}>
            {overdue ? 'Overdue · was due ' : 'Due '}
            {fmtDate(request.dueDate)} ·{' '}
          </Text>
        )}
        Sent {shortDate(request.createdAt)}
        {request.imageUrl ? ' · screenshot attached' : ''}
      </Text>

      {isLeader && (
        <View style={{ marginTop: 10 }}>
          <View style={styles.bar}>
            <View style={[styles.barFill, { width: `${Math.round(paidShare * 100)}%` }]} />
          </View>
          <Text style={[styles.small, { marginTop: 6 }]}>
            {request.paidCount}/{request.memberCount} paid ·{' '}
            {request.outstandingPence > 0 ? (
              <Text style={{ color: theme.danger, fontFamily: fonts.semibold }}>{pounds(request.outstandingPence)} to come</Text>
            ) : (
              <Text style={{ color: theme.accentInk, fontFamily: fonts.semibold }}>complete</Text>
            )}
          </Text>
        </View>
      )}

      {request.mine &&
        (mineOwes > 0 ? (
          <>
            <Pressable
              onPress={onPay}
              disabled={!canPayByCard || payDisabled}
              style={[styles.primary, { marginTop: 12 }, (!canPayByCard || payDisabled) && { opacity: 0.4 }]}>
              {paying ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.primaryText}>{isLeader ? `Pay your ${pounds(mineOwes)}` : `Pay ${pounds(mineOwes)}`}</Text>
              )}
            </Pressable>
            {/* Greyed, never hidden — so say why. */}
            {!canPayByCard && (
              <Text style={[styles.small, { marginTop: 6 }]}>
                {isLeader ? "Card payments open once the team's bank account is linked." : CARD_BLOCKED}
              </Text>
            )}
          </>
        ) : (
          !isLeader && <Text style={[styles.allPaid, { fontSize: 12, marginTop: 10 }]}>You&apos;ve paid ✓</Text>
        ))}
    </Pressable>
  );
}

// ── The team's bank account ───────────────────────────────────────────
function AccountPanel({
  teamId,
  account,
  onChanged,
  onNotice,
}: {
  teamId: string;
  account: FinanceAccount;
  onChanged: () => void | Promise<void>;
  onNotice: (text: string) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Ask Stripe where the account stands, and say what it said.
  const refresh = async (announce: boolean) => {
    const res = await accountAction(teamId, 'refresh');
    if (failed(res)) setError(res.error);
    else if (announce) {
      onNotice(
        res.account?.ready
          ? 'Bank account linked — your squad can now pay by card.'
          : res.account?.submitted
            ? 'Stripe is checking the details — card payments switch on once it has finished.'
            : 'Stripe still needs a few details before the account can take payments. Tap Finish setting up to carry on.',
      );
    }
    await onChanged();
  };

  const go = async (action: 'link' | 'refresh' | 'dashboard') => {
    setBusy(true);
    setError(null);
    try {
      if (action === 'refresh') {
        await refresh(false);
        return;
      }
      // Stripe's own pages, in the in-app browser. Linking returns to this
      // screen's link (via /api/finance/app-return), which closes the browser.
      const back = ExpoLinking.createURL('finance');
      const res = await accountAction(teamId, action, action === 'link' ? back : undefined);
      if (failed(res)) {
        setError(res.error);
        return;
      }
      if (!res.url) return;
      if (action === 'dashboard') {
        await WebBrowser.openBrowserAsync(res.url);
        return;
      }
      await WebBrowser.openAuthSessionAsync(res.url, back);
      // Finished, abandoned or closed by hand — Stripe is the one who knows.
      await refresh(true);
    } catch {
      setError("Couldn't open Stripe. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  };

  // Linked and able to take payments: one row naming the bank, details on tap.
  if (account.ready) return <BankAccountRow teamId={teamId} account={account} />;

  // Answered everything Stripe asked; Stripe hasn't switched card payments on yet.
  const checking = account.linked && account.submitted;

  return (
    <View style={styles.card}>
      <Text style={styles.postTitle}>
        {checking
          ? 'Stripe is checking the bank account'
          : account.linked
            ? 'Finish linking the bank account'
            : "Link the team's bank account"}
      </Text>
      <Text style={[styles.small, { marginTop: 4, fontSize: 12, lineHeight: 17 }]}>
        {checking
          ? 'The details are in. Card payments switch on once Stripe has checked them — usually within minutes, sometimes a day or two. Until then players pay you directly and you tick them off.'
          : account.linked && !account.linkedByMe
            ? `${account.linkedByName ?? 'Another leader'} started linking the team's bank account and needs to finish it with Stripe. Until then players pay you directly and you tick them off.`
            : "Players can then pay requests by card, Apple Pay or Google Pay, and the money goes straight to this account — Uniter never holds it. Use a club account, or one you keep just for the team. Stripe will ask who you are and for the bank details. Until it's linked, players pay you directly and you tick them off."}
      </Text>
      {checking ? (
        <>
          <Pressable onPress={() => void go('refresh')} disabled={busy} style={[styles.primary, { marginTop: 12 }, busy && { opacity: 0.5 }]}>
            {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>Check again</Text>}
          </Pressable>
          {account.linkedByMe && (
            <Pressable onPress={() => void go('link')} disabled={busy} style={{ alignItems: 'center', paddingTop: 10 }}>
              <Text style={[styles.small, { fontFamily: fonts.semibold, fontSize: 12 }]}>Stripe asking for more? Open setup again</Text>
            </Pressable>
          )}
        </>
      ) : (
        <>
          {(!account.linked || account.linkedByMe) && (
            <Pressable onPress={() => void go('link')} disabled={busy} style={[styles.primary, { marginTop: 12 }, busy && { opacity: 0.5 }]}>
              {busy ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.primaryText}>{account.linked ? 'Finish setting up' : 'Link bank account'}</Text>
              )}
            </Pressable>
          )}
          {account.linked && (
            <Pressable onPress={() => void go('refresh')} disabled={busy} style={{ alignItems: 'center', paddingTop: 10 }}>
              <Text style={[styles.small, { fontFamily: fonts.semibold, fontSize: 12 }]}>Check again</Text>
            </Pressable>
          )}
        </>
      )}
      {!!error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

// ── Settle match fees ─────────────────────────────────────────────────
// Lists the fixtures the team has paid for and not yet asked the squad to
// cover, and works as Settle Payments always has: pick who played, share the
// cost equally, send. What it sends is a payment request (kind "match_fee"),
// so it lands on the dashboard beside every other request. Once a fixture has
// a request it leaves this list.
function SettleMatchFees({
  teamId,
  captainId,
  userId,
  requests,
  entrySpend,
  matchSpend,
  onIssued,
}: {
  teamId: string;
  /** The team's real captain — fixtures are filed under their id. */
  captainId: string;
  userId: string;
  /** The dashboard's requests, to know which fixtures already have one. */
  requests: FinanceRequest[];
  /** What the team paid by card to enter each event (dashboard.entrySpend). */
  entrySpend?: Record<string, number>;
  /** …and for each friendly, keyed by matches.id (dashboard.matchSpend). */
  matchSpend?: Record<string, number>;
  onIssued: () => void | Promise<void>;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const [fixtures, setFixtures] = useState<HistoryFixture[] | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      const [{ fixtures: matches }, events] = await Promise.all([
        loadMatchFixtures(captainId, teamId),
        loadTournamentEntries(teamId),
      ]);
      if (live) setFixtures(sortSettleFixtures([...matches, ...events]));
    })();
    return () => {
      live = false;
    };
  }, [captainId, teamId]);

  if (fixtures === null) return <ActivityIndicator color={theme.accent} style={{ marginTop: 40 }} />;

  const requestedMatches = new Set(requests.map((r) => r.matchId).filter(Boolean));
  const requestedEvents = new Set(requests.map((r) => r.openMatchId).filter(Boolean));
  // An entry or a friendly paid by the team card is shared at what the card
  // was charged; the loader only knows the listing's price.
  const priced = fixtures.map((f) => {
    const paid =
      f.kind === 'tournament' && f.openMatchId
        ? entrySpend?.[f.openMatchId]
        : f.kind === 'match' && f.matchRowId
          ? matchSpend?.[f.matchRowId]
          : undefined;
    return paid && paid > 0 ? { ...f, teamPoolPence: paid } : f;
  });
  const unsettled = priced.filter(
    (f) =>
      f.teamPoolPence > 0 &&
      (f.kind === 'match'
        ? Boolean(f.matchRowId) && !requestedMatches.has(f.matchRowId)
        : Boolean(f.openMatchId) && !requestedEvents.has(f.openMatchId)),
  );

  if (unsettled.length === 0) {
    return (
      <View style={{ alignItems: 'center', gap: 8, paddingVertical: 50 }}>
        <View style={styles.doneCircle}>
          <Ionicons name="checkmark" size={28} color={theme.accentInk} />
        </View>
        <Text style={styles.postTitle}>Nothing to settle</Text>
        <Text style={[styles.message, { paddingVertical: 0, maxWidth: 270 }]}>
          Every game your team has paid for has a payment request. Track who has paid on the dashboard.
        </Text>
      </View>
    );
  }

  return (
    <View style={{ gap: 10 }}>
      <Text style={[styles.small, { fontSize: 12 }]}>Games the team has paid for and not yet asked the squad to cover.</Text>
      {unsettled.map((f) => (
        <FixtureCard key={f.key} fixture={f} teamId={teamId} userId={userId} onIssued={onIssued} styles={styles} theme={theme} />
      ))}
    </View>
  );
}

function FixtureCard({
  fixture,
  teamId,
  userId,
  onIssued,
  styles,
  theme,
}: {
  fixture: HistoryFixture;
  teamId: string;
  userId: string;
  onIssued: () => void | Promise<void>;
  styles: Styles;
  theme: Theme;
}) {
  const [open, setOpen] = useState(false);
  const [roster, setRoster] = useState<RosterPlayer[] | null>(null);
  const [played, setPlayed] = useState<Set<string>>(new Set());
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isTournament = fixture.kind === 'tournament';
  const targetId = isTournament ? fixture.openMatchId! : fixture.matchRowId!;

  // The squad is only fetched for a fixture the leader actually opens.
  useEffect(() => {
    if (!open || roster) return;
    let live = true;
    void loadSettleRoster({ kind: fixture.kind, id: targetId }, teamId, fixture.date).then((r) => {
      if (!live) return;
      setRoster(r.roster);
      setPlayed(r.participantIds);
      setChecked(new Set(r.participantIds));
    });
    return () => {
      live = false;
    };
  }, [open, roster, fixture.kind, fixture.date, targetId, teamId]);

  const toggle = (id: string) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const send = async () => {
    if (checked.size === 0) return;
    setSending(true);
    setError(null);
    const res = await createRequest({
      teamId,
      kind: 'match_fee',
      title: isTournament ? `Entry fee — ${fixture.label}` : `Match fee — vs ${fixture.label}`,
      description: `${fmtDate(fixture.date)}${fixture.pitch && fixture.pitch !== 'TBC' ? ` · ${fixture.pitch}` : ''}`,
      totalPence: fixture.teamPoolPence,
      playerIds: Array.from(checked),
      matchId: isTournament ? null : targetId,
      openMatchId: isTournament ? targetId : null,
    });
    if (failed(res)) {
      setError(res.error);
      setSending(false);
      return;
    }
    await onIssued();
  };

  const row = (p: RosterPlayer) => (
    <PickRow key={p.player_id} label={p.player_id === userId ? 'You' : p.name} on={checked.has(p.player_id)} onPress={() => toggle(p.player_id)} />
  );
  const didPlay = (roster ?? []).filter((p) => played.has(p.player_id));
  const others = (roster ?? []).filter((p) => !played.has(p.player_id));

  return (
    <View style={styles.card}>
      <Pressable onPress={() => setOpen((o) => !o)} accessibilityState={{ expanded: open }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={[styles.postTitle, { marginTop: 0, flexShrink: 1 }]} numberOfLines={1}>
                {isTournament ? fixture.label : `vs ${fixture.label}`}
              </Text>
              {isTournament && (
                <View style={styles.kind}>
                  <Text style={styles.kindText}>Event</Text>
                </View>
              )}
            </View>
            <Text style={[styles.small, { marginTop: 4, fontSize: 12 }]}>
              {fmtDate(fixture.date)}
              {fixture.time ? ` · ${fixture.time}` : ''}
              {fixture.isUpcoming ? ' · upcoming' : ''}
            </Text>
            <Text style={[styles.small, { fontSize: 12 }]} numberOfLines={1}>{fixture.pitch}</Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={styles.postAmount}>{pounds(fixture.teamPoolPence)}</Text>
            <Text style={styles.small}>to share</Text>
          </View>
        </View>
      </Pressable>

      {open &&
        (roster === null ? (
          <ActivityIndicator color={theme.accent} style={{ marginVertical: 14 }} />
        ) : (
          <View style={styles.fixtureBody}>
            <Text style={[styles.small, { marginBottom: 10 }]}>
              {checked.size > 0 ? (
                <>
                  Shared between {checked.size}:{' '}
                  <Text style={{ color: theme.textPrimary, fontFamily: fonts.semibold }}>
                    {pounds(Math.ceil(fixture.teamPoolPence / checked.size))} each
                  </Text>
                </>
              ) : (
                'Tick who shares the cost.'
              )}
            </Text>
            <Text style={[styles.groupLabel, { color: theme.accentInk }]}>
              Played <Text style={[styles.small, { textTransform: 'none' }]}>said they were available</Text>
            </Text>
            <View style={{ gap: 6, marginBottom: 12 }}>
              {didPlay.length > 0 ? (
                didPlay.map(row)
              ) : (
                <Text style={styles.small}>Nobody answered for this date — add players below.</Text>
              )}
            </View>
            {others.length > 0 && (
              <>
                <Text style={styles.groupLabel}>Add from squad</Text>
                <View style={{ gap: 6, marginBottom: 12 }}>{others.map(row)}</View>
              </>
            )}
            {!!error && <Text style={[styles.error, { marginBottom: 8 }]}>{error}</Text>}
            <Pressable onPress={send} disabled={checked.size === 0 || sending} style={[styles.primary, (checked.size === 0 || sending) && { opacity: 0.4 }]}>
              <Text style={styles.primaryText}>{sending ? 'Sending…' : `Send payment request (${checked.size})`}</Text>
            </Pressable>
          </View>
        ))}
    </View>
  );
}

type Styles = ReturnType<typeof makeStyles>;

const makeStyles = (theme: Theme) =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: theme.background },
    content: { padding: 20, paddingTop: 56, paddingBottom: 40 },
    headerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 18 },
    heading: { color: theme.textPrimary, fontFamily: fonts.extrabold, fontSize: 22 },
    subheading: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 12 },
    plus: {
      width: 42,
      height: 42,
      borderRadius: 21,
      backgroundColor: theme.accent,
      alignItems: 'center',
      justifyContent: 'center',
      ...cardShadow,
    },
    message: {
      color: theme.textSecondary,
      fontFamily: fonts.regular,
      fontSize: 14,
      lineHeight: 20,
      textAlign: 'center',
      paddingVertical: 36,
    },
    segment: {
      flexDirection: 'row',
      gap: 3,
      padding: 3,
      borderRadius: radius.btn,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.surface,
      marginBottom: 14,
    },
    segmentBtn: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 9 },
    segmentText: { color: theme.textSecondary, fontFamily: fonts.semibold, fontSize: 12 },
    notice: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
      backgroundColor: theme.panel,
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: radius.card,
      paddingHorizontal: 14,
      paddingVertical: 12,
      marginBottom: 14,
    },
    noticeText: { flex: 1, color: theme.textPrimary, fontFamily: fonts.regular, fontSize: 12, lineHeight: 17 },
    card: {
      backgroundColor: theme.surface,
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: radius.card,
      padding: 16,
      ...cardShadow,
    },
    between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    cardLabel: {
      color: theme.textSecondary,
      fontFamily: fonts.bold,
      fontSize: 11,
      textTransform: 'uppercase',
      letterSpacing: 0.6,
    },
    big: { color: theme.textPrimary, fontFamily: fonts.extrabold, fontSize: 30, marginTop: 2 },
    small: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 11, lineHeight: 16 },
    linkText: { color: theme.accentInk, fontFamily: fonts.bold, fontSize: 12 },
    error: { color: theme.danger, fontFamily: fonts.medium, fontSize: 12, marginTop: 8 },
    oweCard: { borderRadius: radius.card, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 14 },
    oweCardDue: { backgroundColor: '#FDECEC', borderColor: '#F5C2C2' },
    oweCardClear: { backgroundColor: theme.successBg, borderColor: theme.successBorder },
    allPaid: { color: theme.accentInk, fontFamily: fonts.bold, fontSize: 14 },
    sectionTitle: { color: theme.textPrimary, fontFamily: fonts.bold, fontSize: 17, textTransform: 'uppercase' },
    filterBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.surface,
      borderRadius: radius.pill,
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    filterBtnOn: { borderColor: theme.accent, backgroundColor: theme.successBg },
    filterText: { color: theme.textPrimary, fontFamily: fonts.bold, fontSize: 12 },
    kind: {
      alignSelf: 'flex-start',
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.surface,
      borderRadius: 5,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    kindAccent: { backgroundColor: theme.successBg, borderColor: theme.successBorder },
    kindText: {
      color: theme.textSecondary,
      fontFamily: fonts.bold,
      fontSize: 9,
      textTransform: 'uppercase',
      letterSpacing: 0.6,
    },
    postTitle: { color: theme.textPrimary, fontFamily: fonts.semibold, fontSize: 14, marginTop: 6 },
    postAmount: { color: theme.textPrimary, fontFamily: fonts.bold, fontSize: 14 },
    bar: { height: 6, borderRadius: 3, backgroundColor: theme.surface2, overflow: 'hidden' },
    barFill: { height: 6, borderRadius: 3, backgroundColor: theme.accent },
    primary: { backgroundColor: theme.accent, borderRadius: radius.btn, paddingVertical: 12, alignItems: 'center' },
    primaryText: { color: '#fff', fontFamily: fonts.bold, fontSize: 14 },
    entry: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: theme.surface,
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: radius.btn,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    entryTitle: { color: theme.textPrimary, fontFamily: fonts.medium, fontSize: 12 },
    entryAmount: { fontFamily: fonts.bold, fontSize: 12 },
    linked: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: theme.successBg,
      borderColor: theme.successBorder,
      borderWidth: 1,
      borderRadius: radius.card,
      paddingHorizontal: 16,
      paddingVertical: 12,
    },
    linkedText: { flex: 1, color: theme.textPrimary, fontFamily: fonts.regular, fontSize: 12, lineHeight: 17 },
    doneCircle: {
      width: 64,
      height: 64,
      borderRadius: 32,
      backgroundColor: theme.successBg,
      borderWidth: 1,
      borderColor: theme.successBorder,
      alignItems: 'center',
      justifyContent: 'center',
    },
    fixtureBody: { marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: theme.border },
    groupLabel: {
      color: theme.textSecondary,
      fontFamily: fonts.bold,
      fontSize: 10,
      textTransform: 'uppercase',
      letterSpacing: 0.6,
      marginBottom: 6,
    },
  });
