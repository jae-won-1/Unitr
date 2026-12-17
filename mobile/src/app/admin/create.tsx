// Host an event — the port of the web's app/admin/create/page.tsx.
//
// The admin books the pitch with the venue directly, then types the venue in
// here. One open_matches row, nothing else: no pitches row, no booking, no
// venue transfer. Teams pay the buy-in by team card when they enter, and it
// stays with Uniter. Same insert as the web, same error mapping for a missing
// migration, and the same availability alert afterwards (announceNewGames).

import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';

import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/lib/supabase';
import { announceNewGames } from '@/lib/game-feed';
import type { GenderCategory } from '@/lib/gender';
import { AdminShell, makeAdminStyles } from '~/components/admin-shell';
import { DatePicker, TimePicker } from '~/components/date-time-pickers';
import { GenderCategoryPicker } from '~/components/gender-controls';
import { fonts, radius } from '~/theme';
import { useTheme } from '~/use-theme';

const FORMATS = ['5-a-side', '7-a-side', '8-a-side', '11-a-side'];
const LEVELS = ['Mixed', 'Casual', 'Competitive'];
const EVENT_TYPES = [
  { matchType: 'tournament', label: 'Tournament', desc: 'Multi-team, round-robin fixtures.' },
  { matchType: 'league', label: 'League', desc: 'A league round teams register for.' },
  { matchType: 'match', label: 'Friendly', desc: 'One-off game — first two teams in.' },
];

export default function AdminCreate() {
  const theme = useTheme();
  const s = makeAdminStyles(theme);
  const { user } = useAuth();

  const [matchType, setMatchType] = useState('tournament');
  const [title, setTitle] = useState('');
  const [venueName, setVenueName] = useState('');
  const [venueAddress, setVenueAddress] = useState('');
  const [date, setDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [format, setFormat] = useState(FORMATS[0]);
  const [level, setLevel] = useState(LEVELS[0]);
  const [buyIn, setBuyIn] = useState('0');
  const [maxTeams, setMaxTeams] = useState('4');
  const [description, setDescription] = useState('');
  // No default: picking the wrong one by omission would lock out the teams
  // the event is for.
  const [genderCategory, setGenderCategory] = useState<GenderCategory | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isFriendly = matchType === 'match';
  const effectiveMaxTeams = isFriendly ? 2 : Number(maxTeams);

  const handleCreate = async () => {
    if (!user) return;
    if (!title.trim()) return setError('Give the event a title.');
    if (!genderCategory) return setError("Choose whether this is a men's or women's event.");
    if (!venueName.trim()) return setError('Enter the venue name — where you booked the pitch.');
    if (!date || !startTime || !endTime) return setError('Set the date, start and end time.');
    if (startTime >= endTime) return setError('End time must be after start time.');
    if (!effectiveMaxTeams || effectiveMaxTeams < 2) return setError('Allow at least 2 teams.');
    const pricePence = Math.round(Number(buyIn || '0') * 100);
    if (Number.isNaN(pricePence) || pricePence < 0) return setError("Buy-in can't be negative.");

    setSaving(true);
    setError(null);
    const { data: profile } = await supabase.from('profiles').select('full_name').eq('id', user.id).maybeSingle();
    const { data: om, error: omErr } = await supabase
      .from('open_matches')
      .insert({
        pitch_id: null,
        venue_owner_id: null,
        organiser_admin_id: user.id,
        organiser_admin_name: (profile?.full_name as string | undefined) ?? 'Uniter',
        // pitch_name doubles as the free-text venue name on admin posts.
        pitch_name: venueName.trim(),
        venue_address: venueAddress.trim() || null,
        match_date: date,
        start_time: startTime,
        end_time: endTime,
        title: title.trim(),
        match_type: matchType,
        format,
        skill_level: level,
        price_per_team_pence: pricePence,
        max_teams: effectiveMaxTeams,
        description: description.trim() || null,
        status: 'open',
        booking_id: null,
        gender_category: genderCategory,
      })
      .select('id')
      .single();
    setSaving(false);
    if (omErr) {
      setError(
        omErr.message.includes('gender_category')
          ? 'Run supabase_gender_categories.sql in the Supabase SQL editor first.'
          : omErr.code === '42703' || omErr.code === '23502'
            ? 'Run supabase_admin_hosting.sql in the Supabase SQL editor first.'
            : `Couldn't create the event: ${omErr.message}`,
      );
      return;
    }
    // Tell teams whose availability this event fits (best-effort).
    await announceNewGames('event', [om?.id as string | undefined]);
    router.replace('/admin');
  };

  const chip = (on: boolean) => ({
    borderWidth: 1,
    borderColor: on ? theme.successBorder : theme.border,
    backgroundColor: on ? theme.successBg : theme.surface,
    borderRadius: radius.btn,
    paddingHorizontal: 12,
    paddingVertical: 9,
  });
  const chipText = (on: boolean) => ({
    color: on ? theme.accentInk : theme.textPrimary,
    fontFamily: fonts.semibold,
    fontSize: 13,
  });

  return (
    <AdminShell tab="create">
      <View>
        <Text style={s.label}>Event type</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {EVENT_TYPES.map((t) => {
            const on = matchType === t.matchType;
            return (
              <Pressable key={t.matchType} onPress={() => setMatchType(t.matchType)} style={[chip(on), { flex: 1 }]}>
                <Text style={chipText(on)}>{t.label}</Text>
                <Text style={[s.muted, { fontSize: 10, lineHeight: 13, marginTop: 2 }]}>{t.desc}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View>
        <Text style={s.label}>Title</Text>
        <TextInput
          value={title}
          onChangeText={setTitle}
          placeholder={isFriendly ? 'e.g. Wednesday 5s friendly' : 'e.g. Uniter Summer Cup'}
          placeholderTextColor={theme.textSecondary}
          style={s.input}
        />
      </View>

      <View>
        <Text style={s.label}>Men&apos;s or women&apos;s</Text>
        <GenderCategoryPicker value={genderCategory} onChange={setGenderCategory} />
        <Text style={[s.muted, { marginTop: 6 }]}>Only teams of this category can enter.</Text>
      </View>

      <View style={[s.card, { gap: 10 }]}>
        <Text style={s.muted}>Book the pitch with the venue directly, then tell teams where to show up.</Text>
        <View>
          <Text style={s.label}>Venue name</Text>
          <TextInput
            value={venueName}
            onChangeText={setVenueName}
            placeholder="e.g. PowerLeague Shoreditch"
            placeholderTextColor={theme.textSecondary}
            style={s.input}
          />
        </View>
        <View>
          <Text style={s.label}>Address / maps link (optional)</Text>
          <TextInput
            value={venueAddress}
            onChangeText={setVenueAddress}
            placeholder="e.g. 213 Old St, London EC1V 9NR"
            placeholderTextColor={theme.textSecondary}
            style={s.input}
          />
        </View>
      </View>

      <View>
        <Text style={s.label}>Date</Text>
        <DatePicker value={date} onChange={setDate} />
      </View>
      {/* With minutes: a booked block doesn't always start on the hour. */}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Text style={s.label}>Start</Text>
          <TimePicker value={startTime} onChange={setStartTime} selectedDate={date} minuteStep={5} label="Start time" />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s.label}>End</Text>
          <TimePicker value={endTime} onChange={setEndTime} selectedDate={date} minuteStep={5} label="End time" />
        </View>
      </View>

      <View>
        <Text style={s.label}>Format</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {FORMATS.map((f) => (
            <Pressable key={f} onPress={() => setFormat(f)} style={chip(format === f)}>
              <Text style={chipText(format === f)}>{f}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <View>
        <Text style={s.label}>Skill level</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {LEVELS.map((l) => (
            <Pressable key={l} onPress={() => setLevel(l)} style={chip(level === l)}>
              <Text style={chipText(level === l)}>{l}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Text style={s.label}>Buy-in per team (£)</Text>
          <TextInput
            value={buyIn}
            onChangeText={setBuyIn}
            keyboardType="decimal-pad"
            placeholder="0 = free entry"
            placeholderTextColor={theme.textSecondary}
            style={s.input}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s.label}>Max teams</Text>
          {isFriendly ? (
            <View style={[s.input, { justifyContent: 'center' }]}>
              <Text style={s.muted}>2 — it&apos;s a friendly</Text>
            </View>
          ) : (
            <TextInput value={maxTeams} onChangeText={setMaxTeams} keyboardType="number-pad" style={s.input} />
          )}
        </View>
      </View>

      <View>
        <Text style={s.label}>Description (optional)</Text>
        <TextInput
          value={description}
          onChangeText={setDescription}
          multiline
          placeholder="Rules, prizes, what to bring…"
          placeholderTextColor={theme.textSecondary}
          style={[s.input, { minHeight: 84, textAlignVertical: 'top' }]}
        />
      </View>

      {error && <Text style={s.error}>{error}</Text>}

      <Pressable onPress={handleCreate} disabled={saving} style={[s.primary, saving && s.disabled]}>
        {saving ? <ActivityIndicator color="#fff" /> : <Text style={s.primaryText}>Post event</Text>}
      </Pressable>
      <Text style={[s.muted, { textAlign: 'center' }]}>
        Teams pay the buy-in by team card when they enter, and it stays with Uniter — you&apos;ve already paid the
        venue.
      </Text>
    </AdminShell>
  );
}
