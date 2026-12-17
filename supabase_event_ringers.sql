-- ════════════════════════════════════════════════════════════════════════
-- UNITER — Ringers for event entries, and tournament player stats
-- Run in the Supabase SQL editor. Idempotent — safe to re-run.
-- Run after supabase_ringers.sql, supabase_event_availability.sql,
-- supabase_co_captains.sql, supabase_gender_categories.sql,
-- supabase_team_finance.sql, supabase_tournament_schedule.sql.
--
-- 1. A ringer request can now be for a team's entry in an event (open_match_id)
--    as well as a friendly (match_id). The captain sets the price; the ringer
--    pays it by card straight into the TEAM'S linked Stripe account (a direct
--    charge, like a payment request) — Uniter holds nothing. A request can be
--    public (in Find Games) or invite-only, and the captain can invite named
--    players either way (ringer_invitations).
-- 2. Ringer requests are writable only by that team's leaders (they were open
--    to anyone, which let anyone re-point a request at another team — and the
--    team on the request is where a ringer's money now goes). Signups are
--    written by the server only.
-- 3. team_finance_entries gains the kind 'ringer': money a ringer paid in.
-- 4. tournament_match_players: who played in a tournament fixture, and their
--    goals, assists and cards — recorded by the event's organiser.
-- ════════════════════════════════════════════════════════════════════════

-- ── 1. Requests and signups for an event entry ────────────────────────────
alter table public.ringer_requests alter column match_id drop not null;
alter table public.ringer_requests
  add column if not exists open_match_id uuid references public.open_matches(id) on delete cascade;
alter table public.ringer_requests
  add column if not exists invite_only boolean not null default false;
alter table public.ringer_requests drop constraint if exists ringer_requests_one_target;
alter table public.ringer_requests add constraint ringer_requests_one_target
  check (num_nonnulls(match_id, open_match_id) = 1);
-- One live request per team per event, as per match.
create unique index if not exists ringer_requests_event_team_idx
  on public.ringer_requests (open_match_id, team_id) where open_match_id is not null;

alter table public.ringer_signups alter column match_id drop not null;
alter table public.ringer_signups
  add column if not exists open_match_id uuid references public.open_matches(id) on delete cascade;
alter table public.ringer_signups drop constraint if exists ringer_signups_one_target;
alter table public.ringer_signups add constraint ringer_signups_one_target
  check (num_nonnulls(match_id, open_match_id) = 1);

-- ── 2. Who may write ──────────────────────────────────────────────────────
drop policy if exists "Anyone can manage ringer requests" on public.ringer_requests;
drop policy if exists "Leaders insert ringer requests" on public.ringer_requests;
create policy "Leaders insert ringer requests" on public.ringer_requests
  for insert with check (public.is_team_leader(team_id, auth.uid()));
drop policy if exists "Leaders update ringer requests" on public.ringer_requests;
create policy "Leaders update ringer requests" on public.ringer_requests
  for update using (public.is_team_leader(team_id, auth.uid()))
  with check (public.is_team_leader(team_id, auth.uid()));
drop policy if exists "Leaders delete ringer requests" on public.ringer_requests;
create policy "Leaders delete ringer requests" on public.ringer_requests
  for delete using (public.is_team_leader(team_id, auth.uid()));

-- Signups record a payment; only the server (service role) writes them.
drop policy if exists "Anyone can insert ringer signups" on public.ringer_signups;

-- ── Invitations to named players ──────────────────────────────────────────
create table if not exists public.ringer_invitations (
  id          uuid primary key default gen_random_uuid(),
  request_id  uuid not null references public.ringer_requests(id) on delete cascade,
  team_id     uuid not null references public.teams(id) on delete cascade,
  player_id   uuid not null references auth.users(id) on delete cascade,
  invited_by  uuid not null references auth.users(id),
  status      text not null default 'pending'
              check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  created_at  timestamptz not null default now(),
  unique (request_id, player_id)
);
create index if not exists ringer_invitations_player_idx on public.ringer_invitations (player_id, status);

alter table public.ringer_invitations enable row level security;
drop policy if exists "Invitee and leaders read ringer invitations" on public.ringer_invitations;
create policy "Invitee and leaders read ringer invitations" on public.ringer_invitations
  for select using (player_id = auth.uid() or public.is_team_leader(team_id, auth.uid()));
-- No write policies: /api/ringer/invite writes them.

-- ── 3. Ringer money in the team's tracked balance ────────────────────────
alter table public.team_finance_entries drop constraint if exists team_finance_entries_kind_check;
alter table public.team_finance_entries add constraint team_finance_entries_kind_check
  check (kind in ('adjustment', 'expense', 'spend', 'ringer'));

-- ── 4. Player stats for tournament fixtures ──────────────────────────────
create table if not exists public.tournament_match_players (
  id                   uuid primary key default gen_random_uuid(),
  tournament_match_id  uuid not null references public.tournament_matches(id) on delete cascade,
  open_match_id        uuid not null references public.open_matches(id) on delete cascade,
  team_id              uuid not null references public.teams(id) on delete cascade,
  player_id            uuid not null references auth.users(id) on delete cascade,
  goals                integer not null default 0 check (goals >= 0),
  assists              integer not null default 0 check (assists >= 0),
  yellow_cards         integer not null default 0 check (yellow_cards between 0 and 2),
  red_card             boolean not null default false,
  is_ringer            boolean not null default false,
  recorded_by          uuid references auth.users(id),
  created_at           timestamptz not null default now(),
  unique (tournament_match_id, player_id)
);
create index if not exists tournament_match_players_player_idx on public.tournament_match_players (player_id);
create index if not exists tournament_match_players_team_idx on public.tournament_match_players (team_id);

-- The event's organiser (or Uniter staff) records them.
create or replace function public.can_record_event_stats(p_open_match_id uuid, p_user_id uuid)
returns boolean language sql stable security definer set search_path = public as $fn$
  select exists (select 1 from public.profiles p where p.id = p_user_id and p.account_type = 'admin')
      or exists (
        select 1 from public.open_matches om
        where om.id = p_open_match_id
          and (om.organiser_admin_id = p_user_id
               or om.venue_owner_id = p_user_id
               or (om.organiser_team_id is not null and public.is_team_leader(om.organiser_team_id, p_user_id)))
      );
$fn$;
revoke all on function public.can_record_event_stats(uuid, uuid) from public;
grant execute on function public.can_record_event_stats(uuid, uuid) to authenticated, service_role;

alter table public.tournament_match_players enable row level security;
drop policy if exists "Anyone can view tournament match players" on public.tournament_match_players;
create policy "Anyone can view tournament match players" on public.tournament_match_players
  for select using (true);
drop policy if exists "Organiser writes tournament match players" on public.tournament_match_players;
create policy "Organiser writes tournament match players" on public.tournament_match_players
  for all using (public.can_record_event_stats(open_match_id, auth.uid()))
  with check (public.can_record_event_stats(open_match_id, auth.uid()));
