# Uniter handoff

## Web changes awaiting a phone port

Codex (or anyone working on `main`): when you add or change a web **screen**,
or change a shared rule in `lib/` / `app/api/` / SQL without changing its
shape, add a line here. Claude Code ports it on `mobile` and removes the line.

- **Venue portal sidebar + per-pitch calendar (18 Oct)** — a web-only portal;
  nothing to port unless the phone grows venue screens. Adds `lib/venue-pitches.ts`
  (shape-stable, new).

## Latest — 2026-12-19, Claude Code: the map on the phone (`mobile`)

Two steps. **Directions** (pill on match/event cards, block in the Calendar sheet, on an
event's page) shipped to 0.2.0 by OTA `64e04937`. **The map** is app version **0.3.0**
(native: `react-native-maps` 1.27.2, `expo-location`): Home → Matches/Tournaments → List |
Map (`game-map.tsx`), Use my location / postcode (`location-bar.tsx`, `map-origin.ts`,
approximate location only — fine location is in `blockedPermissions`). Addresses are
geocoded by the new `/api/geocode` (signed in, rate limited, `GOOGLE_MAPS_SERVER_API_KEY`,
24h in-memory cache, nothing stored) via `lib/geocode.ts`, because expo-location's Android
geocoder needs the location permission. The Android map turns on only when the build had
`GOOGLE_MAPS_ANDROID_API_KEY` (`extra.mapsAndroid`) — Google's SDK crashes without one;
otherwise a "not switched on" panel and the lists carry on. iOS uses Apple Maps unless an
iOS key is given. Setup in `docs/GOOGLE_MAPS.md` → The phone app. Privacy policy updated
(19 Dec). Checked: `tsc` + lint both apps, `expo export`, `expo config` manifest with a
dummy key. **Not run on a device**, and `/api/geocode` not run against Google. To do (user):
Android key as an EAS env var, server key in Vercel, EAS build 0.3.0, Play data-safety
form (approximate location).

## Earlier — 2026-12-17 (late), Claude Code: ringers refunded on take-down

`refundEventRingers` (`lib/ringer-server.ts`) runs in `/api/events/take-down`: each paid
event ringer refunded on the team's Stripe account, a negative `ringer` finance row,
signup `refunded`, bell to the ringer; open requests/invites cancelled. Take-down
messages on both apps count the ringers. Checked: `tsc` + lint both apps; not run
against Stripe. Removing one team (kick-team) still doesn't refund its ringers.

## Earlier — 2026-12-17 (evening), Claude Code: event ringers, admin stats/ratings/invites, card revenue

Pushed and deployed (`main` 407d659), OTA ca1c2d0d (17 Dec); SQL run. **Shared server code changed** — the phone
needs it deployed (cherry-pick the shared commit onto `main`) and
`supabase_event_ringers.sql` run before any of it works. Rules in CLAUDE.md
(Event ringers; Admin).

- Event ringers: `supabase_event_ringers.sql`, `lib/ringer-server.ts`,
  `/api/ringer/request`, `/api/ringer/invite`, event branches in
  `/api/ringer/create-intent` + `/join` + the Stripe webhook (`event_ringer`),
  `lib/ringer-feed.ts` (`{ matches, events }` option — web unchanged),
  `lib/calendar-entries.ts` (ringer's calendar), `lib/settle-payments.ts`
  (squad only), `lib/launch-scope.ts` (`eventRingers`). Phone: captain panel
  on the event page, Fill In shows event ringers (pays on the team's account).
- Admin (phone): invite teams, ratings (folding), Record result sheet with
  players/goals/assists/cards → `tournament_match_players`, read by
  `lib/stats.ts`. Revenue now from `/api/admin/event-revenue` (card only).
- Checked: web `tsc` (only the pre-existing ConnectOnboardingSheet module
  errors in this folder), eslint on changed files, phone `tsc`, `expo lint`,
  Android `expo export`, the fee-inverse arithmetic. **Nothing run against
  Stripe or the database; no device test.**
- Open: ringers aren't refunded on kick (take-down: done, above); web screens for event
  ringers (Fill In, captain panel) not built; ringer requests' write policy
  is now leader-only (the web's friendly panel already writes as a leader).

## Earlier — 2026-12-17, Claude Code: request form wipe, poll/payment bell, Home badges, phone Members sub-tabs

- **New payment request form wiped itself** (both apps). The form reset its fields in an
  effect keyed on `joiningFee`; Team finance reloads every 15s (and, on the phone, on
  return from the photo library), each reload is a new object, so typing was cleared
  mid-form. Web `components/finance/CreateRequestSheet.tsx` keys the reset on `mode`
  only; phone `finance-sheets.tsx` resets on a tap of the switch.
- **Bell notifications** for things the captain sends. A new poll
  (`createAvailabilityPoll`, shared) notifies the squad but the sender, type
  `availability_poll`, link `/` — client insert, best-effort. A payment request /
  joining fee / match fee (`/api/finance/requests`) notifies its recipients, type
  `payment_request`, link `/my-team/finance`, beside the existing DM
  (`sendFinanceNotifications` in `lib/team-finance-server.ts`). Raising the joining fee
  does too.
- **Red badges on Home, both apps** (phone `status-strips.tsx`; web `components/CountBadge.tsx`
  on `PlayerActionStrip`, `PollStatusTile`, `TeamFinanceButton`): the
  Team finance tile/strip counts requests the viewer still owes on (`Owed.myOpenRequests`,
  new, additive, from `/api/finance/owed`); the Availability tile/strip shows how many
  things await the viewer's answer (the live poll + unanswered fixtures). Both clear when
  paid / answered. A leader's squad-wide "n open" stays an orange pill. On the web the
  finance badge only shows with linked finance on (the credit Top Up tile keeps its dot).
- **Phone My Team → Members** has the web's sub-tabs: Squad · Requests · Scout ·
  Watchlist (`mobile/src/components/watchlist.tsx`, new). Join-request links open
  `sub=requests`. Scout has the Transfer Market only (no Search screen on the phone).
- Checks: `tsc` clean on web and `mobile/`; eslint clean on touched files. Not tested
  on a device; no OTA published.

## 2026-12-17, Claude Code: admin hub on the phone (`mobile`)

User: the phone's v1 stays "Uniter hosts events, teams enter"; a Uniter admin
should get only an admin hub on the phone. Done on `mobile`, not pushed, no OTA.

- Gate (`mobile/src/app/_layout.tsx`): `role === 'admin'` → `/admin`; only
  `/admin/*` and `/tournament/[id]` reachable. Non-admins are sent off `/admin`.
- `mobile/src/app/admin/` — Hub (hosted events + takings, Sign out, link to web
  Finance), Host an event (same insert + `announceNewGames` as `/admin/create`),
  Posts (moderation via `takeDownPost`). Frame: `components/admin-shell.tsx`.
- `components/admin-event-tools.tsx` on the event page: takings, generate /
  clear schedule with referees, results, remove a team, take down.
- Phone `TimePicker` gained the web's opt-in `minuteStep` (minute row).
- Checked: phone `tsc`, `expo lint`, Android `expo export`. **Not run on a
  device or signed in as an admin**; no event created, scheduled or taken down.
- Pre-existing, web too: hub "revenue" reads the credit ledger only, so entries
  paid by team card (every entry since 2 Dec) count as £0. Card entries are in
  `team_finance_entries` (server-only), so the fix needs a server route.

## Earlier — 2026-12-14, Claude Code: Google Maps for games and pitches (pushed 19 Dec)

- Leaflet/OpenStreetMap replaced by the Google Maps JS API (`@googlemaps/js-api-loader`,
  no React wrapper). Home → Find Matches has a List | Map switch (`?view=map`). Book a Pitch
  and `/pitches` use the new map. Every map screen has Use my location / a postcode box,
  lists sort nearest first, and pitch cards, map cards and the Calendar fixture sheet have
  Directions. Design in CLAUDE.md → Maps (web). Setup in `docs/GOOGLE_MAPS.md`.
- Book a Pitch's map pin used to open payment for the first free hour on tap. It now opens
  the pitch's card, with its hours, under the map.
- Privacy policy updated: Google Maps replaces OpenStreetMap, plus a location paragraph.
  `LEGAL.updated` is now 14 Dec.
- The user set the key + Map ID in Vercel on 19 Dec (`docs/GOOGLE_MAPS.md`), before this
  push. Without them the maps show "not switched on", `/pitches` opens on List, and
  Directions still works (it needs no key).
- Checked: `tsc`, lint (no new warnings), `npm run build`, and `/pitches` rendered in
  Playwright without a key (fallback panel, no page errors). **Not checked with a real key**:
  pins, geocoding, Use my location, and the Home map with live games.

## Earlier — 2026-12-14, Claude Code: pushed, deployed, OTA cb85261e

`main` a844223 pushed (live site serves `/api/availability/alerts`, checked: 401 unsigned).
`mobile` 965d69a pushed — the phone port of both features (feed fit block, Post a Match
hint + `announceNewGames`, back buttons via `mobile/src/go-back.ts`). Android OTA on
`production`, runtime 0.2.0, group cb85261e (bundle checked: both API URLs, pk_test +
pk_live, the new feed text, the alerts route). Not yet tried on a device or with a real
poll; the first real notifications will come from the next post that fits a live poll.

## Earlier — 2026-12-13, Claude Code: both ported to the phone (`mobile`)

Pushed 14 Dec, in OTA cb85261e. `main` (8e64efb, a844223) merged in.

- Feed: "Fits your availability" block at the top of `mobile/src/components/game-feed.tsx`,
  with the web's badges and poll-slot line on match and event cards. Post a Match:
  `mobile/src/components/existing-fits-hint.tsx`, and new posts call `announceNewGames`
  (the phone's only browser-side game insert; Book a Pitch goes through
  `/api/book/pitch`, which notifies itself). Friendlies are still held off on `mobile`,
  so for now the phone's block shows events only.
- Back: every phone back button already went to the previous screen and the screen
  underneath keeps its tab, so the web bug didn't exist here. They now use
  `mobile/src/go-back.ts`, which falls back to Home when there is no screen behind (the
  app opened by a link straight onto a screen) instead of doing nothing.
- Checked: phone `tsc`, `expo lint`, Android `expo export`. **Not run on a device.**
  Needs an OTA to reach phones; the alerts work only once `main` is deployed (the
  route is on the web server).

## Earlier — 2026-12-13, Claude Code: back arrows return to the previous screen

Pushed 14 Dec (see above).

- Bug: Transfer Market's back arrow went to `/my-team` (opens on Manage Match). Same
  pattern on ~20 screens; `router.back()` screens left the app when opened fresh.
  Fixed with `lib/back-navigation.ts` + `components/BackNavigationTracker.tsx` (rule in
  CLAUDE.md → Conventions → Back goes back). Fallbacks kept as each arrow's href; Transfer
  Market and Squad now fall back to `/my-team?tab=members`.
- Tabs moved into the URL with `lib/url-tab.ts` (list in CLAUDE.md), so going back lands on
  the tab you left. My Team's own replaceState passed `null` as history state; it (and
  Team finance's) now keeps Next's state.
- Not changed: auth pages' forgot/reset links, venue portal tabs (nothing navigates away
  from them), the pitches map/list toggle, "Back to …" links on error states.
- Checked: `tsc`, lint (no new warnings), `npm run build`, and the back-stack logic run
  against simulated journeys (fresh tab from a notification, Home → My Team → Transfer →
  back → back, refresh). **Not clicked through in a browser** (needs a signed-in session).
- Phone: not affected — expo-router has its own stack. Nothing to port.

## Earlier — 2026-12-12, Claude Code: games that fit the availability poll

Pushed and deployed 14 Dec (8e64efb).

- Ranks open match posts and events against the team's live availability poll by time
  (exact / close / near) and text location; a "Fits your availability" section tops Home's
  feed; Post a Match lists existing fits; leaders get a bell notification when a new post or
  event fits their poll. Design and rules in CLAUDE.md.
- New: `lib/availability-match.ts`, `lib/availability-alerts-server.ts`,
  `app/api/availability/alerts/route.ts`, `components/ExistingFitsHint.tsx`. Changed:
  `GameFeed`, `lib/game-feed.ts`, the six creation paths (`/play/create`,
  `/play/create-tournament`, `/admin/create`, venue calendar, `/api/book/pitch`,
  `/api/book/post`).
- Checked: `tsc`, lint (no new warnings), `npm run build`; the scoring module run against
  hand-made polls/games (legacy dates, 12h times, past and zero-yes dates, tiers, location
  scores, ranking). **Not run in a browser and no notification written** — the database is
  live, and reading it from here was refused, so the real poll data was not inspected.
- No SQL migration: it uses `notifications` (open insert, written on the service key here)
  and existing columns.
- Open: location is word/postcode matching, not distance (geocoding team locations would
  fix it); a poll created after a game is posted raises no alert; `/?game=<id>` doesn't
  scroll Home to the post.

## Earlier — 2026-12-12 (overnight), Claude Code: phone Google sign-in, venue e2e

**Pushed 12 Dec** (user added the redirect URL): `main` 7ba4e59 (also carries
the 10 Dec commits, incl. the friendly refund fix), `mobile` 780e533. Android
OTA on `production`, runtime 0.2.0, group d62c0f4c (bundle checked: both API
URLs, pk_test + pk_live, the Google screens). **`mobile` holds friendlies off
on the phone** (780e533, `lib/launch-scope.ts`), because main's ee6959f
switched them on but the phone's checks are still on `mobile-friendlies`:
set that line back to `true` when merging it.

- **Phone Google sign-in** (b6f176a on `mobile`): Continue with Google on
  Sign in / Create an account, Connect Google on Profile. System sign-in
  browser → `uniter://auth/callback` → `setSession`. Checked: phone `tsc`,
  `expo lint`, Android `expo export`. **Not run on a device**, and it can't
  work until `uniter://auth/callback` is added to Supabase → Auth → URL
  Configuration → Redirect URLs (couldn't check that list from here; the
  state is opaque now). Then OTA. iOS App Store will also need Sign in with
  Apple (guideline 4.8), which needs a new build. `docs/GOOGLE_SIGN_IN.md`.
- **Venue e2e** (local :3001, Stripe test keys, live DB; scripts and
  screenshots in `C:\Users\jay1c\uniter-e2e-2026-12-12`): register pitch →
  staff verify → payout onboarding session → team-card booking → manual
  booking → venue tournament → player feed → entry by team card. 37/37 after
  fixes. Payout steps used team "Test "'s finished test account as a stand-in
  (Stripe refuses platform-filled test accounts, and onboarding has a
  CAPTCHA); the venue's row was restored. All test rows deleted
  (`cleanup.mjs`, scoped to the two test pitches).
- **Fixed (fc0f144):** the venue calendar wrote manual bookings and event
  blocks on top of a paid Uniter booking; an event buy-in's
  `venue_transfers` row lacked `open_match_id`, so Reports couldn't title it.
- **Found, not fixed (policy calls for the user):** venue Cancel Booking on
  a card-paid Uniter booking refunds nothing and tells nobody; cancelling an
  event's block leaves the event live with entries; venues can't cancel
  their own event with refunds (take-down is staff-only); a venue can flip a
  Stripe-paid booking to Unpaid; no admin screen to verify pitches. Venue
  events are hidden on the phone by v1 scope (by design).

## Earlier — 2026-12-10 (overnight), Claude Code: friendlies tested, fixed, on the phone

**Nothing pushed, nothing deployed, no OTA.** Commits: `main` 1b42618, 3f6b86a,
ee6959f (+ this handoff / `docs/VENUE_INTEGRATION.md`); phone work on a new
branch **`mobile-friendlies`** (worktree `C:\Users\jay1c\unitr-mobile-friendlies`,
= `mobile` + `main` + 6a6da26). **Not merged yet, on purpose** (user, 10 Dec):
merge it into `mobile` (`git merge --ff-only mobile-friendlies` in `unitr`, then
remove that worktree) when work on the phone's team-team matching resumes.

- **E2E of both friendly flows** (local server, Stripe test keys, live DB, test
  teams Test / Test2 / [RN-PORT TEST] Opponents, `[TEST]` pitches). Secured:
  A books £40 by team card (direct charge on the venue account), B pays £20
  into A's linked account. Ordinary: on accept each team pays £22.50 to the
  venue. Booking, Team finance rows and venue Reports (under the venue's own
  session) all correct. Scripts and results: `C:\Users\jay1c\uniter-e2e-2026-12-10`.
  **Caveat:** the venue had no test payout account and Stripe's onboarding
  stops headless browsers with a CAPTCHA, so team "Test "'s test account stood
  in as the venue's (restored afterwards). Rerun once the venue's own test
  account (`acct_1UkvtL…`, created by the real route) is finished in preview.
- **Bug found and fixed (1b42618): the challenger was refunded** while the
  match stood. Route and webhook both run `finalizeFriendly`; the second saw
  the first's booking row and called the slot taken. **Live on production**
  for every ordinary friendly until pushed. Verified at query level and by the
  local webhook logging `already`; the preview deployment (old code) still
  refunded in the rerun, because its test-mode Connect webhook gets the same
  events. Push `main` to fix both.
- **Team bank linking (3f6b86a):** leader's name + email prefilled (Stripe's
  questions 15 → 12, measured), hosted link collects only what's due now.
  Rest is Stripe's minimum; Stripe login is forced by the full dashboard.
  Stripe test-mode Connect branding shows "jieunchoi" — set to Uniter in
  Dashboard → Settings → Connect → Branding (check live too).
- **Friendlies in phone v1** (user's request; plan in `docs/LAUNCH_PLAN.md` →
  Friendlies join v1): scope switch (ee6959f); phone (6a6da26) lock-in path to
  `/book`, team card / bank checks on Post a Match, Edit + Take Down on own
  post. Checked: phone `tsc`, eslint, Android `expo export`; post edit and
  take-down exercised against the DB/route as a captain. **Not run on a device.**
  Needs an OTA (JS only) after merging into `mobile`.
- **Venue booking-system sync:** design in `docs/VENUE_INTEGRATION.md`.
- Test data left in the live DB (2 runs × 2 matches, bookings, posts, venue
  Reports rows, test team cards for Test2 and Opponents):
  `node cleanup.mjs` in the e2e folder lists it; `--apply` deletes.
  Old test account `acct_1UbLGG…` (unused) now has transfers inactive — a
  capability request I couldn't undo; nothing references it.
- Other findings, not fixed: venue Reports copy still says money is
  "transferred from Uniter" (it's direct now) and credits the whole friendly
  fee to the posting team; `/api/book/pitch`'s `player_payments` insert never
  lands (table empty); friendly slot check uses exact start time only.

## Earlier — 2026-12-10, Claude Code: preview mode is set up

- Vercel project `unitr-preview` (same repo, Production branch `main`, domain
  exactly `unitr-preview.vercel.app`) with test keys, `UNITR_PREVIEW=1`,
  `PREVIEW_TESTERS`, and both test-mode webhook secrets. `/api/preview/access`
  answers; the amber pill shows; the Your-account webhook rejects a bad
  signature (so its secret is set). User confirmed test payments work on the web.
- **Stale test account**: team "Test" had a 13 Nov test-mode Express account
  (transfers only, no `card_payments`), so preview sat on "Stripe is checking"
  forever. Deleted its `livemode = false` row in `team_finance_accounts` (user
  approved); relinking made a new Accounts v2 account. It was the only test row.
- Phone: no new OTA needed — group ce243d48 (9 Dec 21:02 UTC) carries both API
  URLs and the test key (checked in the exported bundle). Waiting on the user
  to try Profile → Preview mode, and whether the card/bank "unlinked" report
  recurs now the cache fix is live.

## Earlier — 2026-12-09, Claude Code: Team finance shows payments live

- User paid a £1 request to themselves (live, 20:27 UTC); the screen kept
  "Pay" and the £30 balance. **The payment was recorded** — Stripe intent
  `pi_3UkrSJ…` succeeded on the team's account and the member row reads paid
  17s later. **Real cause: Next's data cache** — `/api/finance/dashboard`
  is GET-only, so its Supabase reads were cached on Vercel indefinitely
  (`force-dynamic` doesn't opt route handlers out in 14.2.5); calling it as
  the captain returned paid 0 / £30 while the database said paid / £31.
  Almost certainly also the 2 Dec "request missing" and "card / bank shown
  unlinked for days" reports. Fix: `lib/no-store-fetch.ts` on
  `adminSupabase` and `verifiedUser`, `fetchCache = "force-no-store"` on
  the four GET-only routes (CLAUDE.md → Conventions). Also (both apps): a
  payment shows at once, the screen waits for the server to agree, and Team
  finance polls every 15s while open (CLAUDE.md → Linked finance).
- **Cache fix deployed 10 Dec** (dddcf03): the live dashboard, called as the captain, went from £30 / unpaid to £31 / paid as the deploy landed.
- `main` dc72271 (web + `lib/team-finance.ts`), `mobile` 2de9ae8 (phone,
  JS only). Both pushed 9 Dec; Android OTA on `production` (runtime 0.2.0, group ce243d48), which also carries mobile 7709c75 (friendlies / entries on the payee account, build line on Profile).
- Checked: web `tsc`, eslint on the touched files; phone `tsc`, `expo lint`;
  the helper against a sample dashboard. **Not run: a real payment on either
  app after the change.**

## Earlier — 2026-12-02 (later), Claude Code: everything by team card

- **Friendlies** (`/api/challenges/accept`, `lib/friendly-server.ts`, client
  `lib/friendly.ts`, web `ChallengePanel`, phone `challenge-sheet`): each team
  pays its half with its team card, direct to the venue (secured post: to the
  posting team's linked account). Challenger pays first (bank approval on the
  payee's account), then the match is written and the poster charged
  off-session; refunded if it can't stand. Webhook finishes it too.
- **Event entries**: `/api/tournaments/join` is team card only, for every
  host; a venue's or team's event is a direct charge on the host's account
  (`entryPayee`), finish and refunds on that account. Credit path removed.
- `chargeTeamCard` (`lib/team-card-server.ts`) is the one team payment;
  `/api/book/pitch` uses it. Settle match fees reads `matchSpend` for friendlies.
- **Venue bug**: `supabase_venue_payout_accounts.sql` backfilled a TEST
  account as live, so the venue could never link. `forgetVenueAccount` drops
  such a row on the next status check / link (keeps it as the test one).
- **Card / bank shown as unlinked on the user's phone after a restart — not
  reproduced.** Live DB and Stripe hold both (card ••2889 saved 01:44 and again
  17:47; account ready), and the server code returns them for the captain.
  Phone Profile now shows `Uniter 0.2.0 · update <time>` (`build-info.tsx`) to
  check which bundle a device runs. Ask for that line and a screenshot.
- Not tested end to end with real cards: friendlies and venue/team entries.

## 2026-12-02, Claude Code: venue payouts, preview mode, finance fixes

- **Team finance**: the linked bank account is a row (bank ••last4) opening its
  details (`/api/finance/account` action `details`); ticks in a request's sheet
  show at once (`afterAction`); a greyed Pay button says why. Both apps.
- **Venues**: Settings → Payouts is `components/VenuePayoutPanel.tsx`, same
  shape. Card bookings are direct charges on the venue's account
  (`/api/book/pitch`, web `BookPitchPanel`, phone `book-pitch-sheet`), paid by
  the payer's card or the team card — team credit is gone from booking, and
  `/play/create-tournament` pays its block with the team card. Uniter's own
  events are always entered by team card, refunded to it on take-down / kick. Accounts per mode in `venue_payout_accounts` —
  **the user must run `supabase_venue_payout_accounts.sql`**.
- **Preview mode**: `CLAUDE.md` → Preview mode, setup in `docs/PREVIEW_MODE.md`
  (a second Vercel project, test webhooks, `UNITR_PREVIEW` / `PREVIEW_TESTERS`).
  Phone switch on Profile; needs the preview env vars at `eas update`.
- Not verified on a device: the user reported a test request missing from the
  dashboard and errors when ticking; the phone may have been on an old update.
  Ask for the exact error if it recurs.
- (Superseded above: event entries are direct charges now.)

## 2026-11-28, Claude Code: the phone drops team credit

User: "we're not going to be using team credits anymore — implement the new
payment system on the phone". Committed on `mobile` (not pushed, no build, no
OTA); the shared part cherry-picked to `main` (not pushed).

- **Phone is linked-finance only**: `lib/finance-mode.native.ts` is `true`.
  Gone from the phone: Top Up and the credit balance on Home, `pay-sheet.tsx`
  (credit dues), `settle.tsx` (credit Settle Payments — replaced by Team
  finance → Settle match fees), the credit branch of the entry sheet, the
  joining-fee writers in Team Settings / Register Team, credit wording in
  Delete account. `top-up-sheet.tsx` stays only for Challenge and Book a
  Pitch, which still spend credit on the server and are off in v1.
- **Screenshot on a payment request** from the photo library
  (`expo-image-picker`). Native: **app version bumped 0.1.0 → 0.2.0**, so it
  needs an EAS build, not an OTA. Android's storage permissions are blocked
  (system photo picker). `NewRequest.image` in `lib/team-finance.ts` also
  takes `{ uri, name, type }`.
- **Shared (`main`)**: `/api/tournaments/join` on credit now refuses a
  `quote` / `paymentIntentId` call (409, nothing charged) — so a linked phone
  against a credit server can't debit credit unseen. Privacy policy gains a
  screenshots line (it said the apps never collect photos).
- **Release order changed** — `docs/PAYMENT_PIVOT.md` → Switching on: run the
  SQL; hide/rebuild web pitch booking + friendlies and update terms/privacy for
  linked finance; set `NEXT_PUBLIC_FINANCE_MODE=linked` in Vercel; then build
  and ship phone 0.2.0. Old 0.1.0 tester phones break against a linked server
  until they update.
- Checked: phone `tsc`, `expo lint`, Android `expo export`, `expo config`
  (photo-library string present, storage permissions listed then blocked);
  web `tsc` shows only the three pre-existing `@stripe/connect-js` errors in
  this folder. **Not run: anything on a device, any picker, upload, payment
  or entry; `npm run build`.**

## Earlier — 2026-11-19, Claude Code: the team card

`main` (pushed) and `mobile` (committed, not pushed, no OTA). Behind the
finance switch, still off.

- User decided (19 Nov): a leader saves a **team card**, entries are paid with
  it, refunds go back to it; the fee applies to entries. Built on both apps —
  CLAUDE.md → Linked finance; `docs/PAYMENT_PIVOT.md`.
- **User must run `supabase_team_card.sql`** (additive, server-only table)
  before trying it; without it Team finance says so and entries refuse.
- Checked: web `tsc`, lint on the touched files, pages compile on the dev
  server, the new route refuses an unsigned call; phone `tsc`, `expo lint`,
  an Android `expo export` with the switch on. **Not run: saving a card,
  paying an entry, a bank approval, a refund — nothing signed in, nothing on
  a device.**
- Known edge: a team card saved through a 3D Secure challenge that loses the
  tab leaves a pending "card" entry the resume banner tries to save to the
  leader's own profile; the server refuses it (wrong customer), so the banner
  shows an error. Re-adding the card fixes it.

## Earlier — 2026-11-16 (later), Claude Code: phone port, event entry by card

`main` and `mobile`, committed. Everything below is behind the finance switch,
which is still **off** everywhere.

- **Phone port done** (`mobile`): the four fixes (dial Done, join requests on
  Notifications + Members badge, team name, notification links) and Team
  Finance (`finance.tsx`, `finance-sheets.tsx`) — see `mobile/PORTED.md`.
  Shared additions: `lib/finance-mode.native.ts` (`EXPO_PUBLIC_FINANCE_MODE`),
  `authedPostForm` in `authed-fetch.native.ts`, `/api/finance/app-return`.
- **Pivot step 2, event entry** (`main` → `mobile`): entering an event is paid
  by card on linked finance, and take-down / kick-team refund to that card.
  `lib/event-entry-server.ts`; CLAUDE.md → Linked finance. No new SQL.
- Decisions (both answered 19 Nov — see Latest): a saved team card pays;
  the fee applies to entries.
- **Switch-on order** (nothing done yet): OTA the phone update with
  `EXPO_PUBLIC_FINANCE_MODE` still unset → set `NEXT_PUBLIC_FINANCE_MODE=linked`
  in Vercel and `EXPO_PUBLIC_FINANCE_MODE=linked` in `mobile/eas.json`, then a
  second OTA. An older phone build treats the join route's "now pay" answer as
  "entered", so the first OTA must be out before the server switch.
- **Before the switch can go on at all:** pitch booking and friendlies still
  spend credit (web only — the phone's v1 scope hides them); the terms and
  privacy policy still describe credit; `/admin/finance` and
  `lib/event-revenue.ts` read the credit ledger, so card entries don't show
  there; the Stripe webhook needs nothing new.
- Checked: web `tsc`, lint (four pre-existing warnings), touched pages
  compile on the dev server, `/api/finance/app-return` refuses a non-app link;
  phone `tsc`, `expo lint`, an iOS `expo export` with the switch on.
  **Not run: `npm run build`; any signed-in flow; any payment, entry or
  refund; nothing on a device.** The entry and refund paths are reasoned,
  not observed — try one of each in test mode before trusting them.

## Earlier — 2026-11-16, Claude Code: four fixes, pivot step 1 committed

On `main`, committed and pushed together with the payment-pivot work below
(the switch is still off in production).

- **Time dial:** Done now picks the time the dial is showing (an empty field
  opened on 9 AM but Done left it empty).
- **Join requests:** answered from the notification bell (Approve / Decline
  per row); the Join Requests row, and Home's strip, open My Team → Members →
  **Requests** (new sub-tab; the list above the tabs is gone, the Members icon
  carries the count). `lib/join-requests.ts` is the shared list/answer code.
- **Notification links:** `lib/notification-links.ts` (`notificationHref`)
  decides where a feed notification goes; Pay Your Share opens Team finance,
  or Home on credit.
- **My Team** shows the team's name (and location · level · formats) at the top.
- **Venue Settings:** every tab now reports a failed save instead of showing
  "Saved". Save Schedule was writing to `pitch_availability`, which does not
  exist on the live database — **the user must run `supabase_venue_hours.sql`**
  (new; owner-only writes, seeds nothing). Holiday closures
  (`pitches.blocked_dates`) are now read by `lib/pitch-day.ts`, so they close
  those hours for booking.
- The user's "make it possible to save changes in settings page" was read as
  the venue portal's Settings. Team Settings' save was read through and looks
  sound, but **was not exercised** — ask which page if it still fails.
- Checked: `tsc`, lint (the four pre-existing warnings), and every touched
  page compiles on the running dev server. **`npm run build` not run** (the
  user's dev server holds `.next`); no signed-in flow was clicked through.
- 16 Nov: user confirmed the venue payout link (embedded onboarding) works.

## Earlier — 2026-11-10 (later), Claude Code: payment pivot, step 1 built

On `main`, **uncommitted, not pushed, SQL not run.**

- User decided to replace team credit with a Spond-style model: a linked team
  bank account (Stripe Connect), a team card, and payment requests, so Uniter
  holds no money. **`docs/PAYMENT_PIVOT.md`** holds the model, the decisions,
  what is built, how to try it, the known gaps and the open questions.
  **Store release now comes after the pivot** (`docs/LAUNCH_PLAN.md`
  rewritten, new item 0).
- **Built behind a switch that is off** (`lib/finance-mode.ts`,
  `NEXT_PUBLIC_FINANCE_MODE=linked`): Team Finance — payment requests, the
  joining fee and match fees as requests, card payment into the team's linked
  Stripe account, payment status, the dashboard filter, a tracked balance with
  Set balance. `CLAUDE.md` → Linked finance. With the switch off the app is as
  it was.
- **New SQL `supabase_team_finance.sql`** — additive, safe on the live
  database, **not run**.
- Shared code touched with the switch off: `SettlePaymentsModal` now gets its
  roster from `lib/settle-payments.ts`; the webhook has two new branches that
  only fire for `payment_request` intents.
- Checked: `tsc`, lint (the four pre-existing warnings), `npm run build`; on a
  local server with the switch on, every `/api/finance/*` route refuses an
  unsigned call and `/my-team/finance` and Home render. **Not checked: any
  signed-in flow** — the tables don't exist until the SQL is run, so no
  request has been created, paid or ticked, no bank account linked, and the
  webhook branches have never fired.
- **Next:** user runs the SQL and tries it locally (steps in
  `docs/PAYMENT_PIVOT.md`); then step 2, team card for pitches and events.
  Do not set the switch in Vercel before that.
- 11 Nov: the user ran `supabase_team_finance.sql` (check-migrations: 7/7
  objects) and tried Team finance locally. Fee kept at 1.5% + 20p for now.
  Link bank account failed: the Stripe account has not signed up for Connect
  (Stripe: "You can only create new accounts if you've signed up for
  Connect"), in test mode at least. Dashboard step for the user; the route
  now says so instead of "Couldn't reach Stripe". 12 Nov: Connect switched
  on; Stripe then refused with "Stripe no longer recommends Accounts v1" — the
  user must enable Accounts v1 support under Settings → Developers → API
  policies (per mode). Migrating team and venue accounts to v2 is a later job.
- 14 Nov: linking the bank account now happens inside Uniter — Stripe's
  embedded onboarding in a sheet (`components/ConnectOnboardingSheet.tsx`,
  action `session`), hosted page as fallback. The venue portal's payout
  account uses the same sheet (`/api/connect/create-venue-account` with
  `embedded: true`); not yet tried in a browser either. New deps `@stripe/connect-js` and
  `@stripe/react-connect-js` pinned at 3.5.0. A test-mode account session for
  the Test team's account was created successfully; the sheet itself is not
  yet tried in a browser, and `npm run build` was not run (the dev server was
  using `.next`). **Phone:** the embedded component is web-only — the port
  needs a WebView or Stripe's hosted page.
- 13 Nov: the joining fee works end to end for a member (nmplayer).
- 13 Nov: Link bank account works in test mode (Test team, account ready).
  The page briefly showed it unlinked; loads now ignore out-of-date answers.
  Added **Exempt the captain** to the joining fee — needs
  `supabase_team_finance_captain_exempt.sql` run (not yet). Untested signed in.
- Decided 11 Nov: if the posting team's card fails when a friendly is
  accepted, the match waits for that captain to pay, with a deadline, then
  falls through. Step 2 starts with event entry by team card.
- Live credit balances on 10 Nov: Regent Legend FC £2.00 (refunded in person
  by the user — ignore), 72s fc £0, Young Boys FC £0. The five other teams
  holding credit (Test, Nomoney, Ballers United, Test2,
  `[RN-PORT TEST] Opponents`) are test teams (user, 11 Nov) — no real team
  has credit to refund.

## Earlier — 2026-11-10, Claude Code: legal details, phone money fixes

Both branches, committed locally, **not pushed, no OTA, no build.**

- **Legal** (`main`): `lib/legal.ts` filled — Jaewon Choi (personal), London
  SW17 0HF, unitrteam@gmail.com (user's choice). **Accounts are 18+**: the
  under-18 parental wording is gone from both documents, `under-18` left
  `AGE_GROUPS` (old rows show the raw key), and the sign-up line on both apps
  asks people to confirm 18+. Play target audience must be 18+.
- **Stripe:** user confirmed `charge.dispute.created` / `.closed` are on the
  live webhook.
- **Settle Payments** (`main` → `mobile`): the web's friendly-fixture loader
  moved unchanged to `lib/settle-payments.ts` (`loadMatchFixtures`,
  `sortSettleFixtures`). The phone's `settle.tsx` now lists friendlies too —
  it only ever listed tournament entries, which is why past friendlies
  couldn't be settled.
- **Top Up on the phone** (`mobile`): `TEST_TOP_UP = __DEV__` →
  `TOP_UP = true` (user, 10 Nov). The launch plan's "no free-amount top up"
  line is updated; mention real-world events in the review notes.
- **Create menu** (`mobile`): a column under the + with labels beside each
  circle, replacing the arc whose label pills overlapped.
- Checked: web `tsc`, lint (pre-existing warnings only); phone `tsc`,
  `expo lint`. **Not run on a device or in a browser.**
- Still greyed on the phone: Payment Status (marking who has paid), and the
  credit log behind the balance pill. Both web-only.
- **Pushed `main` (b37877f) 10 Nov; Vercel live** — /privacy shows the new
  operator and email, /terms returns 200. User is running the OTA (android +
  ios) and the `production-apk` build themselves.

## Earlier — 2026-10-26, Claude Code: phone-only scope, handover, account deletion

Both branches; nothing awaiting a port. **Committed locally, not pushed.**

- **v1 scope is phone-only** (user, 26 Oct: "don't hide anything on the web").
  The 25 Oct web hiding and every server refusal are reverted — web `app/` and
  `components/` match a742403 apart from the additions below.
  `lib/launch-scope.ts` now reads `lib/app-scope.ts` ("full") /
  `lib/app-scope.native.ts` ("v1", picked by Metro). The phone screens from
  25 Oct are unchanged (`mobile/PORTED.md`). The launch plan notes what this
  means for the legal framing of team credit.
- **Hand over the team** — Team Settings → co-captain row → Make captain, web
  and phone (`lib/hand-over-team.ts`, `/api/team/hand-over`,
  `hand_over_team` SQL). Old captain stays as a player.
- **Delete account** — foot of Profile, web and phone
  (`lib/delete-account.ts`, `/api/account/delete`). Captains refused until
  they hand over (user's decision); venue/admin refused. Anonymise +
  soft-delete; see CLAUDE.md "Deleting an account". Leave team's tidy-up moved
  to `lib/membership-cleanup.ts` (`leaveTeam` unchanged in shape).
- **Non-binary** gender answer (from 25 Oct) stands.
- **User must run**, before deploying: `supabase_gender_non_binary.sql` and
  `supabase_account_deletion.sql`.
- Checked: web `tsc`, lint (four pre-existing warnings), `npm run build`;
  phone `tsc`, `expo lint`. Not run: either SQL file, any handover or
  deletion against a real database, a browser, a device.
- **Captain alone in their team** (user, later 26 Oct): deleting the account
  closes the team (`teams.closed_at`, hidden by the teams read policy in
  `supabase_account_deletion.sql`; credit forfeited; refused while it has an
  event, post or match ahead). `lib/delete-account.ts` now exports
  `checkAccountDeletion` / `accountDeletionCheck` (replacing
  `accountDeletionBlock` / `deletionBlockReason`).
- **Security fixes (launch plan item 4)** — `supabase_launch_security.sql`
  (not run), `lib/own-card.ts`, `lib/rate-limit.ts`, `lib/credit-cap.ts`,
  dispute cases in the webhook. Every client read of card columns now goes
  through `loadOwnCard`; client `select("*")` on profiles removed (web
  create-team page, `lib/viewer-gender.ts`, phone `create-team.tsx`).
  **Order:** deploy web → OTA → run the SQL → enable `charge.dispute.created`
  and `charge.dispute.closed` on the Stripe webhook endpoint.
- **Shipped (27–28 Oct):** user published the OTA (Android + iOS) and ran
  `supabase_launch_security.sql`; production EAS env already has the live
  Stripe key. Still to check: the two dispute events on the live Stripe webhook.
- **Privacy policy + terms drafted (28 Oct)** — `app/privacy`, `app/terms`,
  `lib/legal.ts`, links on both apps. Committed on `main` and `mobile`, **not
  pushed and no OTA**: fill the placeholders in `lib/legal.ts` first, then push
  `main` and publish an OTA (the phone links open the live pages). Minimum age
  drafted as 13, under-18s need a parent's permission to pay — user to confirm.
- Play Console account is **personal**: production needs a 12-tester, 14-day
  closed test first. Order when ready: run both SQL
  files → push `main` (the phone calls the new routes on the live server) →
  publish the OTA from `mobile/` (`--platform android` / `--platform ios`,
  LAUNCH_PLAN item 9).

## Earlier — 2026-10-23: launch plan for the first store release

User decided the v1 store scope: Uniter-hosted events only; team credit stays,
spent only on those events, non-refundable. Written up in `docs/LAUNCH_PLAN.md`
(pointer added at the top of `CLAUDE.md`). Plan only — none of its "Before
submitting" items were started this session. Next step is item 1, the server-side
scope switch (`lib/launch-scope.ts`).

## Earlier — 2026-10-22, Claude Code on `main`: credit is non-refundable

User decision: team credit top-ups are not refundable to individual players.
- `/api/credit/refund` is admin-only (captains get a plain refusal); the web's
  "Refund leftover credit to players' cards" button and `CashOutModal` are gone.
  The credit log shows the non-refundable line in its place.
- `TopUpModal` and `DuesTopUpModal` show the same line above the card form.
- Untouched: the webhook still reverses credit when staff refund a payment in the
  Stripe dashboard, and event take-down / kick-team still return buy-ins to team
  **credit** (not to cards).
- `tsc` clean, lint unchanged (four pre-existing warnings). Not exercised in a browser.
- Not done: terms/T&Cs to state the same — there are none yet.

## Earlier — 2026-10-20, Claude Code on `main`: card + credit lock-down

From a review of payments ahead of App Store / Play Store submission. Three
holes, all reachable with the public anon key:

- **Charging a stranger's saved card.** `profiles` (card columns included) is
  world-readable and players could write their own card columns, so copying
  someone's `cus_`/`pm_` onto your profile let `/api/settle-match` or
  `/api/book/pitch` (`saved_card`) charge them off-session. Now
  `/api/payment-method` and `/api/payment-intent-method` (GET → POST) write
  the card after checking with Stripe it is on the caller's own customer;
  `lib/save-card.ts` no longer writes the profile; the SQL trigger refuses a
  client write that *sets* a card column (clearing is still allowed, so Remove
  card works unchanged).
- **Credit with no money behind it.** `record_cash_credit` (any leader, any
  amount) and `reimburse_team` (never revoked — anyone, any team) both added to
  balances that then paid venues and refunded cards for real. Both are now
  service-role only. Nothing in the UI called the first (`markDuePaid` in
  `TeamCreditsBar` was dead code and is removed; "Mark paid" was already
  bookkeeping only); the second's only caller is `/api/tournaments/join`.
- **`/api/settle-match`** credited `sharePence` from the body, which could
  exceed the charge. It now credits `amountPence − feePence`.

**User must:** deploy, merge into `mobile`, then run
`supabase_card_and_credit_lockdown.sql` and work its verification block —
including the two queries that show whether anyone already copied a card or
holds unbacked credit.

### Validation
`tsc --noEmit` clean; `npm run lint` shows only the four pre-existing
`exhaustive-deps` warnings. Not run: the SQL, the mobile type-check, or any
card save / payment in a browser or on a phone.

### Known-remaining (from the same review)
- `team_members` still `for all using (true)`: anyone can add themselves to
  any squad as approved, or edit/delete others' rows (money columns and the
  co-captain flag are guarded).
- Ledger tables, `team_card_contributions` and the card brand/last4 are
  world-readable — a privacy-label problem for store submission.
- `/api/settle-match` credits any `teamId` without a membership check (real
  money in, so no loss, but it is a team-to-team path).
- No account deletion, privacy policy or terms in either app; no
  `charge.dispute.*` handling; no rate limiting; no top-up ceiling.

## Latest completed work — 2026-10-18, Claude Code: My Team top of page

Web and phone together (`main` + `mobile`), so nothing is awaiting a port.

The "My Team" title and the team card
(Invite Players / Team Settings / Post Announcement / Team Chat) are gone for
team members; the icon row now leads with a + "Create" radial menu
(`components/my-team/CaptainActionMenu.tsx`): Training · Announcement · Task
· Invite link over a blurred backdrop. Announcement and Invite link (copies
`/join/<code>`, falls back to Team Settings) are live; Training and Task show
"soon" (no standalone feature yet). A Settings icon ends the row, which now
scrolls sideways. Greyed for players; player view TBD.

On the phone (`captain-action-menu.tsx`) the backdrop dims rather than blurs and the copy uses core `Clipboard`: no new native modules, because the app ships OTA updates to installed builds. Add `expo-blur` at the next EAS build if wanted.

## Earlier — 2026-10-18, Claude Code on `main`: venue portal

User asked (18 Oct) for a sidebar with three sections, a
calendar per pitch modelled on a reference screenshot (solid coloured blocks with
gaps), the Day/Week toggle kept, and the player app's green as the venue accent.

- **Sidebar** (`app/venue/layout.tsx`): Calendar (one item per pitch) · Manage
  matches (Bookings, Progress) · Manage venue (Customers, Reports, Settings);
  Academy and Store left below, ungrouped. On the mobile icon rail, pitches are
  numbered and sections separated by rules.
- **Calendar** moved to `app/venue/calendar/[pitchId]/page.tsx`; columns are
  days, not pitches. `/venue/calendar` now redirects to the first pitch (login,
  invite page, BottomNav and `register-profile` still link there). Light theme,
  solid category colours, "now" line, weekend-coloured day headers, the colour
  key always shows all five kinds. Modals restyled light (the "New booking"
  title was unreadable on the old dark sheet); ViewBookingModal moved to
  `z-[60]` per the z-index floor. Booker names are now one batched query.
- **Venue-wide colour sweep:** `bg-accent text-black` → `text-white`,
  `#00E676` → `#008000`, `bg-[#141414]` sheets → `bg-surface` across
  `app/venue/*`.
- **`.venue-shell`** (globals.css) cancels the root `.pb-nav` inside the venue
  portal, removing the empty band under every venue page; `.h-venue-pane` is
  now `100dvh`.
- **Checked:** `tsc`, lint (pre-existing warnings only, none in venue files),
  `npm run build`. Rendered in headless Chromium against a **mocked** session
  and mocked Supabase responses (week, day, both modals, 390 px phone width);
  document height equals the viewport. **Not checked with a real venue
  account** or by creating a real booking.
- Not done: other venue pages (Bookings, Settings…) only got the colour sweep,
  not a layout redesign; the Add Booking date is still a native date input.

## Earlier — 2026-10-07, Claude Code on `main`: men's and women's

**Status (later on 7 Oct):** the user ran `supabase_gender_categories.sql`
(success), `main` was pushed (`169d615`) and the user checked the live site.
The phone port is done on `mobile` (see `mobile/PORTED.md`): feed, Fill In,
Transfer Market, find-a-team, Register Team, Team Settings, the tournament
page's Enter, and the one-time question. One shared change came with it —
`saveOwnGender` now notifies every `useViewerGender`, so the phone's feeds
move onto a fresh answer without the reload the web does. Phone checked with
`tsc`, `expo lint` and an iOS `expo export`; **not yet tried on a device.**

The next event is a women's tournament; until now everything was implicitly
men's. Decisions (user, 7 Oct): `profiles.gender` is male / female / prefer
not to say; teams and games are **male or female only** — mixed will be the
individual-spot social games, not built yet; only a team of an event's
category can enter it, accept its post or host it; a team can only post its
own category; male users and male teams' members see male games by default
(women likewise); players with no answer are asked.

- **`supabase_gender_categories.sql`** (`0dad724`) — **not yet run.** Adds
  `gender_category` to `teams`, `match_posts`, `ringer_requests`,
  `open_matches`, backfills (all 10 live teams → male; the past Uniter
  Tournament → male), and enforces the rules with triggers. Safe to run
  before the app deploys: rows written by old code get their category filled
  in. Tested only in an in-memory Postgres (PGlite) against stub tables —
  every rule and a re-run behaved; the real check is the SQL editor.
- **App:** `lib/gender.ts` (pure rules + labels), `lib/viewer-gender.ts`
  (default view, the hook, saving the prompt's answer), `lib/gender-entry.ts`
  (route checks), `components/GenderControls.tsx`,
  `components/GenderPrompt.tsx`. Wired into GameFeed, RingerFeed, TeamsPanel,
  the Transfer Market, Register Team, Team Settings, `/admin/create`
  (required choice), the venue calendar, and `/api/tournaments/join`,
  `/api/challenges/accept`, `/api/ringer/create-intent` (refuse before any
  money moves).
- **Checked:** `tsc`, lint (pre-existing warnings only), `npm run build`.
  **Not checked in a browser** — until the migration is applied the live
  database can't show the new behaviour. After running it: create a women's
  event at `/admin/create`, confirm a male team sees it only under All with
  "Women's teams only", and that the prompt appears for an account with no
  gender.
- Not done: `/search` doesn't filter by gender; nothing stops a player
  joining a squad of the other category (the rules gate teams, not people).

## Earlier — 2026-09-30 (day), Claude Code: port continued, shared fixes

Two folders now — see AGENTS.md "Two folders, two branches". Codex works in
`unitr-main` on `main`; Claude Code in `unitr` on `mobile`.

**Shared fixes that landed on `main` (all build-checked):**

- **Date and time pickers open centred** over a scrim (`d65f830`), everywhere
  `DatePicker` / `TimePicker` are used; the dial gained a Done button.
- **Stripe test mode no longer touches live customer ids** (`d1a27c0`). Local
  development runs test keys against the live database, whose saved customers
  are all live ones — every local payment failed "Payment setup failed", and
  saving a card locally would have overwritten a real player's. Under
  `sk_test_`, `ensureStripeCustomer` uses its own test customers by
  `metadata.playerId`; `lib/stripe-mode.ts` stops clients writing card details
  or offering Save this card. Live mode unchanged.
- **Submit result moved to `lib/submit-result.ts`** (`7f299ad`) — the web page
  calls it, behaviour unchanged; the phone uses the same file.
- **`supabase_match_result_deletes.sql`** (`1ab5673`, **run by the user
  30 Sep**): `match_results` / `match_result_players` had no DELETE policy, so
  re-submitting a result and clearing a score conflict silently did nothing on
  the web. Verified as a captain on a test fixture before the fix.

- **Accepting a match post runs on the server** (`/api/challenges/accept`,
  `bfffd02`) and **`supabase_challenge_lockdown.sql`** locks the five ledger
  functions to the service role. They had been callable by anyone with the
  anon key, no session needed (verified) — `reimburse_secured_pitch` could move
  any team's credit into another's. The route was tested on the live database
  with a 2p post (strangers/players refused, exactly 1p per team, no double
  charge) and cleaned up. `ChallengePanel` calls it; UI unchanged. **If you
  change the accept flow, change the route, not the panel.**

**Phone (`mobile` only):** captain Home's Availability Poll opens a sheet like
the web; poll form laid out like the web's; a testing-only "+ Top Up"
(`__DEV__`, never in a store build — decide before submission); Manage Match
and Submit Result for friendlies; `mobile/scripts/friendly-test-fixture.mjs`
seeds a £0 friendly for NMcaptain's Test team (`undo` removes it).

**Local payments testing:** the Stripe CLI must forward the **UNITR** test
account (`stripe listen --api-key <sk_test> --forward-to
localhost:3000/api/webhooks/stripe`) — it was logged into "UnitR sandbox",
so no confirmation ever reached the local server and balances never moved.
The matching `whsec_` is in `.env.development.local`. Two test £1 top-ups for
Ballers United (30 Sep, 15:58 and 16:08) were deliberately never credited.

**Later the same day:** Challenge and Post a Match are ported (see
`mobile/PORTED.md`); `lib/match-post.ts` holds the posts-from-dates rule for
both apps. `supabase_challenge_lockdown.sql` was run twice by the user — the
second, amended version drops every policy on `match_posts` / `challenges` /
`matches` by whatever name and rebuilds them; verified afterwards that a
captain can post only as their own team, and nobody can write a match or a
challenge from a browser. Payments on the phone work the web's way in
testing builds (Top Up; a shortfall opens it pre-filled) behind
`TEST_TOP_UP` — decide before any store submission.

**Test data currently in the live database (remove with each script's `undo`):**

- `node mobile/scripts/test-pitches.mjs` — four `[TEST] …` pitches owned by
  testvenue@gmail.com (visible to real users while seeded). There is no
  `pitch_availability` table on this database (`supabase_venue.sql` not run),
  so every pitch counts as always open.
- `node mobile/scripts/friendly-test-fixture.mjs` — a £0 friendly for
  NMcaptain's "Test " team vs a temporary opponent team (testcaptain@gmail.com)
  and an open £2 post by that opponent to Challenge (`open-post [pounds]`).

**Book a Pitch ported (30 Sep, evening)**, and moved onto a server route,
because the web version trusted the browser for the price: it inserted the
`pitch_bookings` row itself (price and "paid" included), and
`/api/book/pay-credit` and the venue payout both capped against that
client-written figure. **`/api/book/pitch`** now prices from `pitches`,
checks the hour with the shared `lib/pitch-day.ts`, takes the money (team
account / saved card off-session / a PaymentIntent it mints and later
verifies) and writes the booking — plus the secured post for "Lock in a pitch
first". `BookPitchPanel` calls it (UI unchanged); so do the phone's `book.tsx`
and `book-pitch-sheet.tsx`. Checked: web `tsc`, `next build`, lint (one
pre-existing warning); mobile `tsc` + `expo lint`; the route refuses an
unsigned call on the local server. **Not yet run end to end.** It needs a test
booking on a `[TEST]` pitch each way (team account, new card, saved card on a
live key only), plus "Lock in a pitch first" from Post a Match. Each writes a
real `pitch_bookings` row to the live database; cancel it afterwards.

User tested a booking on 1 Oct (landed in Stripe) and it was pushed.

**Booking lock-down, 1 Oct (Claude Code).** Every browser write of a booking's
price or payment moved to the server, then the database was closed behind it:

- `/play/create-tournament` books its block through `/api/book/pitch`
  (`hours`, `tournamentTitle`); `/api/book/pay-credit` deleted.
- "Turn into Match Post" → `/api/book/post`.
- **Challenge priced from the post** — `pitch_options` is poster-written, so
  a post could list a pitch at 1p, or a secured post at £500 with the
  challenger reimbursing half. `/api/challenges/accept` now reads
  `pitches.price_per_hour`, or for a secured post a booking that
  `lib/secured-booking.ts` proves was paid through Uniter. It pays the venue
  itself; the web and phone no longer call `/api/connect/venue-transfer`,
  which is now staff-only.
- **`supabase_pitch_bookings_lockdown.sql` — the user must run it after the
  deploy.** `pitches` and `pitch_bookings` were both `update using (true)`:
  anyone could re-price any pitch or edit any booking. Now bookings are the
  server's or the owning venue's, pitches their owner's (Connect /
  verification / rating columns server-only), and secured posts server-only.
  No open secured posts existed when checked, so nothing to migrate.

Checked: web `tsc`, lint on every touched file, `next build`; mobile `tsc`.
**Not run end to end:** Challenge (ordinary and secured), hosting a
tournament, Turn into Match Post, and the venue calendar's manual booking —
the last is the one the SQL could break if a venue's pitches aren't owned by
its account. The SQL file ends with console checks that should fail.

**Still open:** anyone can register a pitch (`/pitches/register`) and it is
bookable at once. Its bookings pay Uniter, and a payout needs Connect
onboarding, but whether an unverified pitch should be bookable at all is a
product call. `ResumePaymentBanner`'s `booking` kind could now finish an
orphaned booking from the intent's metadata; it still only reports it.

**Next on the port:** store submission (Phase 7) — raise the `TEST_TOP_UP`
decision first.

## Earlier — 2026-09-30, Claude Code: React Native port, Phases 3–5 (overnight)

On the `mobile` branch, while the user slept, on their instruction to carry on
and approve anything non-critical. **Nothing has run on a phone yet.** Read
`mobile/OVERNIGHT_LOG.md` first — it has a summary, every decision taken, and
the one test checklist — then `mobile/PORTED.md` for per-screen status.

**What reached `main` (all build-checked, deployed by Vercel):** shared code
the phone needs, nothing that changes how the web behaves except one:

- Moves of pure data code into `lib/`, each checked identical and re-exported
  from where it came from: `lib/ringer-feed.ts`, `lib/dues.ts`,
  `saveCardFromIntent` → `lib/save-card.ts`, `lib/availability-poll.ts`,
  `lib/settle-payments.ts`, `lib/team-tactics.ts`.
- New files the web doesn't use yet: `lib/authed-fetch.native.ts` (absolute API
  URLs on a phone) and `lib/direct-messages.ts` (the one-to-one message queries
  the web inbox runs inline — the web can move onto it later).
- **The exception:** poll creation moved into `lib/availability-poll.ts`
  (`ea826c8`) and `AvailabilityPollForm` now calls it. Same queries in the same
  order, but not a byte-identical move. It also gained a fallback id generator
  for phones without `crypto.randomUUID`. **Test creating a poll on the web.**

**Flagged, not changed:** the web `/welcome` may bounce a brand-new Google
account between Home and `/welcome` after it finishes — RoleContext only
re-resolves when the user object changes, and nothing changes it. The phone
works around the same thing with `supabase.auth.refreshSession()` after writing
a profile or joining a team. Worth reproducing on the web now that Google
sign-in is live.

**Also noticed:** CLAUDE.md says `payment_collection_status.received` is written
in exactly one place (`markReceived`), but the shared `applyTopUp` (the pay
flow) writes it too. The phone deliberately doesn't add a third writer.

**Local setup this left behind (gitignored):** `.env.development.local` in the
repo root (paste an `sk_test_` key into it), and `mobile/.env` with a
`pk_test_` key and `EXPO_PUBLIC_API_BASE_URL` pointing at this PC. Switch that
back to the Vercel URL when not testing payments.

## Latest completed work — 2026-09-25, Claude Code: the joining fee is the team's current fee

**Needs SQL: `supabase_joining_fee_current.sql`** — run it in the Supabase SQL
editor, after `supabase_joining_fees.sql`, `supabase_captain_joining_fee.sql`
and `supabase_pilot_security.sql` (all three are already applied on the pilot
database). Until it is run, nothing changes: the old snapshot behaviour stands.

**The problem.** The fee was snapshotted per person and never re-taken — at
approval for a member, at the first non-zero fee for the captain. A captain who
changed the fee changed it for arrivals only, so Payment Status showed a squad
carrying several different fees at once and measured each person's payments
against a number nobody was being asked for any more (the £5/£6 rows in the
report).

**The fix.** `teams.joining_fee_pence` is now simply the team's fee, and a write
to it restandardises everyone onto it in the same write:

- `trg_restandardise_joining_fee` (AFTER, on `teams`) sets
  `team_members.joining_fee_due_pence` to the new fee for every **approved**
  member, and DMs the ones whose share just went up.
- `snapshot_captain_joining_fee` lost its `is null` guard, so the captain's
  `captain_joining_fee_due_pence` follows the fee too, and
  `notify_captain_joining_fee` now fires whenever what they owe **rises**
  rather than only on the first fee ever set.
- `paid_pence` is never touched — it is still only advanced by
  `credit_from_payment` / `record_cash_credit`. Raising the fee leaves the
  difference owed; lowering it below what somebody has paid settles them and
  refunds nothing, because the money is in team credit either way. Payment
  Status prints what they actually put in, not the smaller figure now asked.
- `guard_team_member_money` (from `supabase_pilot_security.sql`) is redefined
  with one extra branch: a `due`-only change carrying the transaction-local
  flag the trigger sets, for that one team. Without it a **co-captain** saving
  Team Settings would be refused, since the guard only recognises the captain's
  own session. It is redefined only if that file has been run.
- The file ends by bringing every existing team and approved member onto its
  team's current fee, silently.

**App side** — copy only, no logic: Settle Payments → Joining fee, Team
Settings and team registration now say the whole squad moves onto a change, and
`JoiningFeePanels` shows the real paid figure when a lowered fee sits under it.

## Previous completed work — 2026-09-22, Claude Code: kick a team out, leave a team

Two independent features, one session. **No SQL** — both reuse what already
exists (`refund_event_buyin` from `supabase_event_takedown.sql`, and the plain
`team_members` delete).

**1. Uniter staff can remove one team from an event they host.** Previously the
only lever over an unwanted entry was cancelling the whole event.

- **New route `app/api/events/kick-team/route.ts`** — the narrow sibling of
  `/api/events/take-down`, behind the same three refusals (admin caller,
  `organiser_admin_id` set, before kickoff), plus: never the organiser's own
  team, and never a team that isn't entered. It **refunds before it removes**,
  using the same idempotent `refund_event_buyin`, so a failed refund leaves the
  team entered and the removal retryable rather than out of the event and out of
  pocket; a missing migration (42883) refuses outright.
- Undoing the entry is more than the `open_match_teams` row. Also cleaned up,
  best-effort: the squad's `match_confirmations` for that event, the
  `tournament_matches` the team was drawn into, referees drawn from its squad,
  its pending invitation, the pending `replenish` `player_payments`
  `/api/tournaments/join` pre-created, and unreceived `payment_collection_status`
  rows. Anything already paid is left alone. A `full` listing goes back to
  `open`. The captain gets a bell notification with the reason and the refund.
- **New `lib/kick-team.ts`** (mirrors `lib/take-down-event.ts`) and the UI on
  `/play/tournament/[id]`: for staff on their own event before kickoff, the
  Teams card renders a row per team with **Remove**, which opens an inline
  reason box and a confirm. Everyone else still sees the chip row, unchanged.
  The refund total stays on screen afterwards — the only place it's shown.
- `teamId` is validated as a uuid before it reaches the PostgREST `or` filter.

**2. A player can leave the team they're in.** Red **Leave team** at the bottom
of My Team, under every tab, with a second confirmation.

- **New `lib/leave-team.ts`** — the only place a membership is given up. Deletes
  the `team_members` row (which is what `RoleContext`, the derived team-chat
  membership, `is_co_captain` and the joining-fee snapshot all hang off), plus
  the leaver's `team_chat_members` row so a rejoin isn't frozen by a stale
  `left_at`. It **withdraws forward-looking commitments only**:
  `match_confirmations` for fixtures that haven't kicked off (resolved through
  `isKickoffPast` against both `matches` and `open_matches`) and live-poll
  `availability_responses`. Answers for games already played stay — they're the
  record Settle Payments reads.
- **Money is untouched.** The confirmation warns what is still owed (reusing
  `useAvailabilityGate` / `owedSummary`) and that a joining fee is charged again
  on a rejoin, but leaving is not blocked: trapping someone in a squad is not
  how a debt gets collected, and Payment Status keeps listing them.
- **New `components/my-team/LeaveTeamPanel.tsx`**. The captain sees it **greyed**
  with the reason (they hold the team; `teams.captain_id` is immutable from a
  browser session). A **co-captain can leave** — they have a membership row to
  give up — so `useRole().isCoCaptain` is now consulted in a second place
  besides `CoCaptainsPanel`, and `MyTeamPage` passes it down. Success finishes
  with `hardNavigate("/my-team")`, not a router push.

`CLAUDE.md` updated: a take-down sibling paragraph under Admin, a new "Leaving a
squad" section under My Team, and the co-captain line corrected.

### Validation

- `npx tsc --noEmit` clean; `npm run lint` clean for the new and changed files
  (the four pre-existing hook warnings remain); `npm run build` exit 0 with
  `/api/events/kick-team` in the route table.
- **Not exercised in a browser or against real data.** No team has been removed
  from an event, no buy-in refunded and no membership deleted this session, so
  the refund, the cleanup writes and the leave path are reasoned, not observed.
  Next step is one of each on a test event and a test membership.
- Note for whoever runs it: `refund_event_buyin` is service-role only after
  `supabase_pilot_security.sql`, which is how the route calls it. If that file
  and `supabase_event_takedown.sql` haven't been applied to the target database,
  the route refuses the removal with a message naming the file.

## Previous completed work — 2026-09-22, Claude Code: Continue with Google

Google as a way to register and sign in, on the web app. **Not deployed, and the
Supabase provider is still switched off** — see "Pilot safety" below.

- `lib/google-auth.ts` — `signInWithGoogle(invite)`. `redirectTo` is
  `<origin>/auth/callback`; an invite code goes into the localStorage backstop
  `lib/team-invite` already keeps, because it can't ride Google's redirect.
- `app/auth/callback/page.tsx` — waits for supabase-js to parse the session
  (default **implicit** flow, so the fragment is handled in the browser and no
  server route exists), then routes: no `profiles` row → `/welcome`, venue → the
  portal, otherwise the invite or Home. A refused consent and a 10s silence both
  end in a sentence and a link back to `/login`.
- `app/welcome/page.tsx` — the rest of the registration form for a Google
  account: account type, name (prefilled from Google, editable), and the six
  player questions. Writes the profile, then lands them as `/register` does.
  "Use a different account" signs out, so the page isn't a dead end.
- `components/ProfileGate.tsx` (mounted in `app/layout.tsx`) — a signed-in
  account with no profile row is sent back to `/welcome` from anywhere but the
  sign-up screens. Costs no query: `RoleContext` now reports `profileMissing`
  from the lookup it already does, and is careful to distinguish an absent row
  from a failed query.
- `components/RegistrationFields.tsx` + `lib/register-profile.ts` — the question
  markup and the profile insert, lifted out of `app/register/page.tsx` unchanged
  and now shared with `/welcome`. `/register`'s rendered output is identical.
- `components/GoogleAuthButton.tsx` on `/login` and `/register`; `/auth` and
  `/welcome` added to TopBar's hidden paths and BottomNav's venue allow-list.
- `components/SignInMethods.tsx` on `/profile` — **Connect Google** for the
  accounts that were already here. `linkIdentity` attaches Google to whoever is
  signed in, so it works for the pilot accounts registered with made-up
  addresses, which email matching can never reach. Disconnect is offered only
  while another identity remains. `/auth/callback` grew a `?next=` hop for the
  return trip, path-only so it can't become an open redirect.
- `/welcome` warns up front that finishing it creates a *new* account, and to
  sign in with a password instead. The app can't detect the collision itself —
  `profiles` holds no email and the browser can't read `auth.users`.

**No SQL.** The `profiles` insert policy and the `account_type` guard already
allow exactly the row this writes.

**`docs/GOOGLE_SIGN_IN.md` is the ordered checklist for switching this on after
the tournament** — stock-take of existing users (step 0, the one that stops
being possible later), merge to `main`, the Google Cloud OAuth client, three
Supabase settings including **Manual linking**, a test gate, what to tell the
squad, duplicate cleanup, and email confirmation as its own job.

**Email confirmation is off on this project**, so every account that predates
this work is unconfirmed and would duplicate rather than match. Turning it on is
not a free switch and should not happen before the tournament: with it on,
`signUp` returns no session, so `app/register/page.tsx` writes the profile and
then pushes a **signed-out** member to `/` with nothing explaining why, and
confirmation mail goes out over Supabase's rate-limited built-in SMTP. It needs
a "check your inbox" screen and real SMTP first.

Validation: `npx tsc --noEmit` clean, `next lint` clean for the new files (the
four pre-existing hook warnings remain), `next build` passes with
`/auth/callback` and `/welcome` in the route table. **No browser flow was
tested** — the provider is off, so the round trip can't run yet.

Pilot safety: built on the `mobile` branch, which is frozen off Vercel until the
tournament, so nothing reaches production. Two steps are deliberately left
undone until after it: enabling the Google provider in the live Supabase project,
and merging to `main`. Before enabling it, check Authentication → Users for
**unconfirmed** accounts — Supabase links a Google identity to an existing user
only when that user's email is confirmed, and an unconfirmed one with the same
address would get a second user id and none of its squad.

## Previous completed work — 2026-09-21, Codex: Vercel build lint fix

Escaped the apostrophe in the Transfer Market guest message (`we&apos;ll`) in
`app/my-team/transfer/page.tsx:440`. This fixes the `react/no-unescaped-entities`
error reported by Vercel for commit `667f757`; displayed text is unchanged.

Validation: `npm.cmd run build` passed, including lint, type checking and all
62 static pages. The four existing hook dependency warnings and stale
Browserslist notices remain. No browser flow was tested. Preserved existing
`tsconfig.json` edits and untracked `mobile/` work; the build used that existing
configuration. User authorized publishing this web fix to `main` for Vercel
production deployment, excluding all ongoing Claude Code mobile migration
work. Pushed fix commit `81ed081` to `origin/main`; Vercel's GitHub commit
status is `success` ("Deployment has completed") for deployment
`https://vercel.com/unit-r/unitr/3GHNQ8ZoZ7C9Q9oUJ2CUfYerbGCk`.
This final verification note is local to avoid triggering another deployment
for documentation alone. Live browser/payment flows were not exercised.

## Previous completed work — 2026-09-15, Claude Code: schedule shape + the app's clock in admin

Two admin-facing changes, in one session.

**1. Generating a schedule asks how long the games are.** The organiser panel on
`/play/tournament/[id]` now takes a **match length** and a **break between
matches**, and lays kickoffs out at `start + i × (match + break)`. It used to
divide the booked block by the number of fixtures, so an 11-pair round-robin in a
three-hour block produced 16-minute slots nobody had agreed with the venue.

- `app/play/tournament/[id]/page.tsx` — two number fields (defaults 20 / 5) and a
  `plan` memo holding the pairings and where they land. A preview line shows
  `n games · 18:00 – 20:25` before anything is written; an overrun of the booked
  end time is called out in amber with a one-tap "fit to N-min games", which is
  the longest match that still fits at the chosen break. Generate is disabled
  below a 5-minute match. The manual add takes the same length, so one fixture
  added by hand doesn't read as a game of unknown length.
- The break shapes kickoffs only and isn't stored. The match length is written to
  `tournament_matches.duration_minutes` and the fixture list shows a finish time
  under each kickoff, for everyone — not just the organiser who typed it.
- **New migration `supabase_tournament_fixture_duration.sql`** (one nullable
  column; run after `supabase_tournament_schedule.sql`). **Not yet applied.**
  Until it is, generating still works and the finish times are simply absent —
  the read and both inserts go through `withOptionalColumn`.
- `lib/optional-column.ts` — `Result`'s error type gained an optional `code`, so a
  caller can still tell a missing *table* (42P01, "run the migration") from a real
  failure. No behaviour change.

**2. Admin time entry uses the app's own dial.** `/admin/create` had native
`<input type="date">` / `type="time"`, which read differently on every browser;
the fixture kick-off field on the tournament page had the same. All four are now
the app's `DatePicker` / `TimePicker`.

- `components/DateTimePickers.tsx` — `TimePicker` gained an optional
  `minuteStep`. Default behaviour is **unchanged and still whole-hour**, which
  its existing callers (pitch slots, poll dates, venue opening rules) rely
  on. With `minuteStep={5}` the dial runs hours-first, minutes-second like a
  phone's clock picker, with a tappable `9:30 AM` read-out to go back. Past-time
  blocking follows: an hour greys out only when nothing inside it is still
  reachable, and a minute when that exact time has gone.

`npx tsc --noEmit` clean, `next lint` clean on the three changed files, and
`npm run build` succeeded. Not exercised in a browser this session — in
particular the two-stage dial and the overrun warning have not been clicked.

## Previous completed work — 2026-09-15, Claude Code: the availability gate, both halves

Two changes to who may answer "am I playing?", in one session.

**1. Voting unavailable is no longer gated at all.** An unpaid joining fee used
to grey out *both* buttons, so a player who owed money couldn't tell their
captain they were out — the captain read that silence as "hasn't replied" and
chased someone who was never going to play. Ruling yourself out claims no place,
so it's open to everyone now.

**2. Unsettled match fees join the joining fee as a condition for voting
available.** Previously only the joining fee blocked it; outstanding dues from
games already played did not.

- New `lib/availability-gate.ts` — the only place the rule lives.
  `loadAvailabilityGate(teamId, playerId)` returns `{ feeOwedPence,
  duesOwedPence, blocked }`, plus `useAvailabilityGate` and `owedSummary()` so
  no two surfaces name the debt differently. The dues read is deliberately
  narrower than `useMyDues` (which resolves opponents and dates for a payable
  list, and lives in a Stripe-importing file): it sums `share_pence -
  credited_pence` over `payment_collection_status` rows that are `included` and
  not `received`, scoped to the team. Degrades to "owes nothing" on error, per
  the house rule. Concurrent callers share the **in-flight** promise only —
  every card in a list asks at once, but a settled cache would leave the buttons
  greyed after the player paid.
- `components/AvailabilityButtons.tsx` — per-button gate: Available disabled and
  at 40%, Unavailable live. `set()` also refuses a `confirmed` write while
  blocked, so the guard doesn't depend on the disabled attribute.
- `components/AvailabilityModal.tsx` — on the poll, picking dates is the gated
  half; "unavailable for any of these dates" always sends. A blocked player can
  still deselect an existing pick, because the none-of-these option only unlocks
  with nothing selected.
- Copy corrected where the old rule was stated to players:
  `TeamCreditsBar` (both the fee and the dues notices now say the unavailable
  answer is still open) and `PlayerActionStrip` (names both debts when both are
  owed — it previously showed only the fee, sending a player to pay it and
  leaving them still blocked with nothing on screen explaining why).

No schema change and no new migration: this rule has always been client-side
only, with no RLS policy or API route behind it. A determined browser could
always write a `confirmed` row through PostgREST — that was true before these
changes and is unchanged by them.

`npx tsc --noEmit` clean; `next lint` clean on all five files. Not exercised in
a browser this session.

## Previous completed work — 2026-09-13, Codex: pilot tutorial redesign

Redesigned all three `docs/pilot-tutorials/` guides from the user's app-store
examples: one benefit and one real screenshot per slide, 108 px headlines,
consistent UI green / cream / yellow, prominent navigation routes, shared pitch
lines and progress bars. Tightened the crops and reduced the copy to one action
plus a short note. Invites and co-captains have separate captain slides;
team-member post-game top-up remains combined. Counts are now 5 / 10 / 6.

Reused the redacted September 8–9 captures. Live browser capture is unavailable
in this session. Corrected payment navigation against current source and excluded
obsolete settlement headings/5% wording from the selected crops. Refreshed PDFs,
JPEGs, source HTML, offline viewer and shareable ZIP. No app code or live data
changed; no GitHub push was requested.

Validation: export checks passed for one image per slide, crop/highlight bounds,
text overflow and spacing. `verify.cjs` passed PDF/JPEG counts, image decoding,
rendered branding/footer pixels, viewer navigation and mobile/desktop width.
PDF.js extracted every headline, navigation route and app link from all 21 PDF
pages. Visual review covers all slide layouts and focused final crops. Added
`preview.cjs` and `preview.jpg` for a four-card design preview. Application
type/lint/build checks are not applicable to this artifact-only change.

## Previous completed work — 2026-09-13, Codex

Installed the user's selected U/football home-screen artwork, recoloured with
the built-in image tool. The user's follow-up replaces the UI-green version
with the previous home-screen icon's bright `#00E676`, confirmed from the prior
committed generator's `FG = [0x00, 0xe6, 0x76]`. The UI stays `#008000`. Source PNGs
and both final prompts are in `assets/icons/`; generated rasters have small
colour variations, rather than a strictly indexed palette.

- Replaced `app/icon.png` (512 px) and `app/apple-icon.png` (180 px).
- `app/manifest.ts` now points to actual 192/512 px exports in `public/icons/`,
  plus a separately padded 512 px maskable icon. Standalone launch is preserved.
- Replaced the old procedural U generator with a Playwright resizing script
  consuming the approved source artwork. No dependency changes.
- Type check, lint and production build passed. Existing four hook dependency
  warnings and the stale Browserslist notice remain. Local production browser
  checks confirmed the Apple/icon/manifest links, HTTP 200 for every icon and
  matching declared dimensions. All exports are opaque; maskable foreground
  radius measured 37.84% (within the 40% safe circle). Visually inspected exports.
- User approved publishing this icon update to GitHub `main` for automatic
  deployment. Deployment completion and physical phone installation have not
  been verified; existing shortcuts may need removal and re-adding.
  Preserved the prior handoff below.
- Colour follow-up: replaced both source PNGs and regenerated all five exports.
  Rechecked dimensions, opacity and mask-safe radius (37.84%); visually inspected
  the new artwork. `git diff --check` passed. Only images/docs changed in this
  follow-up, so prior type/lint/build results above were not rerun.

## Previous completed work — 2026-09-13, Claude Code

Security pass ahead of the pilot tournament. Six holes, all of them reachable
from a browser with the anon key by skipping the API routes and talking to
PostgREST directly. **Nothing in the payment flow changed for a user**, and no
existing row was touched — every fix blocks a write the app never makes.

- **New SQL — `supabase_pilot_security.sql`** (idempotent, **not yet run**),
  with a verification checklist and a rollback block at the foot of the file:
  1. `refund_event_buyin` and 2. `apply_replenishment` are revoked from
  `authenticated` and granted to `service_role`. Both were `security definer`,
  neither checked its caller, and both were callable from devtools — the first
  returned a team's tournament buy-in to credit while leaving the entry in
  place, the second minted credit against a self-inserted `player_payments` row.
  3. `profiles.account_type` is immutable from a client session (a trigger; an
  INSERT may carry only `player` or `venue_manager`), so nobody can promote
  themselves past `isAdmin()`. 4. `open_matches` and `tournament_invitations`
  writes now belong to the organiser — `/api/tournaments/join` reads the buy-in
  and the discount off those tables and was right to; the tables were wrong to
  let a captain write them. 5. The joining-fee snapshots on `team_members`, and
  `teams.captain_id` plus the captain's copy of the fee, are guarded by triggers
  that allow only the two paths that legitimately move them (the webhook, where
  `auth.uid()` is null, and `record_cash_credit`, which is already captain-only);
  `teams` writes are restricted to leaders. 6. `messages` is readable only by
  its sender and recipient — DMs were world-readable while team chat was not.
- **New route — `app/api/credit/apply-replenishment/route.ts`**: the honest
  caller of the now-revoked RPC. Authenticates the caller, confirms the row is
  theirs and unapplied, retrieves the PaymentIntent from Stripe and requires
  `succeeded`, that it is the caller's own payment (metadata `playerId` or their
  customer id) and that it covers `total_pence`, and that no other row has
  already been credited against it. Same model as the webhook: credit follows a
  verified payment.
- **`app/pay/[matchId]/page.tsx`** — one line: the direct
  `rpc("apply_replenishment")` became `authedPost("/api/credit/apply-replenishment")`.
  The pay screen is otherwise untouched.

### Validation
`npx tsc --noEmit` clean; `npx next build` compiles, `/api/credit/apply-replenishment`
registered, only the pre-existing `react-hooks/exhaustive-deps` warnings. **The SQL
has not been run** — apply it in the Supabase editor and work the verification block
at the foot of the file (seven writes that should now fail, five flows that should
still work).

### Known-remaining, deliberately not done
- **`team_members` still takes any insert**, so a user can write themselves an
  `approved` membership in any team — which also defeats the squad-only RLS on
  team chat. Fixing it means `join_team_by_invite` has to mark its own inserts as
  legitimate, i.e. redefining that function; not worth doing to a live invite
  flow without asking.
- **`profiles` is world-readable, `stripe_customer_id` / `stripe_payment_method_id`
  / card brand + last4 included.** A `pm_…` id is not chargeable without the
  secret key, but it is PII. The fix is to move those four columns to a table with
  own-row RLS and update the five read sites — a data migration, not a mid-pilot
  change.
- **`split_pitch_fee`, `release_hold`, `reimburse_secured_pitch`** are the same
  class of unguarded definer function as §1 and §2, but they are called from
  `ChallengePanel` in the browser, so they need caller guards rather than a
  revoke. Friendlies, not the pilot.
- **No security headers** (`next.config.js` is empty) — HSTS, `X-Frame-Options`,
  `Referrer-Policy`, `X-Content-Type-Options` are worth adding; a CSP is not,
  it risks Stripe's iframes.
- **Next 14.2.5** has known CVEs. There is no `middleware.ts`, so CVE-2025-29927
  has nothing to bypass here. A patch bump within 14.2 is low-risk.
- **No rate limiting** on any API route.

## Previous completed work — 2026-09-12, Claude Code

Made the registration answers editable afterwards, for both a team and a player,
and turned two of them into multi-selects.

- **Team Settings** (`/my-team/settings`) gained
  `components/my-team/TeamDetailsPanel.tsx`: name, location, level, players per
  side and description — everything `/my-team/create` asks. Players per side is
  a **multi-select** here; a rename updates the page header and invite panel
  without a reload. The joining-fee block, invite link and co-captains panel are
  unchanged. Reachable by a co-captain too (`loadLeadership().canManage`), like
  the rest of the page.
- **Profile** (`/profile`): the Edit Profile button did nothing at all before and
  now opens `components/EditProfileSheet.tsx` — full name, **positions
  (multi-select)**, experience, age group, gender, games per month, preferred
  type of football. A new "About You" card shows the four answers that had never
  been displayed anywhere, so an edit visibly changes something. The chip row
  under the avatar lists every position; the line under the name keeps the
  primary one.
- **New SQL — `supabase_multi_select_preferences.sql`** (idempotent, no
  dependencies, **not yet run**): adds `teams.formats` and `profiles.positions`,
  backfilled from the scalars. The scalar stays the *primary* value and is
  rewritten on every save, so `teamSizeFromFormat`, the tactics boards and every
  unmigrated reader keep working untouched.
- **New libs**: `lib/team-options.ts` and `lib/profile-options.ts` own the option
  lists (now imported by `/register` and `/my-team/create`, so the forms can't
  drift) and are the only place either scalar/array pair is read or written.
  `lib/optional-column.ts` runs a statement that names a possibly-missing column
  and re-runs it without that column if Postgres objects — the house
  "missing migrations degrade" rule, reusable.
- **Filters now match any value**: Transfer Market, `/my-team/players` and
  `TeamsPanel`. Display sites updated: both team pages, the market cards, search.
  `MembersTab` / `StatsTab` still show the primary position only — their selects
  are already nested inside the `is_co_captain` fallback and weren't worth
  compounding.

`CLAUDE.md` updated: new "Team details, and the two multi-select answers" section,
the `/my-team/settings` and `/profile` rows, and the data-model table.

### Validation

- `npx tsc --noEmit`: clean. `npx next build`: exit 0. `npm run lint`: no new
  warnings (the pre-existing `react-hooks/exhaustive-deps` ones remain).
- **Not exercised in a browser, and the migration has not been run**: nothing was
  saved against real data, so the save paths, the backfill and the
  degrade-without-the-column fallbacks are reasoned, not observed. Running
  `supabase_multi_select_preferences.sql` is the next step, then saving a team's
  details and a profile once each.

## Previous completed work — 2026-09-09, Codex

Created three UNITER app icon concepts in `docs/app-icon-concepts/`: football,
team huddle inside a crest, and community figures forming a U. Each PNG is an
original 1254 × 1254 generated export. The folder includes an offline comparison
page with 64 px / 48 px and circular-mask previews, plus the final prompt set.

Revised the community U at the user's request as
`uniter-community-huddle-v2.png`: five more realistic players leaning inward,
arms visibly around shoulders, no blue accent, and a small football beside the
U. Preserved the original PNG, saved the edit prompt and updated the comparison's
third card. The revised export is also 1254 × 1254 and fully opaque.

Used the built-in image generation tool. Regenerated an initial pass that had
unwanted transparency; final images were visually inspected and all pixels
checked as fully opaque. Playwright checks at 1200 px and 390 px confirmed all
12 image instances loaded, three download links and no horizontal overflow.
Inspected the desktop preview and small icons; `preview.png` captures that page.
`git diff --check` passed. No application icons, manifest, dependencies or product
behaviour changed; application type/lint/build checks are not applicable to these
concept assets. Next step is selecting a direction before production icon exports.

## Previous completed work — 2026-09-09, Claude Code

Split **Settle Payments** (issuing what the squad owes) from **Payment Status**
(tracking who has paid), which had been blurred: the Payment Status sheet opened
titled "Collect Payment", and the joining-fee *tracker* lived inside Settle
Payments with no way to change the fee itself short of Team Settings.

- Both sheets now carry a **Fixtures / Joining fee** tab pair, captains only.
  New `components/JoiningFeePanels.tsx` holds the two halves:
  `JoiningFeeAmountPanel` (writes `teams.joining_fee_pence`; permanent tab, so
  there's somewhere to set a fee when none exists) and `JoiningFeeStatusPanel`
  (per-member paid/due off the snapshots, with Remind) — the latter moved out of
  `SettlePaymentsModal` unchanged apart from an empty state and a `viewerId`
  rename.
- `payment_collection_status.received` is now written in exactly one place,
  `markReceived` in `TeamCreditsBar`. Settle Payments' fixture panel keeps a
  read-only receipt of what was charged and points at Payment Status; its
  header reads "Payment request" / "Not issued yet" rather than "Collect
  Payment".
- Payment Status stops filtering out fully-paid fixtures so a mistaken tick can
  be undone; its red badge counts only fixtures still owed, so the number still
  means "needs you".
- Fixed the stale "+ 5% fee" / "(inc. 5% fee)" wording flagged in the previous
  handoff (`SettlePaymentsModal`, `app/pitches/page.tsx`) — both now derive from
  `UNITER_FEE_ENABLED` / `UNITER_FEE_LABEL`, so at the current rate of 0 the fee
  clause disappears instead of claiming a charge that isn't made.
- Unrelated, same session: the tournament schedule's "Set lineup & tactics"
  button is green (`app/play/tournament/[id]/page.tsx`).

No SQL, dependency or deployment change. `CLAUDE.md` updated (new "Settle
Payments vs Payment Status" section under Payment model, plus the joining-fee
and `/my-team/history` lines).

### Validation

- `npx tsc --noEmit`: clean. `npx next build`: exit 0.
- `npx next lint` on the touched files: only the two pre-existing
  `react-hooks/exhaustive-deps` warnings already listed below
  (`SettlePaymentsModal`, `app/pitches`).
- **Not exercised in a browser**: no payment request was issued, marked paid or
  reminded against real data, and no joining fee was saved. The mark-paid write
  and the `fees_settled` roll-up are ported logic, not re-verified end to end.

## Previous work — 2026-09-09, Codex

Created shareable pilot tutorial slides from the deployed app and existing demo
Korean Tournament. Deliverables live in `docs/pilot-tutorials/`:

- Three portrait PDFs: new users (5 slides), captains (9), team members (6).
- Matching numbered JPEGs for group chats, an offline role-selecting viewer,
  and a ZIP containing the shareable files.
- Editable copy/crop definitions, redacted screenshots and a Playwright-based
  export script; instructions and capture limitations in that folder's README.

Added `.vscode/settings.json` to associate `*.pdf` with the installed PDF
Preview editor (`pdf.preview`). VS Code was opening exported PDFs as text and
raising an “Unusual Line Terminators” warning after encountering a byte pattern
inside a compressed image stream. The captain PDF is a valid nine-page PDF:
it has a `%PDF-1.4` header and `%%EOF` trailer. Reload the VS Code window once
to apply the new editor association.

Captain guide revised as requested: removed the final slide; merged the two
availability slides and the two lineup slides using the exact user-supplied
screenshots; enlarged the opening Home capture with its yellow callouts; renamed
collection to “Collect payments after each game” and removed “message” from its
second instruction. Slide 6 now highlights Manage match in yellow; the following
slide uses the existing formation-screen capture to explain formation selection,
player assignment and Save Lineup. Updated the PDF, numbered images, viewer and
complete ZIP.

Merged team member slides 6–7 into one post-game top-up explanation, retaining
only the top-up screenshot. All guides now show navigation routes in larger bold
white text on green banners with yellow accents. Rebuilt all artifacts and
removed the obsolete seventh team-member JPEG.

Preserved the separate in-app tutorial work. The checkout initially contained
changes to `TopBar.tsx`, `TutorialSheet.tsx` and `tutorial-content.ts`; those were
committed independently during this task as `1fdf2fc`. This task changes no app
behaviour, dependencies, SQL or deployment. Tutorial artifacts are uncommitted.

## Validation

- `node --check docs/pilot-tutorials/build.cjs` and `slides.cjs`: passed.
- Export completed; automatic heading/copy/footer overlap checks passed.
- Representative updated layouts from all three guides and the merged payment
  slide were visually inspected. PDF page counts are 5 / 9 / 6; each PDF
  contains the app link.
- Offline viewer: all 20 images loaded; role switching, navigation and end
  boundaries checked; no horizontal overflow at 390px; mobile and desktop
  screenshots inspected.
- No fresh tournament entry, card payment, payment request, message, poll,
  promotion or team membership was submitted. Opening the existing message can
  mark it read. Credentials and browser sessions are not in the deliverables.
- Application type/lint/build checks were not rerun for this artifact-only task.
  The earlier onboarding baseline passed type checking and lint, with four hook
  warnings (`app/pay/[matchId]`, `app/pitches`, `BookPitchPanel`,
  `SettlePaymentsModal`); it is not validation of subsequent app commits.

## Known limitations and next steps

- Demo team was already entered, so the entry slide shows the actual entered
  state and describes the pre-entry action in text. No live poll exists. The
  player has an unpaid joining fee, so its availability buttons are disabled;
  the guide explains this. Existing joining-fee reminder and saved game lineup
  supply the message and lineup examples. Payment confirmation was not exercised.
- ~~Deployed settlement wording still says “entry fee + 5% fee”~~ — fixed in
  source this session (see above); the deployed build still shows it until the
  next deploy. The tutorial does not assert a 5% fee.
- User can send the appropriate PDF or role's numbered images now. Refresh
  screenshots and example values if the final pilot or deployed UI changes.
- Payment environment and remotely applied migrations remain unverified. Do not
  infer a sandbox from test account names or historical plans. Core database
  bootstrap is not fully represented in versioned SQL.

Keep durable product rules in `CLAUDE.md`, workflow in `AGENTS.md`, and current
state here. Check Git before work; this file is a dated snapshot.
