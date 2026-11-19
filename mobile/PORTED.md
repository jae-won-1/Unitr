# Port ledger

The web app keeps evolving while this port is built. Shared code (`lib/`, `contexts/`,
`app/api/`, the SQL migrations) stays in sync for free — both clients read the same files and
the same deployed API. **The UI does not.** A Next.js `div` tree cannot be merged into a React
Native `View` tree, so every web screen that changes after it was ported has to be re-ported
by hand.

This file is what stops that drift being invisible.

## How to use it

Every ported screen records the `main` commit it was ported from. To find out what has drifted
since:

```bash
# Everything that changed in the web UI since a screen was ported
git diff <sha>..main --stat -- app components

# One screen specifically
git log <sha>..main --oneline -- app/calendar components/CalendarSheet.tsx
```

An empty diff means the port is current. A non-empty one is the re-port list — exact, not a
guess. Update the SHA in the table below whenever a screen is brought back into line.

**Rules that keep this honest:**

- Record the SHA you *actually ported from*, not the SHA at the time you write the row.
- Re-porting a screen means updating its row, not adding a second one.
- Renaming or moving files under `components/` makes these diffs unreadable. Don't, unless
  there's a real reason.

## Baseline

| | |
|---|---|
| Web fallback tag | `web-fallback` |
| Baseline commit | `667f757` |
| Expo SDK | 57 (RN 0.86, React 19) |
| Web app | Next.js 14.2.5, React 18 |

## Screens

Scope for v1 is player-facing only — `/admin/*` and `/venue/*` stay on the web app.

| Screen | Web source | Ported from | Status |
|---|---|---|---|
| Sign in | `app/login` | `008f735` | Phase 1 — email + password |
| Create an account | `app/register/page.tsx`, `components/RegistrationFields.tsx`, `lib/register-profile.ts` | `ea826c8` | done — every question the web asks, written by the shared `insertNewProfile`. Replaces Phase 1's email-and-password-only sign-up, which made accounts with no profile |
| Finish setting up (profile gate) | `app/welcome/page.tsx`, `components/ProfileGate.tsx` | `ea826c8` | done — the root Gate sends a session with no profile to `welcome.tsx`, skipping the sign-up screens, as ProfileGate does |
| Root gate + venue notice | `contexts/RoleContext.tsx` | `008f735` | Phase 1 — done. Venue portal deliberately out of v1 |
| Tab shell (Home/Calendar/My Team) | `components/BottomNav.tsx` | `008f735` | Phase 1 — done |
| Theme (colors, radii, shadow, font) | `tailwind.config.ts`, `app/globals.css`, `app/layout.tsx` | `008f735` | Phase 1 — done. See `src/theme.ts`; dark mode is an addition, the web app has none |
| Home — next fixture + status strips | `app/page.tsx`, `components/PlayerActionStrip.tsx`, `PollStatusTile.tsx` | `008f735` | Phase 2 — done. Team credit read-only until Phase 3 |
| Fixture detail sheet | `components/FixtureDetailSheet.tsx` | `008f735` | Phase 2 — done. Management CTAs greyed until their screens land |
| Month grid | `components/CalendarSheet.tsx` | `008f735` | Phase 2 — done |
| Availability answer | `components/AvailabilityButtons.tsx` | `008f735` | Phase 2 — done, gate included |
| Fill In / ringer feed | `components/RingerFeed.tsx`, `lib/ringer-feed.ts` | `169d615` | **Phase 3 — done, including payment.** Join calls the same `/api/ringer/create-intent` + `/api/ringer/join` pair the web app does, confirmed with Stripe's PaymentSheet instead of the Payment Element. Only real-device 3DS testing is outstanding — see the Phase 3 note below. Men's/Women's/All (`169d615`): `gender-controls.tsx`, opening on `useViewerGender`; Join greyed ("Women only") for a player of the other gender |
| Home — GameFeed (discovery) | `components/GameFeed.tsx`, `lib/game-feed.ts` | `9ba8b59` | Phase 2 — done. `lib/game-feed.ts`'s hooks are shared, so this stays current for free. Enter is live (see below); Challenge still greyed. Men's/Women's/All (`169d615`): `gender-controls.tsx`, opening on `useViewerGender`; cross-category actions greyed ("Women's teams only"). Still behind on `fe97d03` / `3baefaf` (pre-existing) |
| Calendar | `app/calendar/page.tsx`, `lib/calendar-entries.ts` | `008f735` | Phase 2 — **done**, incl. month grid + detail sheet |
| My Team — squad + details | `app/my-team/page.tsx`, `components/my-team/CaptainActionMenu.tsx` | `cbfd48a` | done — the team's name (location · level · format) heads the screen (`cbfd48a`); sideways icon row Create · Manage Match · Tactics · Stats · Members · Settings. Create (`captain-action-menu.tsx`) drops a column of Training · Announcement · Task · Invite link; Invite copies `/join/<code>` with core `Clipboard` (no new native module — OTA updates). Backdrop dims, blurs only on web. Training/Task greyed "soon". Join requests at the top of the Members tab, their count on the Members icon; `?tab=members` opens it. The web's Requests / Scout / Watchlist sub-tabs aren't split out — the phone's Members is the squad list, and the Transfer Market is its own screen |
| Leave team | `components/my-team/LeaveTeamPanel.tsx` | `fe97d03` | done — shares `lib/leave-team.ts`, `lib/availability-gate.ts`, `lib/hard-navigate.native.ts` unchanged |
| Pay what you owe (joining fee, match shares) | `components/DuesTopUpModal.tsx`, `lib/dues.ts` | `9ceac25` | **Phase 3 — done.** `pay-sheet.tsx`, opened from a "You owe" strip on Home and from "Pay now" under a greyed Available. Saved card → `/api/settle-match` (confirmed first); otherwise `/api/create-credits-intent` + PaymentSheet. Worded around what's paid for; the captain's free-amount Top Up is `top-up-sheet.tsx` (`TOP_UP`, on since 10 Nov) |
| Profile | `app/profile/page.tsx`, `components/EditProfileSheet.tsx` | `48aca6e` | done — details, Edit Profile, card on file (SetupIntent + PaymentSheet setup mode), sign out. Reached from the avatar at the top of every tab. Friends list added once Messages landed (each opens the player sheet). Not ported: Connect Google (needs dashboard redirect setup) |
| Messages inbox | `app/messages/page.tsx` | `2c0990c` | Phase 5 — done. Team chat pinned above one-to-one threads, search, unread counts. Opened from the chat icon (with unread dot) beside the avatar |
| Team chat | `app/messages/team/page.tsx`, `lib/team-chat.ts` | `2c0990c` | Phase 5 — done, on `lib/team-chat.ts` unchanged. Polls every 5s while the app is in the foreground (`use-poll.ts`, AppState in place of `document.hidden`); mute / leave / rejoin via the platform's action sheet |
| One-to-one thread | `app/messages/[otherId]/page.tsx`, `lib/direct-messages.ts` | `2c0990c` | Phase 5 — done. Also polls for replies, which the web thread doesn't |
| Join requests (captain) | `Requests` in `components/my-team/MembersTab.tsx`, the bell in `components/TopBar.tsx`, `lib/join-requests.ts` | `cbfd48a` | done — `join-requests.tsx` on the shared `lib/join-requests.ts`: top of My Team → Members, and on Notifications, where each is answered in place (the heading opens My Team → Members). Home's join-request tile opens Members too. Approve writes the same row, so the fee snapshot and welcome DM triggers fire |
| Team Settings | `app/my-team/settings/page.tsx` + Details / InviteLink / CoCaptains panels | `169d615` | Phase 4 — done. Men's/women's picker in Details (`169d615`). Invite link built from the website's address (`EXPO_PUBLIC_WEB_URL`, default the Vercel URL) and shared via the share sheet |
| Post announcement | `app/my-team/announcement/create/page.tsx` | `2c0990c` | Phase 4 — done, incl. @-mention suggestions. Its two queries are a copy of the web page's inline ones — keep in step. The announcements list page isn't ported (players get each one as a message) |
| Answer the availability poll | `components/AvailabilityModal.tsx`, `lib/availability-poll.ts` | `4a4e7e7` | done — a "Proposed dates" card on Home opens `poll-sheet.tsx`; same upsert, same gate (a player who owes can only unpick or send "none of these"), with Pay now linking to the pay sheet |
| Run the availability poll (captain) | `app/my-team/collect-availability/page.tsx`, `AvailabilityPollForm.tsx` | `ea826c8` | done — `poll.tsx` from My Team: answers per slot (count, Best, who's in), New poll, Close poll. Creates through the shared `createAvailabilityPoll`. Not ported: "pick dates → post matches" (match posting isn't on mobile) |
| Date + hour picker | `components/DateTimePickers.tsx` | `cbfd48a` | `date-time-pickers.tsx`: the same month grid and clock dial, opened centred over a scrim; whole hours only (the web convention), past days and past hours today disabled. Done picks the hour shown when the field was empty, as on the web |
| Team Finance (linked finance) | `app/my-team/finance/page.tsx`, `components/finance/*`, `lib/team-finance.ts` | `cbfd48a` | done, **behind `EXPO_PUBLIC_FINANCE_MODE=linked`** (`lib/finance-mode.native.ts`; off = the credit screens, unchanged). `finance.tsx` + `finance-sheets.tsx`: dashboard (tracked balance, Set balance, bank account, requests as posts, filter, balance changes), request detail (mark paid / unpaid, remind, remove, cancel), + for a request or the joining fee (incl. Exempt the captain), Settle match fees. Paying is Stripe's PaymentSheet after a confirmation showing share + service fee + total. **Linking the bank account** opens Stripe's hosted page in the in-app browser and returns through `/api/finance/app-return` (the web's embedded form is a browser component). With the switch on: Home's Team money row becomes one Team finance button, "You owe" and every Pay now open Team finance, Team Settings and Register Team point the joining fee there. **Not ported:** attaching a screenshot to a request (needs an image-picker native module — next EAS build); one attached on the web still shows. **Entering an event is charged to the team card** on linked finance (`enter-tournament-sheet.tsx`, ported from `703b7d7`, shared calls in `lib/event-entry.ts`: price first, an Alert with buy-in + fee + card, then the charge; a bank approval is finished with `handleNextAction`; an approved payment is never charged twice). The team card itself is `team-card-panel.tsx` on Team finance (PaymentSheet in setup mode). Challenge and Book a Pitch still spend team credit — both are switched off in the v1 store scope |
| Find a team / request to join | `BrowseTeams` in `app/my-team/page.tsx` | `ea826c8` | done — My Team for a teamless player. Men's/Women's/All chips + a category tag on each team (`169d615`; the web list has no equivalent filter). Search actually filters (it's unwired on the web); a sent request stays shown as sent |
| Register a team | `app/my-team/create/page.tsx` | `169d615` | done — same insert and missing-column fallback, incl. the men's/women's picker (starts on the captain's own answer); refreshes the session so the captain role is picked up |
| Tournament fixture (one game) | `app/my-team/tournament-match/[fixtureId]/page.tsx`, `lib/tournament-match.ts`, `lib/formations.ts` | `ea826c8` | done — Info / Attendance / Lineup (Tactics folded under the board). Lineup board is `pitch-board.tsx` on the shared formations. "Load a saved setup" added once Tactics was ported (`c810e9f`) |
| "Your games" in a tournament | `components/TournamentFixtureList.tsx` | `ea826c8` | done — in the Calendar fixture sheet for an entered tournament; each row opens the fixture |
| Notifications (bell) | feed half of `components/TopBar.tsx`, `lib/notification-links.ts` | `cbfd48a` | done — bell with unread dot beside Messages (waiting join requests light it too), `notifications.tsx` list with mark-all-read, join requests answered at the top. Where a row goes is the shared `notificationHref`, then mapped to the phone screen where one exists (Team finance, My Team → Members, a tournament, Team Settings…). The feed query copies TopBar's inline one. Open posts and dues aren't repeated — they live on Home |
| Enter a tournament (captain) | `components/EnterTournamentPanel.tsx` | `ea826c8` | done — `enter-tournament-sheet.tsx` from the feed's Enter button, same `/api/tournaments/join`. A shortfall is paid as a named amount towards the buy-in (not a free top-up), then the team is entered automatically; once paid, a slow webhook never re-offers payment |
| Tournament page (player view) | `app/play/tournament/[id]/page.tsx` | `ea826c8` | done, read-only — `tournament/[id].tsx`: details, cancelled banner, teams, schedule with finish times / scores / referees (own games open the fixture), table via `computeStandings`, Enter for a captain not yet in — greyed "Women's teams only" for the other category, with a category pill (phone-only: the web page shows neither). Opened from the Calendar sheet and the feed card's title. **Organiser controls stay on the web** (schedule, referees, scores, ratings, take-down, remove team) |
| Settle payments — friendlies + tournaments (captain) | `components/SettlePaymentsModal.tsx`, `lib/settle-payments.ts` | — | done — `settle.tsx` from Home: friendlies (`loadMatchFixtures`, shared with the web since 10 Nov) and tournament entries, unsettled and with something to share, upcoming first. Who took part (the web's order of evidence; whole squad as last resort for tournaments only), the split, the same rows + reminder DM. After issuing, a read-only paid/unpaid list. **Marking paid by hand stays on the web** (Payment Status). Participants + split are copies of the web panel's logic — keep in step |
| Squad member + start a conversation | `app/my-team/players` (profile) | `3d619a5` | done — tap anyone on My Team (the captain now listed first) for `player-sheet.tsx`: positions, experience, and **Message**, which opens a thread — the only way to start a conversation on the phone |
| Tactics (saved setups) | `components/my-team/TacticsTab.tsx`, `lib/team-tactics.ts` | `c810e9f` | done — `tactics.tsx` from My Team (everyone reads, captain creates / edits / deletes). Save + delete copy the web editor's writes |
| Transfer Market | `app/my-team/transfer/page.tsx`, `lib/transfer-market.ts` | `169d615` | done — `transfer.tsx` from My Team (and the teamless My Team): players / teams, search, filters, relationship-aware buttons, inbox of offers and friend requests. All data + actions through the shared lib. View profile → player sheet (can message); no team page on the phone yet. Men's/Women's/All for both tabs, filtered in the query |
| Gender question (once) | `components/GenderPrompt.tsx` | `169d615` | done — `gender-prompt.tsx`, mounted in the root Gate. Saving through `saveOwnGender` tells every open feed, so they move onto the answer without a reload |
| Manage Match — friendly | `app/my-team/match/[matchId]/page.tsx` (Info / Attendance / Lineup / Tactics, `MatchTasks`, `RingerRequestPanel`) | — | done — `match/[matchId].tsx`, opened from the fixture sheet's Manage match / View match details (Calendar and My Team). Same `match_tactics` upsert with the resolved formation, saved setups load as a filtered copy, tasks and ringer requests are `match-tasks.tsx` / `ringer-request-panel.tsx`. Moves no money. Submit Result opens `result/[matchId].tsx` |
| Submit Result — friendly | `app/my-team/match/[matchId]/result/page.tsx`, `lib/submit-result.ts` | — | done — `result/[matchId].tsx`, from Manage Match (captain / co-captain). Load, rules and write are the shared `lib/submit-result.ts` (moved out of the web page on `main`). Needs `supabase_match_result_deletes.sql` for re-submits and score conflicts to work — on web too. Returns to Manage Match rather than Settle Payments |
| Challenge a match post (captain) | `components/ChallengePanel.tsx`, `/api/challenges/accept` | — | done — `challenge-sheet.tsx` from the feed's Challenge. Same server route as the web (moved server-side 30 Sep for security — see CLAUDE.md). Pick a pitch option (booked ones greyed), see your half; a shortfall is paid as a named amount "towards your half of the pitch", then the challenge retries automatically; never a second payment offer once paid |
| Post a Match (captain) | `app/play/create/page.tsx`, pitch picker of `app/pitches/page.tsx`, `lib/match-post.ts` | — | done — `post-match.tsx` from Home's Post a Match and My Team. Dates from the live poll (with votes) or by hand; up to 3 real pitches, filtered by format, each shown as free / partly free / not free at your times; reorder; description. Rows built by the shared `buildMatchPostRows`. "Lock in a pitch first" opens Book a Pitch. **Not yet:** per-pitch alternative times |
| Book a Pitch | `app/book/page.tsx`, `components/BookPitchPanel.tsx`, `lib/pitch-day.ts`, `/api/book/pitch` | — | done — `book.tsx` from Home's quick-nav (everyone) and Post a Match's "Lock in a pitch first" (`?post=1`, becomes a secured post). Day grid is the shared `lib/pitch-day.ts`; `book-pitch-sheet.tsx` pays through the new server route the web now uses too — team account (captains), saved card, or PaymentSheet. A short account offers Top Up under `TOP_UP`. **Not ported:** the map view |
| _(bridge spike)_ | `lib/match-dates.ts` | `667f757` | Phase 0 passed 12/12 on device — kept at `/spike` |

<!-- Add a row per screen as Phase 1+ lands. Suggested shape:
| Home (captain) | app/page.tsx, components/GameFeed.tsx | abc1234 | done |
| Calendar | app/calendar/page.tsx, components/CalendarSheet.tsx | abc1234 | drifted — 3 commits behind |
-->

## v1 store scope (2026-10-25)

`lib/launch-scope.ts` (shared with the web) switches off pitch booking,
friendlies, Fill In, team/venue-hosted events and venue accounts for the first
store release (`docs/LAUNCH_PLAN.md`). The phone reads it to leave out: Post a
Match and Book a Pitch on Home's quick-nav; Matches and Fill In in the feed
(the type dropdown goes, only Uniter-hosted events list); the Calendar's
Friendlies / Your posts / Ringer / Pitch bookings chips; Turn into Match Post;
the ringer panel on a match; Enter on a non-Uniter event; the account-type
choice at sign-up. `/book` and `/post-match` render `SwitchedOff` if reached;
`venue.tsx` no longer links to the (also switched-off) web portal. Hidden,
not greyed — the one exception to the house rule, since stores reject
unfinished features.

## Phase 3 status (started 2026-09-29)

`@stripe/stripe-react-native` is installed, `StripeProvider` wraps the app in
`_layout.tsx` (test-mode key from `mobile/.env`, `urlScheme="uniter"` matching
`app.config.js`'s scheme), and Fill In's Join button is wired end to end with
PaymentSheet — see the table row above.

**Challenge and Enter turned out not to need any of this.** They don't run a
card payment at the moment they're pressed — the web app moves a credit hold
(Challenge) or a buy-in (Enter) out of `team_credits`, a balance the captain
tops up separately, beforehand, on its own screen
(`DuesTopUpModal`/`TeamCreditsBar`). Un-greying them is wiring two
`authedPost` calls to existing routes, not a Stripe integration — the caveat
is what happens on insufficient credit, which the web app answers by sending
the captain to a top-up sheet that isn't ported (Phase 4, the captain control
panel). **Decided 2026-09-29: they stay greyed until Phase 4.** Update
2026-09-30: **Enter** is now live — its insufficient-funds case pays the
exact shortfall "towards the buy-in" rather than opening a top-up sheet, which
also fits the App Store wording decision below. **Challenge** is still greyed:
it needs the pitch pick and the hold, i.e. the friendly flow.

**Real-device testing is still outstanding for Fill In**, and is the one thing
that can't be done from a simulator: the migration plan is explicit that both
mobile 3D Secure bugs `lib/confirm-payment.ts` exists for on the web were only
ever reproduced on a real card on a real phone. Test with a
[Stripe test card](https://docs.stripe.com/testing) that triggers 3DS
(`4000 0027 6000 3184`) before trusting this on a live key.

**How to run that test.** The deployed API runs live Stripe keys, which a
`pk_test_` key on the phone can't confirm, so payments are tested against the
web app running locally in test mode:

1. `.env.development.local` (repo root, gitignored) holds `sk_test_` /
   `pk_test_` and overrides `.env.local` for `npm run dev` only.
2. `mobile/.env` points `EXPO_PUBLIC_API_BASE_URL` at this PC's Wi-Fi address
   on port 3000. Switch it back to the Vercel URL afterwards.
3. `node mobile/scripts/ringer-test-fixture.mjs seed` — a Test-vs-Test friendly
   and one £5 ringer request, payer `testcaptain@gmail.com` (its live Stripe
   customer id is saved and cleared). **This writes to the live database** and
   the request is visible on the live Fill In feed while it exists.
4. Pay on the phone with `4000 0027 6000 3184`.
5. `node mobile/scripts/ringer-test-fixture.mjs undo` straight away.

**Testing the pay sheet is different, and messier.** A Fill In payment goes to
Uniter and never touches team credit, but a joining fee or match share is
recorded by the **Stripe webhook** (`credit_from_payment`), not by the app. A
local server gets no webhook unless the Stripe CLI forwards one
(`stripe listen --forward-to localhost:3000/api/webhooks/stripe`, with the
`whsec_` it prints as `STRIPE_WEBHOOK_SECRET` in `.env.development.local`).
Without it the payment succeeds and the sheet says it can take a minute, but
nothing is ever marked paid. With it, a test-mode payment writes real rows to
the **live** ledger (`team_credit_transactions`, `team_credits`, the
joining-fee paid column), so only test with an account in the Test team and
expect to remove those rows afterwards. There is no undo script for that yet.

**Wording (decided 2026-09-29):** every mobile payment screen names what the
money is for — "Joining fee", "vs X · your share of the pitch" — never "top
up", "credit" or "balance". The money still lands in `team_credits`. A stored
balance you add money to is what an App Store reviewer reads as a digital
wallet (Apple's own 30% payment system); a real-world pitch is exempt.

**Superseded 2026-11-10 (user):** payments work the web's way in every build — the captain's Team Money has the
web's "+ Top Up", and a shortfall in Challenge / Enter opens it pre-filled with the gap (`top-up-sheet.tsx`),
gated on `TOP_UP` in `src/store-review.ts`, now `true` (was `TEST_TOP_UP = __DEV__`). v1 runs on team credit,
which pays only for real-world events — the exempt shape under both stores' billing rules; the review notes
should say so. Set `TOP_UP = false` to go back to the named payments above.

## Shared, so never listed here

These need no row because they are not copied — both apps use the same file or the same
deployed endpoint:

- `lib/` (38 files) — reached as `@/lib/*`, the same specifier the web app uses
- `contexts/` — `AuthContext` and `RoleContext` are imported and run **unchanged**, so role
  resolution cannot drift between the two clients
- `lib/*.native.ts` — platform variants (`supabase`, `hard-navigate`). Metro prefers these on a
  phone; Next's bundler does not know the convention and keeps the plain `.ts`. One import
  specifier, right implementation per platform, no web changes
- `app/api/` (20 routes) — called over HTTPS against the Vercel deployment
- `supabase_*.sql` — one database, one set of RLS policies
