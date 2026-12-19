// The discovery feed — what the viewer's team could join, plus Fill In: guest
// spots anyone signed in can take, team or no team.
//
// The data is entirely shared: useOpenMatchPosts, useOpenTournaments,
// useSuggestions and useRingerPosts are the web app's own hooks, extracted
// into lib/game-feed.ts and lib/ringer-feed.ts and imported here unchanged.
// That matters because they carry behaviour that would be easy to lose in a
// second implementation — the 42703 retry when supabase_admin_hosting.sql has
// not been run, hiding the viewer's own hosted events while keeping venue-
// and admin-hosted ones visible to teamless viewers, the pending-invitation
// discount lookup, and Fill In excluding the viewer's own team's requests.
//
// What this file owns is the presentation and the action each role gets:
//
//   captain / co-captain → Enter is live: it opens enter-tournament-sheet.tsx
//     (the same /api/tournaments/join the web calls, with any shortfall paid
//     as a named amount towards the buy-in). Challenge is live too: it opens
//     challenge-sheet.tsx (the same /api/challenges/accept the web calls, with
//     any shortfall paid as a named amount towards the team's half).
//   player → "Suggest to team", which is fully wired: it writes to
//     match_suggestions, which is exactly what the web app does, and commits
//     nothing on the team's behalf.
//   new_user → discovery only, nothing to act with.
//   anyone, on a Fill In card → "Join for £x" is wired end to end: the same
//     /api/ringer/create-intent + /api/ringer/join pair the web app calls,
//     confirmed here with Stripe's PaymentSheet instead of the Payment
//     Element. PaymentSheet (not a raw CardField + confirmPayment) because it
//     drives 3D Secure natively without this app re-solving the two mobile
//     3DS bugs lib/confirm-payment.ts exists for on the web — see
//     joinRingerSpot below for the corresponding PaymentIntent-id recovery.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useStripe } from '@stripe/stripe-react-native';
import { router } from 'expo-router';

import {
  useOpenMatchPosts,
  useOpenTournaments,
  useSuggestions,
  useTeamAvailability,
  postWhenWhere,
  eventWhenWhere,
  type MatchPost,
  type Tournament,
} from '@/lib/game-feed';
import { bestFit, compareFits, fitBadge, fitDetail, type AvailabilityFit } from '@/lib/availability-match';
import { useRingerPosts, fmtRingerDate, type RingerPost } from '@/lib/ringer-feed';
import { authedPost } from '@/lib/authed-fetch';
import { fmtKickoff, toDateKey } from '@/lib/match-dates';
import { fonts, radius, cardShadow } from '~/theme';
import { useTheme } from '~/use-theme';
import { onStripeAccount, paymentIntentIdFrom } from '~/payments';
import { EnterTournamentSheet } from '~/components/enter-tournament-sheet';
import { ChallengeSheet } from '~/components/challenge-sheet';
import { DateDial, countByDate } from '~/components/date-dial';
import { supabase } from '@/lib/supabase';
import {
  categoryForGender,
  matchesGenderFilter,
  wrongCategoryReason,
  type GenderCategory,
  type GenderFilter,
} from '@/lib/gender';
import { defaultGenderFilter, useViewerGender } from '@/lib/viewer-gender';
import { GenderBadge, GenderFilterChips } from '~/components/gender-controls';
import { isOn } from '@/lib/launch-scope';
import { DirectionsButton } from '~/components/directions-button';
import { FeedViewSwitch, GameMap } from '~/components/game-map';

type Tab = 'all' | 'matches' | 'tournaments' | 'ringer';

// Mirrors GAME_TYPES in components/GameFeed.tsx: a type this build switches
// off (lib/launch-scope.ts) isn't offered at all.
const TYPE_ON: Record<Tab, boolean> = {
  all: true,
  matches: isOn('friendlies'),
  tournaments: true,
  // Friendly fill-ins (flat fee to Uniter) or event ringers (the captain's
  // price, paid to the team) — the phone's v1 has the second only.
  ringer: isOn('ringers') || isOn('eventRingers'),
};

const GAME_TYPES = ([
  { key: 'all', label: 'All games' },
  { key: 'matches', label: 'Matches' },
  { key: 'tournaments', label: 'Tournaments' },
  { key: 'ringer', label: 'Fill In' },
] as { key: Tab; label: string }[]).filter((t) => TYPE_ON[t.key]);

/** Only one kind of game left — the type dropdown has nothing to do. */
const SINGLE_GAME_TYPE = GAME_TYPES.length <= 2;

const money = (pence: number) => `£${(pence / 100).toFixed(2).replace(/\.00$/, '')}`;

export function GameFeed({
  teamId,
  userId,
  canAct,
}: {
  teamId: string | null;
  userId: string;
  /** Captain or co-captain: the roles that may commit the team. */
  canAct: boolean;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);

  const [tab, setTab] = useState<Tab>('all');
  // List or map of the same games (~/components/game-map), as on the web.
  const [view, setView] = useState<'list' | 'map'>('list');
  const onMap = view === 'map';
  const [menuOpen, setMenuOpen] = useState(false);
  // Shared across every category so narrowing the type keeps the day you're
  // looking at, as on the web.
  const [dateKey, setDateKey] = useState<string | null>(null);

  const { posts: allPosts, loading: postsLoading, removePost } = useOpenMatchPosts(teamId);
  const [challenging, setChallenging] = useState<MatchPost | null>(null);
  const { tournaments: allTournaments, loading: tourLoading, markJoined } = useOpenTournaments(teamId);
  const [entering, setEntering] = useState<Tournament | null>(null);
  // The join route records the team's name on the entry, as the web passes it.
  const [teamName, setTeamName] = useState<string | null>(null);
  useEffect(() => {
    if (!canAct || !teamId) return;
    void supabase
      .from('teams')
      .select('name')
      .eq('id', teamId)
      .maybeSingle()
      .then(({ data }) => setTeamName((data as { name?: string } | null)?.name ?? null));
  }, [canAct, teamId]);
  const { suggested, unavailable, suggest } = useSuggestions(teamId, userId);
  // The team's live availability poll — games near its dates are lifted into
  // their own block at the top, as on the web (lib/availability-match.ts).
  const { availability } = useTeamAvailability(teamId);
  const {
    posts: allRingers,
    loading: ringerLoading,
    unavailable: ringerUnavailable,
    reload: reloadRingers,
  } = useRingerPosts(userId, { matches: isOn('ringers'), events: isOn('eventRingers') });

  // Men's / Women's / All, as on the web (lib/viewer-gender.ts): opens on the
  // team's category, else the viewer's own gender, else All. A game the team
  // can't take stays browsable under All with its action greyed — the
  // database refuses a team entering outside its own category.
  const { viewer: viewerGender, loading: genderLoading } = useViewerGender(userId);
  const [genderPick, setGenderPick] = useState<GenderFilter | null>(null);
  const genderFilter = genderPick ?? defaultGenderFilter(viewerGender);
  const posts = useMemo(() => allPosts.filter((p) => matchesGenderFilter(p.genderCategory, genderFilter)), [allPosts, genderFilter]);
  const tournaments = useMemo(
    () => allTournaments.filter((t) => matchesGenderFilter(t.genderCategory, genderFilter)),
    [allTournaments, genderFilter],
  );
  const ringers = useMemo(() => allRingers.filter((r) => matchesGenderFilter(r.genderCategory, genderFilter)), [allRingers, genderFilter]);
  const teamCategory = viewerGender.teamCategory;
  const ownCategory = categoryForGender(viewerGender.gender);
  const teamBlocked = (c: GenderCategory) => (teamCategory && teamCategory !== c ? wrongCategoryReason(c) : null);
  const ringerBlocked = (c: GenderCategory) => (ownCategory && ownCategory !== c ? wrongCategoryReason(c, 'players') : null);
  const hiddenByGender =
    allPosts.length + allTournaments.length + allRingers.length > posts.length + tournaments.length + ringers.length;
  const { initPaymentSheet, presentPaymentSheet } = useStripe();
  const [joiningId, setJoiningId] = useState<string | null>(null);

  // Mirrors RingerFeed.tsx's startJoin/confirmJoin on the web, with
  // PaymentSheet standing in for Stripe Elements. There is no signed-out case
  // to gate here — Gate in app/_layout.tsx never lets a signed-out session
  // reach a tab screen at all.
  const joinRingerSpot = useCallback(
    async (post: RingerPost) => {
      setJoiningId(post.id);
      try {
        const startRes = await authedPost('/api/ringer/create-intent', { requestId: post.id });
        const startData = await startRes.json();
        // A free spot (price £0): the route has already put them in.
        if (startData.joined) {
          await reloadRingers();
          Alert.alert("You're in", `You're playing for ${post.teamName}${post.eventTitle ? ` at ${post.eventTitle}` : ''}.`);
          return;
        }
        if (!startData.clientSecret) {
          Alert.alert('Could not start payment', startData.error ?? 'Try again in a moment.');
          return;
        }
        const clientSecret: string = startData.clientSecret;
        // An event ringer pays the team's own Stripe account (a direct
        // charge), so the sheet is shown on that account.
        const stripeAccountId: string | undefined = startData.stripeAccountId;

        const show = async () => {
          const init = await initPaymentSheet({
            merchantDisplayName: stripeAccountId ? post.teamName : 'Uniter',
            paymentIntentClientSecret: clientSecret,
          });
          if (init.error) return { error: init.error, init: true };
          const shown = await presentPaymentSheet();
          return { error: shown.error, init: false };
        };
        const present = stripeAccountId ? await onStripeAccount(stripeAccountId, show) : await show();
        if (present.error && present.init) {
          Alert.alert('Could not start payment', present.error.message);
          return;
        }
        if (present.error) {
          // The sheet's own Cancel button surfaces as an error here too —
          // silently backing out of a payment isn't a failure worth an alert.
          if (present.error.code !== 'Canceled') {
            Alert.alert('Payment failed', present.error.message);
          }
          return;
        }

        // The charge succeeded on Stripe's side at this point. Recording the
        // signup can still fail (network, a spot taken in the meantime), and
        // that failure is reported plainly rather than inviting a re-pay —
        // same reasoning as the web app's confirmJoin.
        const joinRes = await authedPost('/api/ringer/join', {
          requestId: post.id,
          paymentIntentId: paymentIntentIdFrom(clientSecret),
        });
        const joinData = await joinRes.json();
        if (!joinData.ok) {
          Alert.alert(
            "You've been charged",
            joinData.error ?? "Contact the team before paying again — we couldn't confirm your spot.",
          );
          return;
        }

        await reloadRingers();
        Alert.alert(
          "You're in",
          post.eventTitle ? `You're playing for ${post.teamName} at ${post.eventTitle}.` : `You're in the matchday squad for ${post.teamName}.`,
        );
      } catch {
        Alert.alert('Something went wrong', "Couldn't reach the payment service. Please try again.");
      } finally {
        setJoiningId(null);
      }
    },
    [initPaymentSheet, presentPaymentSheet, reloadRingers],
  );

  const loading = postsLoading || tourLoading || ringerLoading;
  const showMatches = TYPE_ON.matches && (tab === 'all' || tab === 'matches');
  const showTournaments = tab === 'all' || tab === 'tournaments';
  const showRingers = TYPE_ON.ringer && (tab === 'all' || tab === 'ringer');
  const current = GAME_TYPES.find((t) => t.key === tab) ?? GAME_TYPES[0];

  const onDay = <T,>(items: T[], getDate: (item: T) => string) =>
    dateKey ? items.filter((i) => toDateKey(getDate(i)) === dateKey) : items;
  const visiblePosts = onDay(posts, (p) => p.match_date);
  const visibleTournaments = onDay(tournaments, (t) => t.matchDate);
  const visibleRingers = onDay(ringers, (r) => r.date);

  // ── Fits your availability ── (mirrors components/GameFeed.tsx)
  // Only games the team could take — right category, not entered, not full.
  // They leave their usual place in the list rather than showing twice.
  type FitItem = { kind: 'post'; post: MatchPost; fit: AvailabilityFit } | { kind: 'event'; t: Tournament; fit: AvailabilityFit };
  const fits: FitItem[] = [];
  if (showMatches) {
    for (const post of visiblePosts) {
      if (teamBlocked(post.genderCategory)) continue;
      const fit = bestFit(availability, postWhenWhere(post));
      if (fit) fits.push({ kind: 'post', post, fit });
    }
  }
  if (showTournaments) {
    for (const t of visibleTournaments) {
      const entered = !!teamId && t.joinedTeamIds.includes(teamId);
      if (entered || teamBlocked(t.genderCategory) || t.joinedCount >= t.maxTeams) continue;
      const fit = bestFit(availability, eventWhenWhere(t));
      if (fit) fits.push({ kind: 'event', t, fit });
    }
  }
  fits.sort((a, b) => compareFits(a.fit, b.fit));
  const fitIds = new Set(fits.map((f) => (f.kind === 'post' ? f.post.id : f.t.id)));
  const restPosts = visiblePosts.filter((p) => !fitIds.has(p.id));
  const restTournaments = visibleTournaments.filter((t) => !fitIds.has(t.id));

  const renderPost = (p: MatchPost, fit: AvailabilityFit | null) => (
    <MatchCard
      key={p.id}
      post={p}
      fit={fit}
      theme={theme}
      styles={styles}
      teamId={teamId}
      canAct={canAct}
      suggested={suggested.has(p.id)}
      suggestUnavailable={unavailable}
      onSuggest={() => suggest(p.id, 'match')}
      onChallenge={() => setChallenging(p)}
      blockedReason={teamBlocked(p.genderCategory)}
    />
  );
  const renderEvent = (t: Tournament, fit: AvailabilityFit | null) => (
    <TournamentCard
      key={t.id}
      t={t}
      fit={fit}
      theme={theme}
      styles={styles}
      teamId={teamId}
      canAct={canAct}
      suggested={suggested.has(t.id)}
      suggestUnavailable={unavailable}
      onSuggest={() => suggest(t.id, 'tournament')}
      onEnter={() => setEntering(t)}
      blockedReason={teamBlocked(t.genderCategory)}
    />
  );

  // One dial for the whole feed. In All it counts every source; narrowed, it
  // counts only what's on screen, so a day never shows a dot for hidden games.
  const dialCounts = useMemo(() => {
    const merged = new Map<string, number>();
    const add = (m: Map<string, number>) => m.forEach((n, k) => merged.set(k, (merged.get(k) ?? 0) + n));
    if (showMatches) add(countByDate(posts, (p) => p.match_date));
    if (showTournaments) add(countByDate(tournaments, (t) => t.matchDate));
    if (showRingers) add(countByDate(ringers, (r) => r.date));
    return merged;
  }, [showMatches, showTournaments, showRingers, posts, tournaments, ringers]);

  // The ringer-only tab gets its own "not set up" message instead of this one
  // when the migration is missing, so this excludes that case rather than
  // showing both.
  const empty = useMemo(
    () =>
      !loading &&
      !(tab === 'ringer' && ringerUnavailable) &&
      (!showMatches || visiblePosts.length === 0) &&
      (!showTournaments || visibleTournaments.length === 0) &&
      (!showRingers || visibleRingers.length === 0),
    [loading, tab, ringerUnavailable, showMatches, showTournaments, showRingers, visiblePosts.length, visibleTournaments.length, visibleRingers.length],
  );

  return (
    <View style={styles.wrap}>
      <View style={styles.feedTop}>
        {/* Game-type dropdown, the same control the web feed uses. */}
        {!SINGLE_GAME_TYPE && (
          <Pressable onPress={() => setMenuOpen(true)} style={styles.typeTrigger}>
            <Text style={styles.typeTriggerText}>{current.label}</Text>
            <Ionicons name="chevron-down" size={14} color={theme.textPrimary} />
          </Pressable>
        )}
        <View style={{ flex: 1 }} />
        <FeedViewSwitch value={view} onChange={setView} />
      </View>

      <Modal visible={menuOpen} transparent animationType="fade" onRequestClose={() => setMenuOpen(false)}>
        <Pressable style={styles.scrim} onPress={() => setMenuOpen(false)}>
          <View style={styles.menu}>
            {GAME_TYPES.map((t, i) => (
              <Pressable
                key={t.key}
                onPress={() => {
                  setTab(t.key);
                  setMenuOpen(false);
                }}
                style={[styles.menuItem, i > 0 && { borderTopWidth: 1, borderTopColor: theme.border }]}>
                <Text style={[styles.menuItemText, t.key === tab && styles.menuItemTextOn]}>
                  {t.label}
                </Text>
                {t.key === tab && <Ionicons name="checkmark" size={16} color={theme.accentInk} />}
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>

      {!genderLoading && <GenderFilterChips value={genderFilter} onChange={setGenderPick} />}

      <DateDial value={dateKey} onChange={setDateKey} counts={dialCounts} />

      {loading && (
        <View style={styles.card}>
          <ActivityIndicator color={theme.accent} />
        </View>
      )}

      {empty && (
        <View style={styles.card}>
          <Text style={styles.emptyTitle}>
            {dateKey
              ? 'Nothing on this day'
              : hiddenByGender
                ? `No ${genderFilter === 'female' ? "women's" : "men's"} games open right now`
                : 'Nothing open right now'}
          </Text>
          <Text style={styles.muted}>
            {dateKey || hiddenByGender
              ? 'Try another date, or pick All to see everything.'
              : SINGLE_GAME_TYPE
                ? "Uniter's tournaments and leagues show up here as soon as they're announced."
                : 'Games other teams post will show up here. Check back, or post one of your own.'}
          </Text>
        </View>
      )}

      {/* Games near the squad's poll dates, best first and of any type —
          "does a game that suits us already exist?" before posting one. */}
      {/* Map view: the same filtered matches and events, pinned where they're
          played. Fill In stays a list below it. */}
      {onMap && (showMatches || showTournaments) && (
        <GameMap
          posts={showMatches ? visiblePosts : []}
          tournaments={showTournaments ? visibleTournaments : []}
          renderPost={(p) => renderPost(p, fits.find((f) => f.kind === 'post' && f.post.id === p.id)?.fit ?? null)}
          renderEvent={(t) => renderEvent(t, fits.find((f) => f.kind === 'event' && f.t.id === t.id)?.fit ?? null)}
          loading={loading}
        />
      )}

      {!onMap && !loading && fits.length > 0 && (
        <View>
          <Text style={styles.sectionLabel}>FITS YOUR AVAILABILITY</Text>
          <Text style={styles.sectionHint}>
            {canAct
              ? 'Close to the dates your squad can play. Join one instead of posting your own.'
              : 'Close to the dates your squad can play. Suggest one to your captain.'}
          </Text>
        </View>
      )}
      {!onMap && !loading && fits.map((f) => (f.kind === 'post' ? renderPost(f.post, f.fit) : renderEvent(f.t, f.fit)))}

      {!onMap && showMatches && restPosts.map((p) => renderPost(p, null))}

      {challenging && teamId && (
        <ChallengeSheet
          post={challenging}
          teamId={teamId}
          userId={userId}
          onClose={() => setChallenging(null)}
          onMatched={() => removePost(challenging.id)}
        />
      )}

      {!onMap && showTournaments && restTournaments.map((t) => renderEvent(t, null))}

      {entering && teamId && (
        <EnterTournamentSheet
          tournament={entering}
          teamId={teamId}
          teamName={teamName}
          userId={userId}
          onClose={() => setEntering(null)}
          onEntered={() => markJoined(entering.id, teamId)}
        />
      )}

      {showRingers && tab === 'ringer' && ringerUnavailable && (
        <View style={styles.card}>
          <Text style={styles.muted}>Fill In isn&apos;t set up on this database yet.</Text>
        </View>
      )}

      {showRingers &&
        visibleRingers.map((r) => (
          <RingerCard
            key={r.id}
            post={r}
            theme={theme}
            styles={styles}
            joining={joiningId === r.id}
            onJoin={() => joinRingerSpot(r)}
            blockedReason={ringerBlocked(r.genderCategory)}
          />
        ))}
    </View>
  );
}

// The action block, shared by both card types so the two never disagree about
// what a given role is offered.
function Actions({
  teamId,
  canAct,
  suggested,
  suggestUnavailable,
  onSuggest,
  commitLabel,
  onCommit,
  blockedReason,
  styles,
}: {
  teamId: string | null;
  canAct: boolean;
  suggested: boolean;
  suggestUnavailable: boolean;
  onSuggest: () => void;
  /** "Challenge" for a match, "Enter" for a tournament. */
  commitLabel: string;
  /** Present when the commit flow is ported; absent keeps it greyed. */
  onCommit?: () => void;
  /** "Women's teams only" — the other category; greyed for every role. */
  blockedReason: string | null;
  styles: ReturnType<typeof makeStyles>;
}) {
  if (!teamId) return null;

  if (blockedReason) {
    return (
      <View style={[styles.commitBtn, styles.commitBtnOff]}>
        <Text style={styles.commitBtnOffText}>{blockedReason}</Text>
      </View>
    );
  }

  if (canAct && onCommit) {
    return (
      <Pressable onPress={onCommit} style={({ pressed }) => [styles.commitBtn, styles.commitBtnOn, pressed && { opacity: 0.85 }]}>
        <Text style={styles.commitBtnOnText}>{commitLabel}</Text>
      </Pressable>
    );
  }

  if (canAct) {
    // Greyed, not hidden — Challenge places a hold on the team's money and
    // picks a pitch, and that flow isn't ported yet.
    return (
      <View style={styles.actionRow}>
        <View style={[styles.commitBtn, styles.commitBtnOff]}>
          <Text style={styles.commitBtnOffText}>{commitLabel}</Text>
        </View>
        <Text style={styles.actionNote}>On the web app for now</Text>
      </View>
    );
  }

  if (suggestUnavailable) {
    return <Text style={styles.actionNote}>Suggestions unavailable on this database.</Text>;
  }

  return (
    <Pressable
      onPress={suggested ? undefined : onSuggest}
      disabled={suggested}
      style={({ pressed }) => [
        styles.suggestBtn,
        suggested && styles.suggestBtnDone,
        pressed && !suggested && { opacity: 0.8 },
      ]}>
      <Ionicons
        name={suggested ? 'checkmark' : 'arrow-up-circle-outline'}
        size={15}
        color={suggested ? '#0E7A3C' : '#fff'}
      />
      <Text style={[styles.suggestBtnText, suggested && styles.suggestBtnDoneText]}>
        {suggested ? 'Suggested' : 'Suggest to team'}
      </Text>
    </Pressable>
  );
}

// How a game fits the team's poll: the badge, and which slot and how far off.
function FitLine({ fit, styles }: { fit: AvailabilityFit; styles: ReturnType<typeof makeStyles> }) {
  return (
    <Text style={styles.fitDetail} numberOfLines={2}>
      {fitDetail(fit)}
    </Text>
  );
}

function FitBadge({ fit, styles }: { fit: AvailabilityFit; styles: ReturnType<typeof makeStyles> }) {
  const near = fit.tier === 'near';
  return (
    <View style={[styles.fitBadge, near && styles.fitBadgeNear]}>
      <Text style={[styles.fitBadgeText, near && styles.fitBadgeNearText]}>{fitBadge(fit)}</Text>
    </View>
  );
}

function MatchCard({
  post,
  fit,
  theme,
  styles,
  teamId,
  canAct,
  suggested,
  suggestUnavailable,
  onSuggest,
  onChallenge,
  blockedReason,
}: {
  post: MatchPost;
  fit: AvailabilityFit | null;
  theme: ReturnType<typeof useTheme>;
  styles: ReturnType<typeof makeStyles>;
  teamId: string | null;
  canAct: boolean;
  suggested: boolean;
  suggestUnavailable: boolean;
  onSuggest: () => void;
  onChallenge: () => void;
  blockedReason: string | null;
}) {
  // Posts carry several pitch options; the cheapest is what the card quotes,
  // since the challenging captain picks which one at challenge time.
  const cheapest = post.pitchOptions.length
    ? Math.min(...post.pitchOptions.map((p) => p.price))
    : null;

  return (
    <View style={styles.card}>
      <View style={styles.cardHead}>
        <View style={[styles.kindBadge, { backgroundColor: '#E7F8EC', borderColor: '#B7E8C6' }]}>
          <Text style={[styles.kindBadgeText, { color: '#0E7A3C' }]}>Match</Text>
        </View>
        <GenderBadge category={post.genderCategory} />
        {post.pitchSecured && (
          <View style={styles.securedBadge}>
            <Ionicons name="lock-closed" size={10} color={theme.accent2} />
            <Text style={styles.securedText}>Pitch secured</Text>
          </View>
        )}
      </View>

      {fit && <FitBadge fit={fit} styles={styles} />}
      <Text style={styles.cardTitle}>{post.team}</Text>
      {!!post.location && <Text style={styles.cardSub}>{post.location}</Text>}
      {fit && <FitLine fit={fit} styles={styles} />}

      <View style={styles.metaRow}>
        <Ionicons name="time-outline" size={14} color={theme.textSecondary} />
        <Text style={styles.metaText}>{fmtKickoff(post.match_date, post.match_time)}</Text>
      </View>
      {post.pitchOptions.length > 0 && (
        <View style={styles.metaRow}>
          <Ionicons name="location-outline" size={14} color={theme.textSecondary} />
          <Text style={styles.metaText} numberOfLines={1}>
            {post.pitchOptions.length === 1
              ? post.pitchOptions[0].name
              : `${post.pitchOptions.length} pitch options`}
          </Text>
          <View style={styles.metaPush} />
          {/* To the first option — the poster's preferred pitch (lib/game-locations.ts). */}
          <DirectionsButton address={post.pitchOptions[0].address} name={post.pitchOptions[0].name} />
        </View>
      )}

      {!!post.description && (
        <Text style={styles.description} numberOfLines={3}>
          {post.description}
        </Text>
      )}

      <View style={styles.cardFoot}>
        {cheapest != null && <Text style={styles.price}>{money(cheapest)}</Text>}
        <Actions
          teamId={teamId}
          canAct={canAct}
          suggested={suggested}
          suggestUnavailable={suggestUnavailable}
          onSuggest={onSuggest}
          commitLabel="Challenge"
          onCommit={onChallenge}
          blockedReason={blockedReason}
          styles={styles}
        />
      </View>
    </View>
  );
}

function TournamentCard({
  t,
  fit,
  theme,
  styles,
  teamId,
  canAct,
  suggested,
  suggestUnavailable,
  onSuggest,
  onEnter,
  blockedReason,
}: {
  t: Tournament;
  fit: AvailabilityFit | null;
  theme: ReturnType<typeof useTheme>;
  styles: ReturnType<typeof makeStyles>;
  teamId: string | null;
  canAct: boolean;
  suggested: boolean;
  suggestUnavailable: boolean;
  onSuggest: () => void;
  onEnter: () => void;
  blockedReason: string | null;
}) {
  const entered = !!teamId && t.joinedTeamIds.includes(teamId);
  const full = t.joinedCount >= t.maxTeams;
  const organiser = t.organiserAdminName ?? t.organiserTeamName;
  const net = Math.max(0, t.pricePerTeamPence - t.inviteDiscountPence);

  return (
    <View style={styles.card}>
      <View style={styles.cardHead}>
        <View style={[styles.kindBadge, { backgroundColor: '#FFF6E3', borderColor: '#F5DCA6' }]}>
          <Text style={[styles.kindBadgeText, { color: '#B07400' }]}>
            {t.matchType === 'league' ? 'League' : t.matchType === 'match' ? 'Event' : 'Tournament'}
          </Text>
        </View>
        <GenderBadge category={t.genderCategory} />
        {entered && (
          <View style={styles.enteredBadge}>
            <Ionicons name="checkmark-circle" size={11} color={theme.accentInk} />
            <Text style={styles.enteredText}>Entered</Text>
          </View>
        )}
      </View>

      {fit && <FitBadge fit={fit} styles={styles} />}
      <Pressable onPress={() => router.push({ pathname: '/tournament/[id]', params: { id: t.id } })} hitSlop={6}>
        <Text style={styles.cardTitle}>{t.title}</Text>
        <Text style={styles.cardSub}>
          {organiser ? `by ${organiser} · ` : ''}
          <Text style={{ color: theme.accentInk }}>Details</Text>
        </Text>
      </Pressable>

      {fit && <FitLine fit={fit} styles={styles} />}
      <View style={styles.metaRow}>
        <Ionicons name="time-outline" size={14} color={theme.textSecondary} />
        <Text style={styles.metaText}>{fmtKickoff(t.matchDate, t.startTime)}</Text>
      </View>
      <View style={styles.metaRow}>
        <Ionicons name="location-outline" size={14} color={theme.textSecondary} />
        <Text style={styles.metaText} numberOfLines={1}>{t.pitchName}</Text>
        <View style={styles.metaPush} />
        <DirectionsButton address={t.pitchAddress} name={t.pitchName} />
      </View>
      <View style={styles.metaRow}>
        <Ionicons name="people-outline" size={14} color={theme.textSecondary} />
        <Text style={styles.metaText}>
          {t.joinedCount} / {t.maxTeams} teams{full && !entered ? ' · full' : ''}
        </Text>
      </View>

      <View style={styles.cardFoot}>
        <View>
          <Text style={styles.price}>{net === 0 ? 'Free' : money(net)}</Text>
          {t.inviteDiscountPence > 0 && (
            <Text style={styles.discount}>
              {money(t.pricePerTeamPence)} — invite discount applied
            </Text>
          )}
        </View>
        {!entered && !full && (
          <Actions
            teamId={teamId}
            canAct={canAct}
            suggested={suggested}
            suggestUnavailable={suggestUnavailable}
            onSuggest={onSuggest}
            commitLabel="Enter"
            onCommit={onEnter}
            blockedReason={blockedReason}
            styles={styles}
          />
        )}
      </View>
    </View>
  );
}

// A one-off guest spot. No team involved on either side of this card — the
// squad only appears in "vs", and joining is a personal card payment, not a
// team commitment, so there is no Suggest-to-team fallback: every signed-in
// viewer gets the same (greyed) Join button.
function RingerCard({
  post,
  theme,
  styles,
  joining,
  onJoin,
  blockedReason,
}: {
  post: RingerPost;
  theme: ReturnType<typeof useTheme>;
  styles: ReturnType<typeof makeStyles>;
  joining: boolean;
  onJoin: () => void;
  /** "Women only" for a player whose own answer is the other gender; the
   *  create-intent route refuses it too, before any card is asked for. */
  blockedReason: string | null;
}) {
  return (
    <View style={styles.card}>
      <View style={styles.cardHead}>
        <View style={[styles.kindBadge, { backgroundColor: '#EAF0FF', borderColor: '#C6D4FF' }]}>
          <Text style={[styles.kindBadgeText, { color: theme.accent2 }]}>{post.kind === 'event' ? 'Ringer' : 'Fill In'}</Text>
        </View>
        <GenderBadge category={post.genderCategory} />
        {post.invited && !post.joined && (
          <View style={[styles.kindBadge, { backgroundColor: '#FFF6E3', borderColor: '#F5DCA6' }]}>
            <Text style={[styles.kindBadgeText, { color: '#B07400' }]}>Invited</Text>
          </View>
        )}
        {post.joined && (
          <View style={styles.enteredBadge}>
            <Ionicons name="checkmark-circle" size={11} color={theme.accentInk} />
            <Text style={styles.enteredText}>You&apos;re in</Text>
          </View>
        )}
      </View>

      <Text style={styles.cardTitle}>{post.teamName}</Text>
      <Text style={styles.cardSub}>{post.kind === 'event' ? post.eventTitle : `vs ${post.opponentName}`}</Text>

      <View style={styles.metaRow}>
        <Ionicons name="time-outline" size={14} color={theme.textSecondary} />
        <Text style={styles.metaText}>
          {fmtRingerDate(post.date)} · {post.time}
        </Text>
      </View>
      <View style={styles.metaRow}>
        <Ionicons name="location-outline" size={14} color={theme.textSecondary} />
        <Text style={styles.metaText} numberOfLines={1}>{post.pitch}</Text>
      </View>
      <View style={styles.metaRow}>
        <Ionicons name="people-outline" size={14} color={theme.textSecondary} />
        <Text style={styles.metaText}>
          {post.positions.length === 0 ? 'Any position' : post.positions.join(', ')} ·{' '}
          {post.spotsLeft} spot{post.spotsLeft === 1 ? '' : 's'} left
        </Text>
      </View>

      {!!post.notes && (
        <Text style={styles.description} numberOfLines={2}>
          {post.notes}
        </Text>
      )}

      <View style={styles.cardFoot}>
        <Text style={styles.price}>{post.pricePence > 0 ? money(post.pricePence) : 'Free'}</Text>
        {post.joined ? (
          <Text style={styles.actionNote}>You&apos;re in the squad</Text>
        ) : blockedReason ? (
          <View style={[styles.commitBtn, styles.commitBtnOff]}>
            <Text style={styles.commitBtnOffText}>{blockedReason}</Text>
          </View>
        ) : (
          <Pressable
            onPress={joining ? undefined : onJoin}
            disabled={joining}
            style={({ pressed }) => [
              styles.commitBtn,
              styles.joinBtn,
              (pressed || joining) && { opacity: 0.8 },
            ]}>
            {joining ? (
              <ActivityIndicator color="#fff" size="small" />
            ) : (
              <Text style={styles.joinBtnText}>Join for {money(post.pricePence)}</Text>
            )}
          </Pressable>
        )}
      </View>
    </View>
  );
}

const makeStyles = (theme: ReturnType<typeof useTheme>) =>
  StyleSheet.create({
    wrap: { gap: 12 },
    // The game-type dropdown and the List | Map switch share a row.
    feedTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    typeTrigger: {
      alignSelf: 'flex-start',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      borderRadius: radius.btn,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.surface,
      paddingHorizontal: 16,
      paddingVertical: 10,
      marginBottom: 2,
    },
    typeTriggerText: { color: theme.textPrimary, fontFamily: fonts.bold, fontSize: 14 },
    scrim: { flex: 1, backgroundColor: theme.scrim, paddingTop: 300, paddingHorizontal: 20 },
    menu: {
      alignSelf: 'flex-start',
      minWidth: 200,
      backgroundColor: theme.surface,
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: radius.card,
      overflow: 'hidden',
    },
    menuItem: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 16,
      paddingHorizontal: 16,
      paddingVertical: 13,
    },
    menuItemText: { color: theme.textPrimary, fontFamily: fonts.medium, fontSize: 14 },
    menuItemTextOn: { color: theme.accentInk, fontFamily: fonts.bold },

    card: {
      backgroundColor: theme.surface,
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: radius.card,
      padding: 15,
      ...cardShadow,
    },
    cardHead: { flexDirection: 'row', alignItems: 'center', gap: 7, marginBottom: 8 },
    kindBadge: { borderRadius: radius.pill, borderWidth: 1, paddingHorizontal: 9, paddingVertical: 3 },
    kindBadgeText: { fontFamily: fonts.semibold, fontSize: 11 },
    securedBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: '#EAF0FF',
      borderColor: '#C6D4FF',
      borderWidth: 1,
      borderRadius: radius.pill,
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    securedText: { color: theme.accent2, fontFamily: fonts.semibold, fontSize: 10 },
    enteredBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: theme.successBg,
      borderColor: theme.successBorder,
      borderWidth: 1,
      borderRadius: radius.pill,
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    enteredText: { color: theme.accentInk, fontFamily: fonts.semibold, fontSize: 10 },
    cardTitle: { color: theme.textPrimary, fontFamily: fonts.bold, fontSize: 16 },
    cardSub: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 13, marginTop: 1 },
    metaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 },
    metaText: { color: theme.textSecondary, fontFamily: fonts.medium, fontSize: 13, flexShrink: 1 },
    // Pushes a trailing control (Directions) to the row's right edge.
    metaPush: { flex: 1 },
    description: {
      color: theme.textSecondary,
      fontFamily: fonts.regular,
      fontSize: 13,
      lineHeight: 19,
      marginTop: 9,
    },
    cardFoot: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      marginTop: 13,
      paddingTop: 13,
      borderTopWidth: 1,
      borderTopColor: theme.border,
    },
    price: { color: theme.textPrimary, fontFamily: fonts.extrabold, fontSize: 17 },
    discount: { color: theme.accentInk, fontFamily: fonts.medium, fontSize: 11, marginTop: 1 },
    actionRow: { alignItems: 'flex-end', gap: 3 },
    commitBtn: { borderRadius: radius.btn, paddingHorizontal: 18, paddingVertical: 10 },
    commitBtnOn: { backgroundColor: theme.accent },
    commitBtnOnText: { color: '#fff', fontFamily: fonts.bold, fontSize: 14 },
    commitBtnOff: { backgroundColor: theme.surface2, borderWidth: 1, borderColor: theme.border },
    commitBtnOffText: { color: theme.textSecondary, fontFamily: fonts.semibold, fontSize: 14 },
    joinBtn: { backgroundColor: theme.accent, minWidth: 84, alignItems: 'center' },
    joinBtnText: { color: '#fff', fontFamily: fonts.bold, fontSize: 14 },
    actionNote: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 10 },
    suggestBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: theme.accent,
      borderRadius: radius.btn,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    suggestBtnDone: {
      backgroundColor: theme.successBg,
      borderWidth: 1,
      borderColor: theme.successBorder,
    },
    suggestBtnText: { color: '#fff', fontFamily: fonts.semibold, fontSize: 13 },
    suggestBtnDoneText: { color: theme.accentInk },
    sectionLabel: { color: theme.textSecondary, fontFamily: fonts.extrabold, fontSize: 11, letterSpacing: 0.9, marginTop: 4 },
    sectionHint: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 12, marginTop: 3 },
    fitBadge: {
      alignSelf: 'flex-start',
      backgroundColor: theme.accent2,
      borderRadius: radius.pill,
      paddingHorizontal: 8,
      paddingVertical: 3,
      marginBottom: 6,
    },
    fitBadgeNear: { backgroundColor: theme.surface2, borderWidth: 1, borderColor: theme.border },
    fitBadgeText: { color: '#fff', fontFamily: fonts.extrabold, fontSize: 10 },
    fitBadgeNearText: { color: theme.accentInk },
    fitDetail: { color: theme.accentInk, fontFamily: fonts.semibold, fontSize: 12, marginTop: 3 },
    emptyTitle: { color: theme.textPrimary, fontFamily: fonts.semibold, fontSize: 14, marginBottom: 4 },
    muted: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 13, lineHeight: 19 },
  });
