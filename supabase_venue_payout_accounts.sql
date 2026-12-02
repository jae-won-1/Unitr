-- A venue's payout account (its Stripe connected account), one per venue per
-- Stripe mode — the venue counterpart of team_finance_accounts.
--
-- It used to live on pitches.stripe_account_id, one column for both modes.
-- Preview mode runs Stripe's TEST keys against this same database, so linking
-- a venue in preview would have overwritten its live account. Keyed on
-- livemode, the two never meet. pitches.stripe_account_id is still written in
-- live mode for anything that reads it, and read as a fallback until this file
-- has been run.
--
-- Server only: RLS on, no policies. The venue portal reads it through
-- /api/connect/account-status.
--
-- Additive and idempotent. No dependencies beyond pitches. Backfills each
-- venue's existing live account from its pitches.

create table if not exists public.venue_payout_accounts (
  venue_owner_id     uuid        not null references auth.users(id),
  livemode           boolean     not null,
  stripe_account_id  text        not null,
  details_submitted  boolean     not null default false,
  -- The account can take a card payment of its own: bookings are DIRECT
  -- charges on it (lib/connect-account.ts canTakeCards).
  charges_ready      boolean     not null default false,
  payouts_enabled    boolean     not null default false,
  linked_by          uuid        references auth.users(id),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  primary key (venue_owner_id, livemode)
);

alter table public.venue_payout_accounts enable row level security;

-- Existing live accounts, from the pitches they were stamped on.
insert into public.venue_payout_accounts (venue_owner_id, livemode, stripe_account_id, payouts_enabled, linked_by)
select distinct on (p.venue_owner_id)
  p.venue_owner_id, true, p.stripe_account_id, coalesce(p.payouts_enabled, false), p.venue_owner_id
from public.pitches p
where p.venue_owner_id is not null
  and p.stripe_account_id is not null
  and p.stripe_account_id like 'acct_%'
order by p.venue_owner_id, p.created_at
on conflict (venue_owner_id, livemode) do nothing;
