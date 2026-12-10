# Syncing a venue's own booking system with Uniter

Written 10 Dec 2026 for the next focus: onboarding pitch venues that already run
their own booking system and database. This is a design, not built code.

## The problem in one paragraph

A venue sells the same hour through many doors — its phone line, its front
desk, its own website, league organisers, maybe other apps — and only one of
those is Uniter. If Uniter's copy of the venue's diary is stale, Uniter sells an
hour that is already gone, a team pays, and the venue can't honour it. So the
integration has exactly two jobs:

1. **Inbound:** everything the venue sells elsewhere must close that hour on
   Uniter quickly enough that Uniter never offers it.
2. **Outbound:** everything sold on Uniter must land in the venue's system as a
   real booking, at once, so their staff and their other doors see it.

Everything else (prices, opening hours, pitch details) is a slower version of
the same sync.

## The rule that decides the design: whose diary is the truth?

For a venue with its own system, **the venue's system is the source of truth
for its pitches.** Uniter keeps a cache of it, and before taking money it asks
the venue's system — it never trusts the cache alone at the moment of sale.

For a venue with no system (paper, a spreadsheet, WhatsApp), the Uniter venue
portal already *is* the system — calendar per pitch, manual bookings, hours,
holidays, Reports. Nothing to sync; that path exists today.

## What Uniter has today that this builds on

- **One availability rule** — `lib/pitch-day.ts` (`loadPitchDay`) decides
  whether an hour is free from `pitch_availability` (weekly hours),
  `pitch_bookings` (anything not cancelled) and closures (`blocked_dates`,
  `pitch_blocks`). Book a Pitch draws it and `/api/book/pitch` checks it.
- **Bookings are already typed** — `pitch_bookings.booking_type` is
  `platform | manual | open_match`. A venue's outside bookings fit as one more
  type.
- **Bookings are server-written** — since `supabase_pitch_bookings_lockdown.sql`
  only the server or the owning venue writes `pitch_bookings`, which is what a
  sync job needs.
- **Money doesn't move in the sync** — card bookings are direct charges on the
  venue's own Stripe account (`lib/venue-account.ts`). The sync only carries
  diary entries and references, never funds.

Two gaps to fix whatever is chosen:

- `lib/friendly-server.ts` checks a friendly's slot by **exact start time** in
  `pitch_bookings` only — it ignores opening hours, closures and a booking that
  overlaps (an 18:30 booking doesn't block 19:00). It should use the same
  `loadPitchDay` rule as `/api/book/pitch`.
- Everything assumes **one-hour slots on the hour**. Venues sell 60, 90 and
  sometimes 30 or 120 minutes, at :00 and :30. The sync has to store real
  start/end times, and free-ness has to become "no overlapping interval".

## How a venue's system connects — three levels

Venues differ wildly in what their software can do, so offer three levels and
let each venue use the best one it can.

| Level | What the venue's system offers | Inbound (their sales → Uniter) | Outbound (Uniter sales → them) | Freshness |
|---|---|---|---|---|
| **A. Full API** | A booking API, ideally with webhooks (most dedicated sports-booking platforms, large operators) | Webhook on every change + a reconciliation poll | Create a hold, then confirm, through their API | Seconds |
| **B. Calendar feed** | An iCal / Google Calendar / Outlook feed of bookings | Poll the feed every few minutes; each event closes those hours | Uniter publishes its own iCal feed (and/or emails) that the venue subscribes to | Minutes |
| **C. Nothing** | Paper, spreadsheet | Staff use the Uniter portal (manual bookings, holidays) | The portal's calendar | Instant — it's one diary |

Level B is the cheap win: almost any system can export a calendar, and it needs
no partnership. Its weakness is the gap between polls, which is why Level B
venues should take Uniter bookings with a confirmation step (see "Holds").

## The data model

New server-only tables (RLS on, no policies — the pattern Team finance uses):

- **`venue_integrations`** — one row per venue: `provider` (`ical`,
  `provider_x`, …), credentials reference (stored in Supabase Vault, never in
  a plain column), webhook secret, `status`, `last_synced_at`, `last_error`.
- **`external_resources`** — maps each Uniter `pitches.id` to the venue
  system's resource id. Must allow **one-to-many and nesting**: a full-size
  pitch is often split into 2 × 7-a-side or 3–4 × 5-a-side, and booking the
  whole pitch blocks every part (and the reverse). Uniter has no notion of this
  today — it is the most important thing to get right per venue.
- **`sync_outbox`** — every change Uniter must push to a venue (create, cancel,
  move), with an idempotency key, attempt count and next retry time. A job
  drains it; nothing is lost if the venue's API is down.
- **`sync_log`** — what came in and went out, for support and disputes.

Changes to existing tables:

- **`pitch_bookings`** gains `external_source`, `external_id` (unique per
  source), `external_updated_at`, and `sync_status`
  (`pending | confirmed | failed`). An outside booking is written as a row with
  `booking_type = 'external'`, no price and no payer. Because `loadPitchDay`
  already reads `pitch_bookings`, **every screen and route that checks
  availability respects the venue's own bookings with no other change.**
- Prices and hours: either mirrored into `pitches.price_per_hour` /
  `pitch_availability` on each sync, or (for venues with dynamic pricing) read
  live from the venue at quote time.

## The flows

**Inbound sync (their bookings → Uniter)**

1. Webhook from the venue's system (Level A) or a scheduled poll (Level B; a
   Vercel cron every 5–15 minutes, covering the next 8–12 weeks).
2. Upsert into `pitch_bookings` by `(external_source, external_id)`; a
   cancellation there marks the row cancelled here.
3. A nightly full reconciliation of the window catches anything a webhook
   missed.
4. If an incoming booking overlaps one Uniter already sold, that's a
   **conflict**: flag it to staff and the venue at once (it means Uniter's hold
   step failed or was skipped) — never silently drop either side.

**Selling an hour on Uniter (Uniter → their system)** — the order matters:

1. **Fresh check** with the venue's system (Level A), not the cache.
2. **Hold** the slot in their system (most booking APIs have a provisional
   booking with an expiry, typically 10–15 minutes). If they refuse, the slot
   is gone: say so, charge nothing.
3. **Take the money** (today's code: team card / card, direct charge on the
   venue's Stripe account).
4. **Confirm** the hold, with Uniter's booking reference and "paid via Uniter".
5. If step 4 fails after retries, **refund automatically** — the same pattern
   `lib/friendly-server.ts` already uses when a match can't stand.

For a friendly, the hold goes **before the challenger's card is charged** —
in `/api/challenges/accept` between the quote and the charge.

Level B venues have no hold. Options, in order of preference: (a) a short
confirmation window where the venue's staff accept the booking in the portal or
by a link in an email before the charge is captured (Stripe can authorise now
and capture later); (b) accept the small race and rely on the poll + conflict
alert; (c) only list Level B venues' hours far enough ahead that races are rare.

**Cancellations and changes**

- Cancelled on Uniter → `sync_outbox` cancel → venue system. Refund rules are
  Uniter's and the venue's agreement, written into the terms.
- Cancelled at the venue → inbound webhook → the booking (and the friendly on
  it) is marked cancelled, both teams are notified, and the venue's refund is
  made on the venue's Stripe account (it's their charge).

## Security and reliability

- Credentials and webhook secrets in Supabase Vault; webhooks verified by
  signature, like the Stripe webhook route.
- All sync writes go through the service role; nothing new is readable from the
  browser.
- Idempotency everywhere (external ids, outbox keys), because webhooks repeat
  and arrive out of order — keep `external_updated_at` and ignore older updates.
- Times stored as Europe/London wall-clock (the app's existing rule in
  `lib/match-dates.ts`), converted from whatever the venue's API uses; watch
  the clock changes in March and October.

## A phased plan

1. **Now, no partner needed:** fix the two gaps above (one availability rule
   for friendlies; real start/end times). Add a **Uniter iCal feed per pitch**
   in the venue portal so any venue can see Uniter's bookings in its own
   calendar.
2. **iCal import (Level B):** a venue pastes its system's calendar URL in
   Settings; a cron imports it as `external` bookings. Most venues can do this
   on day one.
3. **First API connector (Level A):** pick the booking platform used by the
   most venues in the pipeline, ask for partner/API access, build hold →
   charge → confirm. Model resource nesting properly here.
4. **Connector framework:** one interface every provider implements
   (`listResources`, `availability(range)`, `hold`, `confirm`, `cancel`,
   `verifyWebhook`, `parseWebhook`) so adding the next system is an adapter,
   not a rewrite; self-serve "Connect your booking system" in Venue Settings.

## What to ask each venue during onboarding

- Which booking system do you use, and does it have an API, webhooks, or a
  calendar export? Who is the contact there?
- Your pitches and how they split (full pitch ↔ halves ↔ 5-a-side cages).
- Slot lengths and start times; opening hours; peak/off-peak prices.
- Which hours you'll offer through Uniter (all, or an allocation).
- Your cancellation and refund policy, and who handles no-shows.
- Who at the venue gets conflict alerts.

## Open decisions for the user

- Whether Uniter sells all of a venue's free hours, or an allocation the venue
  releases to it (allocations make Level B much safer).
- Whether a venue's own price is always the price on Uniter (simplest), or
  Uniter can show its own.
- Which booking platform to integrate first — decided by which venues are
  signed up first.
