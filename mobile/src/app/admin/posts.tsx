// Feed moderation — the port of the web's app/admin/posts/page.tsx. Every
// match post teams have put up, and the take-down (lib/take-down-post →
// /api/posts/take-down, which decides who may and what happens to the money).
//
// Unlike the feed it keeps posts whose kickoff has passed and the ones already
// taken down, so a decision can be looked back at. Events aren't here: Uniter's
// own are run from the Hub.

import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';

import { supabase } from '@/lib/supabase';
import { fmtKickoff, isKickoffPast, sortKey } from '@/lib/match-dates';
import { takeDownPost } from '@/lib/take-down-post';
import { AdminShell, makeAdminStyles } from '~/components/admin-shell';
import { useTheme } from '~/use-theme';

type PitchOption = { name?: string; price?: number; format?: string };
type Post = {
  id: string;
  teamName: string;
  location: string;
  matchDate: string;
  matchTime: string;
  description: string;
  pitchOptions: PitchOption[];
  status: string;
  pitchSecured: boolean;
  takenDownReason: string | null;
};

function cheapestOption(options: PitchOption[]): PitchOption | null {
  const priced = options.filter((p) => typeof p.price === 'number');
  if (priced.length === 0) return null;
  return priced.reduce((a, b) => ((b.price ?? 0) < (a.price ?? 0) ? b : a));
}

export default function AdminPosts() {
  const theme = useTheme();
  const s = makeAdminStyles(theme);
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    const { data } = await supabase
      .from('match_posts')
      .select('*')
      .in('status', ['open', 'cancelled'])
      .order('created_at', { ascending: false })
      .limit(200);
    setPosts(
      (data ?? []).map((r) => ({
        id: r.id,
        teamName: r.team_name ?? 'Unnamed team',
        location: r.team_location ?? '',
        matchDate: r.match_date,
        matchTime: r.match_time,
        description: r.description ?? '',
        pitchOptions: (r.pitch_options ?? []) as PitchOption[],
        status: r.status,
        pitchSecured: Boolean(r.pitch_secured),
        takenDownReason: r.taken_down_reason ?? null,
      })),
    );
    setLoading(false);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // A take-down moves the row into the section below rather than dropping it.
  const markDown = (id: string, reason: string) =>
    setPosts((prev) =>
      prev.map((p) => (p.id === id ? { ...p, status: 'cancelled', takenDownReason: reason || p.takenDownReason } : p)),
    );

  const live = posts
    .filter((p) => p.status === 'open')
    .sort((a, b) => sortKey(a.matchDate, a.matchTime).localeCompare(sortKey(b.matchDate, b.matchTime)));
  const removed = posts.filter((p) => p.status === 'cancelled');

  return (
    <AdminShell
      tab="posts"
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void load();
      }}>
      <View style={s.card}>
        <Text style={s.muted}>
          Every match post teams have put on the feed. Taking one down removes it for everyone and tells the captain
          why — it does not touch a match that has already been agreed.
        </Text>
      </View>
      {loading ? (
        <View style={s.center}>
          <ActivityIndicator color={theme.accent} />
        </View>
      ) : (
        <>
          <Section title={`Live posts (${live.length})`} posts={live} empty="No open match posts right now." onRemoved={markDown} />
          <Section title="Taken down" posts={removed} empty="Nothing has been taken down." onRemoved={markDown} />
        </>
      )}
    </AdminShell>
  );
}

function Section({
  title,
  posts,
  empty,
  onRemoved,
}: {
  title: string;
  posts: Post[];
  empty: string;
  onRemoved: (id: string, reason: string) => void;
}) {
  const s = makeAdminStyles(useTheme());
  return (
    <View style={{ gap: 8 }}>
      <Text style={s.section}>{title}</Text>
      {posts.length === 0 ? (
        <View style={s.empty}>
          <Text style={s.muted}>{empty}</Text>
        </View>
      ) : (
        posts.map((p) => <PostRow key={p.id} post={p} onRemoved={onRemoved} />)
      )}
    </View>
  );
}

// The reason is required server-side, so Take down stays disabled until
// something is typed.
function PostRow({ post, onRemoved }: { post: Post; onRemoved: (id: string, reason: string) => void }) {
  const theme = useTheme();
  const s = makeAdminStyles(theme);
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const down = post.status === 'cancelled';
  const pitch = cheapestOption(post.pitchOptions);
  const past = isKickoffPast(post.matchDate, post.matchTime);

  const handle = async () => {
    setBusy(true);
    setError(null);
    const note = reason.trim();
    const err = await takeDownPost(post.id, note);
    setBusy(false);
    if (err) return setError(err);
    onRemoved(post.id, note);
  };

  return (
    <View style={[s.card, down && { opacity: 0.7 }]}>
      <View style={[s.row, { alignItems: 'flex-start' }]}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={s.bold} numberOfLines={1}>
            {post.teamName}
          </Text>
          <Text style={s.muted} numberOfLines={1}>
            {[post.location || 'Location TBC', pitch?.format, pitch?.name].filter(Boolean).join(' · ')}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 4 }}>
          <View style={[s.pill, !down && !past && s.pillLive]}>
            <Text style={[s.pillText, !down && !past && s.pillLiveText]}>
              {down ? 'Taken down' : past ? 'Kickoff passed' : 'Live'}
            </Text>
          </View>
          {post.pitchSecured && (
            <View style={s.pill}>
              <Text style={s.pillText}>Pitch secured</Text>
            </View>
          )}
        </View>
      </View>
      <View style={[s.row, { marginTop: 6 }]}>
        <Text style={s.muted}>{fmtKickoff(post.matchDate, post.matchTime)}</Text>
        {pitch?.price != null && (
          <Text style={[s.body, { fontSize: 12 }]}>
            £{pitch.price.toFixed(2)}
            <Text style={s.muted}> pitch</Text>
          </Text>
        )}
      </View>
      {!!post.description && <Text style={[s.muted, s.divider]}>{post.description}</Text>}

      {down ? (
        post.takenDownReason ? (
          <Text style={[s.muted, s.divider]}>Reason: {post.takenDownReason}</Text>
        ) : null
      ) : !confirming ? (
        <Pressable onPress={() => setConfirming(true)} style={[s.dangerOutline, { marginTop: 10 }]}>
          <Text style={s.dangerOutlineText}>Take down post</Text>
        </Pressable>
      ) : (
        <View style={[s.divider, { gap: 8 }]}>
          <Text style={s.muted}>
            The post leaves every team&apos;s feed and the captain is told what you type here. This can&apos;t be undone.
          </Text>
          <TextInput
            value={reason}
            onChangeText={setReason}
            autoFocus
            placeholder="Reason — e.g. duplicate post, wrong pitch"
            placeholderTextColor={theme.textSecondary}
            style={s.input}
          />
          {error && <Text style={s.error}>{error}</Text>}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Pressable
              onPress={() => {
                setConfirming(false);
                setError(null);
              }}
              disabled={busy}
              style={[s.secondary, busy && s.disabled]}>
              <Text style={s.secondaryText}>Cancel</Text>
            </Pressable>
            <Pressable onPress={handle} disabled={busy || !reason.trim()} style={[s.danger, (busy || !reason.trim()) && s.disabled]}>
              <Text style={s.dangerText}>{busy ? 'Taking down…' : 'Take down'}</Text>
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}
