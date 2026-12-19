# Uniter — Project Brief

## Working with Codex and Claude Code

Before making changes, read `AGENTS.md` for shared development and collaboration
instructions and `docs/HANDOFF.md` for current progress and validation. This file
remains the shared product and architecture reference for both tools. Update it
when behaviour changes; record session state in the handoff. See `README.md` for
local setup. Historical plans may be superseded by the implementation.

**The first App Store / Play Store release has a narrower scope than this file
describes** — Uniter-hosted events only, team credit spent only on them and not
refundable, everything else left out of the phone app (the web stays the full
app). `docs/LAUNCH_PLAN.md` is that plan; read it before changing anything that
touches money or the store build.

**Team credit is being replaced** (user, 10 Nov 2026) by linked team accounts,
a team card and payment requests, so that Uniter holds no money; the store
release waits for it. `docs/PAYMENT_PIVOT.md` is that plan. Team Finance and
event entry by card are built on both apps. The switch is **on** on the live
site (checked 17 Dec: `/api/finance/*` answers 401, not 503), and the phone
runs them only (no credit, 28 Nov — see Linked finance below). The credit
sections of this file describe code that is still there but no longer what
the live site shows.

A football platform providing: player-team matching, matchmaking, pitch booking, and a
stats/video social space.

This file has two halves. **Vision** is the original brief — the thing being built towards,
unchanged. **As Built** is what actually exists in the repo today, which has drifted from the
brief in several deliberate ways. When they disagree, As Built wins for describing the code;
Vision wins for describing intent.

---

# Vision

## Core Concept

Users create a profile and create teams or join existing teams. Existing teams can register
on the platform and find players. Once registered, teams gather availabilities within their
team and post a game so other teams with matching availability can find it and match
together. The posting team uses a booking.com-style pitch booking platform to choose a pitch.
Once a match is fixed, Stripe takes split payments from each player for the pitch fee. A
stats/video social space lets teams and players track each other's performance, feeding
better matchmaking and player-team matching, and eventually leagues.

## Guiding constraints

- For payment and pitch booking features that need real APIs and customers, **dummy/test data**
  is fine — the point is to show how it would work.
- The goal is **an iteration that visualises the idea**, not a production platform. A large
  part of the value is identifying which functions need real technical expertise.

## Still unbuilt (from the original brief)

- **Social feed** — the scrollable stats/video feed on Home, and posting highlights to it.
- **Leagues** — tables, standings, a fixture generator.
- **Match chats** — the chat between two captains around a fixture. The **team** group chat
  is built (see Messages below); a match chat is not.
- **Video ingestion** — upload/processing/playback of match footage.
- **Availability-based matchmaking** — games are now ranked against the team's poll by time
  and (text) location (see Games that fit the poll, under Availability). Not built: real
  geographic distance, and ranking by stats.
- **Mixed social games** — open matches where individuals buy a spot in a one-off game, open
  to men and women. Teams and team games are men's or women's only until then (see Men's and
  women's below).

---

# As Built

## Home-screen icon

The installed web app uses the selected U and football artwork in the previous
home-screen icon's bright `#00E676` green (the UI remains `#008000`).
`assets/icons/` holds the source PNGs and edit prompts;
`node scripts/generate-icons.mjs` exports the committed Apple touch icon (180 px),
browser icon (512 px), and manifest icons (actual 192/512 px files). Android has a
separate padded maskable export; `app/manifest.ts` selects it. `app/apple-icon.png`
and `app/icon.png` supply Next.js metadata links automatically. The manifest keeps
standalone launch mode. Icon generation is a manual development step, not a build
dependency; changing a local icon requires deployment before users receive it.

## Navigation

Bottom nav has **three** tabs, not five:

| Tab | Route | What it is |
|---|---|---|
| Home | `/` | Role-specific dashboard + the game discovery feed |
| Calendar | `/calendar` | Every commitment, upcoming and past |
| My Team | `/my-team` | Squad, tactics, money, management |

Messages (`/messages`) and Profile (`/profile`) moved to the **TopBar** — a message icon and
an avatar menu, alongside a notification bell. Search lives at `/search`, reached from the
Transfer Market rather than Home.

**Every item in the bell leads to the screen that deals with it.** A leader answers a join
request in the panel itself (Approve / Decline per row, like a follow request); the Join
Requests row opens My Team → Members → Requests (`JOIN_REQUESTS_HREF`). `lib/join-requests.ts`
is the only place requests are listed and answered. A feed notification goes where
`notificationHref` (`lib/notification-links.ts`) says: the type decides where it can — several
rows are written by SQL triggers with a link that can't know which payment system is on —
and the stored `link` is the fallback. Pay Your Share opens Team finance, or Home on credit.

Venue managers never see this nav at all; they're redirected into `/venue/*` (see below).

### The Play page no longer exists

`/play` was removed. Its two jobs were split:

- **Discovery** (browse matches / tournaments / fill-in games) moved onto **Home**, as
  `components/GameFeed.tsx`.
- **"What am I booked into"** became the **Calendar**.

The `/play/*` **sub-routes still exist and are still used** — `/play/create`,
`/play/create-tournament`, `/play/tournament/[id]`, `/play/edit/[postId]`. Only the index
page was deleted. Don't "clean these up" without a reason; ~15 call sites point at them.

## Roles

`contexts/RoleContext.tsx` derives one of five roles, checked in this order:

- `venue_manager` — `profiles.account_type`; skips all player logic
- `admin` — `profiles.account_type`; takes precedence over team leadership
- `captain` — captains a row in `teams`, **or** is an approved member with
  `team_members.is_co_captain`
- `player` — has an approved `team_members` row
- `new_user` — signed in but teamless, or signed out

Role decides which Home renders, whether the "Your posts" filter appears on the Calendar,
and whether an action is a real button or a greyed slot. **Greyed rather than hidden** is the
house convention — a missing element shifts everything around it and breaks muscle memory
(see `components/QuickNav.tsx`). The one exception is a feature the phone build switches
off (`lib/launch-scope.ts`, below): that is hidden, because the stores reject unfinished
features.

## Launch scope (phone only)

The first store release (`docs/LAUNCH_PLAN.md`) is narrower than the web, and **only the
phone app is narrowed** — the web stays the full app (user, 26 Oct). `lib/launch-scope.ts`
reads the platform's scope from `lib/app-scope.ts` (`"full"`) or, on the phone, Metro's
pick of `lib/app-scope.native.ts` (`"v1"`). In v1 `isOn()` is false for `pitchBooking`,
`ringers`, `teamAndVenueEvents` and `venues` — `friendlies` is on in v1 too (user, 10 Dec;
the phone's `/book` opens only for Post a Match's "Lock in a pitch first"); the phone leaves those entry
points out, lists only Uniter-hosted events (`canEnterEvent`, applied in
`lib/game-feed.ts`), and renders `SwitchedOff` on `/book` and `/post-match` if reached.
`eventRingers` (ringers for a team's event entry, below) is on everywhere, v1 included
(user, 17 Dec) — the phone's Fill In lists only those.
On the web every `isOn()` is true, so the shared `lib/` changes are inert there.

**Nothing is refused by the server.** The routes run on the web side and serve the full
web app, so a phone that calls one by hand gets what the web would. The switch is about
what the store build shows, not about what the platform allows — which means the legal
"credit is a prepayment for Uniter's own events" framing in the launch plan holds for the
phone's screens only. Much of this file describes the full app.

### Co-captains

A captain can promote approved squad members to co-captain from Team Settings
(`components/my-team/CoCaptainsPanel.tsx` → the `set_co_captain` RPC). A co-captain has the
captain's authority **everywhere except appointing other co-captains** — that stays with the
person who was handed the team. They reach the `captain` role, so every captain screen and
CTA is theirs; `useRole().isCoCaptain` is the only place the two are told apart, and it
changes exactly two things — that panel, and **Leave team**, which a co-captain can press
because they have a membership row to give up and the captain hasn't (see Leaving a squad).

**Handing the team over.** Each co-captain's row in that panel has **Make captain**
(`lib/hand-over-team.ts` → `/api/team/hand-over`, captain only → the service-role-only
`hand_over_team` in `supabase_account_deletion.sql`). One transaction: the co-captain's
membership row goes and their joining-fee figures move onto the captain's copy on `teams`;
the old captain gets an ordinary approved membership carrying their own figures, so they stay
in the squad as a player; `teams.captain_id` flips; and everything filed under the captain's
id for that team is re-filed under the new one — `match_posts.captain_id`,
`challenges.challenger_captain_id`, `availability_requests.captain_id`, pending
`player_offers`. Announcements keep their author. It is how a captain leaves, and the
precondition for a captain deleting their account (see Deleting an account).

Two rules make that work without rewriting every query, both living in
**`lib/team-leadership.ts`**:

1. **"The team I run" is resolved there**, never by `.eq("captain_id", user.id)` at the call
   site — a co-captain captains no team, so that lookup finds nothing for them. Use
   `loadLedTeam(userId, cols)` (drop-in for that query) or `loadLeadership(userId)`, which
   returns `{ teamId, captainId, isCaptain, isCoCaptain, canManage }`.
2. **Anything filed under a captain's id is filed under the TEAM'S captain** — a match post,
   a challenge (`challenger_captain_id`), an availability poll, an announcement, a player
   offer — even when a co-captain pressed the button. The fixture belongs to the team either
   way, and every existing `.eq("captain_id", …)` read keeps finding it. `actingCaptainId()`
   is that lookup.

The database enforces the split independently (`supabase_co_captains.sql`): `is_team_leader()`
gates the captain-only RPCs (the two invite-code functions, `enter_own_tournament`), `isTeamLeader` in `lib/api-auth.ts` gates the API routes, and a
trigger refuses any write to `is_co_captain` that doesn't come from the captain's own session
— necessary because RLS on `team_members` is `using (true)`.

A co-captain is a squad member, so they still owe their joining fee, and losing the
membership row loses the promotion with it.

## Pages

### Home (`app/page.tsx`)

Three variants keyed off role, all sharing the same skeleton: quick-nav row → status strips
→ feed.

- **new_user** — register-a-team CTA, `TeamsPanel` (teams to join), pending join-request
  status, and the Fill In feed with Matches/Tournaments greyed to show what a team unlocks.
  Signed-out users get the same shape behind a landing hero; tapping anything raises the
  sign-up gate.
- **player** — `PlayerActionStrip` (what the captain needs from you), **next fixture only**,
  then `GameFeed` where the action is "Suggest to team" rather than entering directly.
- **captain** — join-request strip (opens My Team → Members → Requests), `SuggestionsStrip` (squad suggestions to review),
  `TeamCreditsBar`, `PollStatusTile` (poll progress **and** availability for games already
  committed to), next fixture with a
  "Manage match" CTA, then `GameFeed` with real actions (Challenge / Enter) and the captain's
  own live post pinned above.

Home deliberately shows **only the next fixture** — everything else is the Calendar's job.

### Calendar (`app/calendar/page.tsx`)

Owns every commitment the viewer has. **Upcoming always renders above Past**, and both
sections stay on screen when empty so the page keeps a fixed shape.

Filter chips: **All · Friendlies · Tournaments · Your posts · Ringer · Pitch bookings**.
"Your posts" only renders for captains.

A 📅 pill opens `components/CalendarSheet.tsx`, a month grid with a coloured dot per entry
type on each date; picking a date scopes both sections to it.

Tapping any entry opens `components/FixtureDetailSheet.tsx` — basic detail for everyone, plus
the management CTA the viewer is entitled to: **Manage match** → `/my-team/match/[matchId]`,
**Submit result**, **Manage tournament**, **Edit / Take down post**, or **Turn into Match
Post** on a booking. A tournament entry also lists the team's own games in it, each opening
`/my-team/tournament-match/[fixtureId]`.

`lib/calendar-entries.ts` merges five sources into one `CalendarEntry` shape: confirmed
friendlies (`match_posts` + `challenges` + `matches`), tournaments (`open_matches`), the
captain's still-open posts, ringer games the viewer paid into, and direct pitch bookings.

Upcoming friendlies and **entered tournaments** carry Available / Unavailable buttons on the
card and in the sheet — see Availability below. A tournament the team only *hosts* doesn't:
organising isn't entering, and an organiser buys into its own tournament like anyone else.

### My Team (`app/my-team/page.tsx`)

Squad, stats, upcoming fixtures, and the captain's control panel. The team's name heads the
page, above the icon row. The Members tab has four sub-tabs — Squad · Requests · Scout ·
Watchlist; **Requests** is where a leader approves or declines join requests
(`?tab=members&sub=requests`), and the Members icon carries a red count while any wait.
Sub-pages:

| Route | Purpose |
|---|---|
| `/my-team/players` | Squad list → individual profiles |
| `/my-team/transfer` | Transfer Market — two-sided player/team discovery, offers, join requests, friend requests |
| `/my-team/tactics` | Saved setups — shape, instructions, and optionally the players in them |
| `/my-team/settings` | **Team Settings** — team details (name, location, level, players per side, description), joining fee, invite link, co-captains (was `/my-team/team-profile`) |
| `/my-team/announcements`, `/my-team/announcement/create` | Team-wide announcements (also DM'd to the squad) |
| `/my-team/collect-availability` | Captain creates an availability poll |
| `/my-team/history` | **Settle Payments** — issuing what the squad owes, not a results archive |
| `/my-team/match/[matchId]` | Manage Match — overview / squad / payment / tactics / result tabs, plus ringer requests |
| `/my-team/match/[matchId]/result` | Submit the final score, scorers, and participating squad — load, rules and the write (incl. cross-team verification) live in `lib/submit-result.ts`, shared with the mobile app |
| `/my-team/tournament-match/[fixtureId]` | Manage Tournament Fixture — the same info / attendance / lineup / tactics surface for one game inside a tournament |

#### Leaving a squad

A red **Leave team** button sits at the bottom of My Team under every tab
(`components/my-team/LeaveTeamPanel.tsx`), and asks a second time before anything happens.
`lib/leave-team.ts` is the only place a membership is given up.

The `team_members` row **is** the membership — `RoleContext` reads it, the team chat derives
its members from it, `is_co_captain` rides on it, and the joining-fee snapshot lives on it —
so deleting it does most of the work: the leaver drops to `new_user`, falls out of the chat,
and stops appearing in the squad everywhere it's listed. What it doesn't undo splits two ways.
**Questions about games that haven't kicked off are withdrawn** — the leaver's
`match_confirmations` for upcoming fixtures and their live-poll `availability_responses`,
because an Available from someone who has left is a place claimed in a team they aren't in and
the captain reads that tally when picking a side. Answers for games already played stay: they
are the record of who played, which Settle Payments reads. **Money is left exactly as it
stands** — leaving is not how a debt is cleared, so the confirmation warns what is still owed
(`owedSummary`, the same two debts the availability gate weighs) rather than blocking, and the
captain's Payment Status keeps listing them.

The captain sees the button **greyed** with the reason, per the house convention: they hold
the team, every fixture is filed under their id, and `teams.captain_id` is immutable from a
browser session anyway. The reason points at the way out — hand the team to a co-captain,
after which they are an ordinary member who can leave. A co-captain is a squad member with a row to give up, so they leave
like anyone else — `useRole().isCoCaptain` is what tells the two apart here, the second place
it matters after `CoCaptainsPanel`. Leaving finishes with `hardNavigate` rather than a router
push, because role, team and every cached query belong to a membership that no longer exists.
The withdrawal of future answers lives in `lib/membership-cleanup.ts`, which takes the
Supabase client as a parameter so account deletion runs the same tidy-up server-side.

#### Deleting an account

Both stores require it; the web offers it too (`components/DeleteAccountPanel.tsx` at the
foot of `/profile`, `delete-account-button.tsx` on the phone's Profile).
`lib/delete-account.ts` holds the rule — `checkAccountDeletion(db, userId)`, run by the
screens on their own client and again by `/api/account/delete` on the service key. **A
captain with anyone else in the squad is refused until they hand the team to a
co-captain** (user, 26 Oct). **A captain alone in their team deletes it with them**: the
team is closed — `teams.closed_at`, never a delete, because team credit, the ledger,
payments and results cascade off `teams` — and the teams read policy
(`supabase_account_deletion.sql`) hides closed teams from every browser and phone query,
so every team list drops it with no filter at the call sites. Its leftover credit is
forfeited; its pending join requests, invitations and offers go. That is refused while the
team still has an entered event, a live post or a match ahead. Venue and admin accounts
are refused and closed by staff. A refused button is greyed with the reason, not hidden.

It anonymises rather than erases, because the ledger, payments, bookings and results
reference the user's id and Uniter must keep money records. The route leaves the squad (the
Leave team tidy-up plus every membership row, chat state, offers, friend requests, watchlist
entries and the person's notifications), deletes their Stripe customer (taking the saved
card), nulls every personal profile field, renames them "Deleted player" and sets
`account_type = 'deleted'` — the Transfer Market and search list only `'player'` accounts,
so they drop out of both — then replaces the auth email, removes their sign-in identities
(`delete_auth_identities`, so a Google account can register afresh) and soft-deletes the
auth user so its row, and every foreign key to it, survives. What they owe the squad stays
owed, and team credit is not refunded. Messages they sent remain, under "Deleted player".

#### Privacy policy and terms

`/privacy` and `/terms` (`app/privacy`, `app/terms`, shared frame
`components/LegalPage.tsx`) are public, static pages — exempt from `ProfileGate` and the
venue redirect. Who runs Uniter, the address, contact email and minimum age live once in
`lib/legal.ts`, which both apps and both documents read; the phone opens the web pages
(`PRIVACY_URL` / `TERMS_URL`) rather than holding a copy. Linked under the sign-up buttons
(`SignUpAgreement`) and at the foot of Profile on both apps. **The privacy policy lists what
the code collects and every service data goes to** — Supabase, Stripe, Vercel, Expo, Google
sign-in, Google Maps (both apps' maps; a device location chosen there stays on the device,
the phone's is approximate only); no analytics, ads or push. Adding any of those means
updating it, and the Play data-safety form. The terms' team-credit section must agree with
`TEAM_CREDIT_NON_REFUNDABLE` and `TEAM_CREDIT_CAP_PENCE` (`lib/team-credit-terms.ts`).

#### Team details, and the two multi-select answers

Everything `/my-team/create` asks at registration is editable afterwards in Team Settings
(`components/my-team/TeamDetailsPanel.tsx`) — name, location, level, players per side,
description. The equivalent for a player is the **Edit Profile** sheet on `/profile`
(`components/EditProfileSheet.tsx`), which edits every answer registration collects: name,
positions, experience, age group, gender, games per month, preferred type of football. Both
are reached by people who already answered these questions once, in a hurry.

Two of those answers are **several answers**, and both follow the same shape
(`supabase_multi_select_preferences.sql`):

| | Scalar (unchanged) | Array (the full answer) |
|---|---|---|
| Team | `teams.format` | `teams.formats` |
| Player | `profiles.position` | `profiles.positions` |

The scalar is the **primary** value and is always `array[1]`, written on every save. That is
what keeps the change cheap: `teamSizeFromFormat` still sizes a tactics board from
`teams.format`, a card with one line of room still prints one position, and nothing that
never heard of the array had to be rewritten. `lib/team-options.ts` and
`lib/profile-options.ts` are the only places either pair is read or written — they also hold
the option lists the registration forms use, so the two forms can't drift — and both fall
back to the scalar, so the app works before the migration is run and simply offers one
choice. The filters that used to compare the scalar (Transfer Market, `/my-team/players`,
`TeamsPanel`) now ask "does this row include the filter", so a CM/CAM player shows under
both. `MembersTab` and `StatsTab` still read the primary only.

`lib/optional-column.ts` is how a query or update names a column that may not exist yet:
it runs the statement, and re-runs it without that column if Postgres objected to it by
name. That is the house "missing migrations degrade" rule made reusable.

#### Tournament fixtures

A tournament is **one commitment but several games**. The commitment is the `open_matches`
row — one buy-in, one Calendar entry, one availability answer. The games are
`tournament_matches` rows, drawn up by the organiser on `/play/tournament/[id]`.

`/my-team/tournament-match/[fixtureId]` is the per-game surface, deliberately the same shape
as `/my-team/match/[matchId]`: the captain picks a formation and lineup, everyone else reads
it, and both see the kickoff slot, referee and score. Two things it does **not** duplicate:

- **Availability is per tournament, not per fixture.** The squad answers once for the day
  against `open_match_id`; the page shows that tally and lets the viewer change their own
  answer, but never asks a second question.
- **Results belong to the organiser.** Scores go in on `/play/tournament/[id]` and nowhere
  else, so there's no Submit Result here — only the score once it exists.

Reached from all three places a friendly's manage page is: the tournament's schedule rows,
the Calendar (`FixtureDetailSheet` lists the team's own games under the tournament entry),
and My Team's Manage Match tab — all through `components/TournamentFixtureList.tsx`.
`lib/tournament-match.ts` is the only place a fixture, its team-side test, or its saved plan
is read or written.

#### Invite links

A captain's team has one invite link, `/join/<code>`, minted on first view of Team Settings
and rotatable from there. Opening it **joins the squad directly** — no join request to
approve, because handing over the link *is* the approval. The code is a bearer token, which
is why it's a secret rather than the team uuid and why resetting exists.

`app/join/[code]/page.tsx` serves two arrivals from the same URL: signed out gets a team
preview plus Create account / Sign in (the code rides on `?invite=`, with a localStorage
backstop for an email-confirmation round trip); signed in redeems on mount and the page is
the receipt. Auth pages never join — they redirect back to `/join/<code>`, so one screen
decides what an invite means.

A link join writes the same approved `team_members` row the Approve button writes, so the
joining-fee snapshot and welcome DM fire unchanged — the new member still owes the fee.
Refused cases (captains, players already in a squad, venue accounts) are plain sentences,
not errors; one approved membership per player is an invariant `RoleContext` depends on.

### Signing up

Two doors, one profile. `/register` asks everything at once behind an email and a password.
**Continue with Google** (`/login` and `/register`, `lib/google-auth.ts`) can't: Google hands
back a name and an email and no idea what position anyone plays. So it lands on
`/auth/callback`, which decides only where the account belongs — **no `profiles` row →
`/welcome`**, venue → the portal, otherwise the invite or Home — and `/welcome` asks the same
questions `/register` does and writes the same row. `components/RegistrationFields.tsx` is
that question markup and `lib/register-profile.ts` is that insert, shared by both screens for
the same reason `lib/profile-options.ts` holds the option lists: two copies would drift.

**A session without a profile is a real state**, because Google creates the account the
moment consent is given — close the tab on `/welcome` and you come back signed in and
profile-less. `RoleContext` reports it as `profileMissing` (never on a *failed* lookup, only a
genuinely absent row) and `components/ProfileGate`, mounted app-wide, sends that account back
to `/welcome` from anywhere but the sign-up screens. Half a profile would be worse than none:
a player with no position is invisible to every Transfer Market filter.

The session itself is never read off the URL by hand. The client is on supabase-js's default
**implicit** flow, so the fragment is parsed in the browser and there is no server callback
route — adding one would mean moving the whole app to PKCE. There is **no migration**: the
`profiles` insert policy and the `account_type` guard already allow exactly this row.
Switching the provider on is dashboard work, in `docs/GOOGLE_SIGN_IN.md`.
The phone does the same round trip in the system sign-in browser and returns to
`uniter://auth/callback`, which must be on Supabase's redirect allow-list
(`docs/GOOGLE_SIGN_IN.md` → The phone app).

**Matching by email only works for a confirmed one, and for the same address.** Supabase links
a Google identity to an existing user only if that user's email was verified. Email
confirmation is off on this project, which makes Supabase auto-confirm every address at
sign-up — so a member registered with their Gmail is matched automatically. One registered
with any other address (university, Hotmail, a typo, a made-up one) gets a second user id and
none of its squad. **Connect Google** on `/profile`
(`components/SignInMethods.tsx` → `linkIdentity`) is the way through: it attaches Google to
whoever is *signed in*, so the registered address stops mattering — sign in with the
password once and the Google button finds that account afterwards. `/welcome` warns that
finishing it makes a *new* account, because the app can't detect the collision itself:
`profiles` holds no email and the browser can't read `auth.users`.

### Book (`app/book/page.tsx`)

Booking a pitch outright, no opponent needed. The browser (`BookPitchPanel`) and the phone
(`mobile/src/app/book.tsx`) only pick the pitch, the hour and how to pay; the resulting
bookings are listed on the Calendar, not here. A booked pitch can be turned into a
**secured match post** that any team can join immediately, with no credit hold.

**Booking runs on the server** (`/api/book/pitch`). It reads the price from `pitches`, checks
the hour is still free with `lib/pitch-day.ts` — the same rule the day grid draws — takes the
money and only then writes the `pitch_bookings` row. Four methods, none of them team credit
(user, 2 Dec): `team_card` (a team leader pays with the team card saved in Team finance —
also how `/play/create-tournament` pays for its block), `saved_card` (charged off-session; `REQUIRES_ACTION` sends the
payer to the card form), `intent` (a PaymentIntent tied to that pitch, date and hour by its
metadata) and `card` (that intent confirmed — verified and booked, idempotent on the intent id,
refunded if the hour was taken meanwhile). `autoPost` makes the booking a secured match post in
the same request, for Post a Match's "Lock in a pitch first". It used to be the browser that
inserted the booking, price included, and `/api/book/pay-credit` capped the debit at that
client-written price — so a booking could be made at any price. `/play/create-tournament`
books its block through the same route (`hours` + `tournamentTitle`, team account only), and
`/api/book/pay-credit` is gone. "Turn into Match Post" on a Calendar booking is
`/api/book/post`.

**Card bookings are charged on the venue's own Stripe account** (user, 2 Dec), the way a
payment request is charged on the team's: the money is the venue's from the start, Stripe
pays it out and takes its processing fee from the venue, and Uniter's fee (if any) is the
application fee. So `intent` answers with the venue's `stripeAccountId`, the card form
confirms on that account (`stripeForAccount` on the web, `onStripeAccount` on the phone) and
`card` sends the id back; `saved_card` copies the payer's saved card onto the venue's account
for the charge. There is no "save this card" on a booking — it would be saved on the venue's
account. A venue whose account can't take payments yet can't be booked by card
(`VENUE_NOT_READY`). A team-card booking is a `spend` row in `team_finance_entries`; if the
team card's bank wants an approval the route drops the payment (`REQUIRES_ACTION`) and the
leader pays by their own card instead.

**Who may write a booking** (`supabase_pitch_bookings_lockdown.sql`): the server, or the venue
that owns the pitch — its calendar, manual bookings and payment marks. Only the server sets
`stripe_payment_intent_id` or `post_id`. `pitches` are writable only by their own
`venue_owner_id`, who can't change the owner, Connect account, `payouts_enabled`,
`is_verified` or `rating`. Before this, `pitches` and `pitch_bookings` were both
`update using (true)` — anyone could re-price any pitch, which the server routes read.

**Only verified pitches can be booked** (`pitches.is_verified`): `/api/book/pitch` and
`/api/challenges/accept` refuse any other, and every pitch picker on both apps filters to
them. A pitch registered at `/pitches/register` starts unverified; staff flip the flag in the
Supabase SQL editor (`update pitches set is_verified = true where …`) — the lock-down keeps
a venue from doing it to itself, and there is no admin screen for it yet.

**A secured post has to rest on a booking paid through Uniter** (`lib/secured-booking.ts`):
made by one of the posting team's leaders, paid, not cancelled, no dearer than the pitch's list
price for its length, and carrying proof only the server can write — a Stripe intent id or a
`booking_capture` ledger debit. A venue's own manual booking, or one on a pitch the booker
registered themselves, has neither. Secured posts are written only by `/api/book/pitch` and
`/api/book/post`; the lock-down refuses one from a browser.

### Maps

Google Maps, switched on by `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` (+ a Map ID). Setup and the
Cloud side are in `docs/GOOGLE_MAPS.md`. Without the key every map shows a "not switched on"
panel and the lists carry on. Three map screens and one link:

- **Home → Find Matches → List | Map** (`?view=map`, `components/GameMapView.tsx`): the
  same matches and events the feed is filtered to (type, men's/women's, date). A tap opens
  that game's own feed card, action included, with distance and Directions. Below it is
  every game, nearest first. Fill In stays a list.
- **Book a Pitch** (`BookPitchPanel`) and **Find a Pitch** (`/pitches`, also Post a Match's
  ranked picker): `components/PitchMap.tsx`. Lists sort nearest first once a location is set.
- **Directions** (`components/maps/DirectionsLink.tsx`) on every pitch card, map card and
  the Calendar's `FixtureDetailSheet` for an upcoming fixture. It is Google's
  `maps/dir/?api=1` URL, which opens the Maps app on a phone and needs no key.

The pieces: `lib/maps.ts` (pure: distance in miles, `directionsUrl`, `coordsOf`, shared
with the phone), `lib/google-maps.ts` (the only loader of the Maps JS API, and the
session-cached geocoder), `lib/map-origin.ts` (the location searched from — the device, or a
typed postcode — one per browser tab, in sessionStorage), `lib/use-place-coords.ts`,
`lib/game-locations.ts` (where a game is: a post at its **first** pitch option, an event at
its pitch or typed `venue_address`), and `components/maps/` (`GoogleMap`, `LocationBar`).
Pins are drawn by `GoogleMap`. What a tap opens is drawn as an ordinary app card under the
map, not a Google popup.

**Positions are never written back.** A pitch with `lat`/`lng` uses them. One without
(everything registered since the seed) is geocoded from its address in the browser and
cached for the session, because Google's terms forbid storing geocoding results. **The device
location never reaches the server** — the privacy policy says so; keep it true.

**On the phone** (`mobile/`): **Directions** (`components/directions-button.tsx`, the same
`directionsUrl`) on the feed's event and match cards, the event page and the Calendar fixture
sheet — JS only, from OTA `64e04937` on 0.2.0. **The map** needs app version **0.3.0**
(`react-native-maps` + `expo-location`, native): Home's feed gets the same **List | Map**
switch (`components/game-map.tsx`, state not in a URL), with `location-bar.tsx` and
`src/map-origin.ts` (memory only, for the app session). Google Maps on Android needs
`GOOGLE_MAPS_ANDROID_API_KEY` at **build** time (EAS env); a build without it shows a panel
instead of the map, because Google's SDK crashes the app on a missing key
(`extra.mapsAndroid`). iOS shows Apple Maps unless `GOOGLE_MAPS_IOS_API_KEY` is set.
Location is **approximate only** (`ACCESS_FINE_LOCATION` blocked) and asked for only on
"Use my location". Addresses are looked up on the server, not on the phone — Android's
geocoder refuses without the location permission — through **`/api/geocode`**
(`lib/geocode.ts` is the client): signed-in callers, 40 calls / 10 min, Google's Geocoding
API with `GOOGLE_MAPS_SERVER_API_KEY` (server-only), answers cached in memory for a day and
never stored; 503 without the key. Setup: `docs/GOOGLE_MAPS.md` → The phone app.

### Messages / Profile

- `/messages` — the inbox: **one team group chat pinned above the 1:1 threads**. Payment
  reminders and announcements still arrive as DMs. Match chats are not built.
- `/messages/team` — the **team group chat**. Its membership is *derived*, never stored: the
  captain plus every approved `team_members` row, so approving a squad member or a join
  through the invite link puts them in the chat with nothing to write, and losing the
  membership row takes them out. `lib/team-chat.ts` is the only place
  `team_chat_messages` / `team_chat_members` are read or written.
  `team_chat_members` holds only what the derivation can't know — **muted**, **left**, and
  how far this person has read — and the row is created lazily, so most of a squad never has
  one. **Muting** stops the chat contributing to the inbox count and the TopBar dot; it does
  not hide the chat. **Leaving** freezes it: the leaver keeps the history up to `left_at`,
  receives nothing after it, and the database refuses their posts (`can_post_team_chat`).
  Their inbox row is greyed with a Rejoin rather than removed, per the house convention, and
  rejoining is theirs to do for as long as they're in the squad.
  New messages arrive by **polling every 5s while the tab is visible** — Supabase realtime
  isn't enabled on this project.
  RLS here is deliberately stricter than the rest of the prototype's `using (true)`: only
  the squad can read a team's chat, and only a squad member who hasn't left can post.
- `/profile` — profile info, **Edit Profile** (every answer sign-up collected — see Team
  details above), saved payment method (Stripe SetupIntent), season stats, badges,
  highlights. The stats are display-level; there's no ingestion pipeline behind them.

### Venue portal (`app/venue/*`)

A separate app for pitch owners with its own layout and nav. Venue managers are
hard-redirected here from any player route. The sidebar has three sections:

| Section | Items |
|---|---|
| Calendar | one entry **per pitch** → `/venue/calendar/[pitchId]` |
| Manage matches | Bookings (`/venue/bookings`), Progress (`/venue/open-matches`) |
| Manage venue | Customers, Reports, Settings |

Academy and Store sit below the sections, not yet filed under one.

**Each pitch has its own calendar.** Its columns are days — a week of them, or one in the Day
view — never pitches side by side. `/venue/calendar` is still where login, invites and the
player app send a venue manager, so it opens the first pitch's calendar; "first" is the order
`lib/venue-pitches.ts` returns (by name), which the sidebar uses too. The Day/Week choice and
the date carry over when switching pitch. A booking's colour is its **kind** (Uniter booking,
manual, tournament, league, open match), drawn as a solid block inset from its neighbours so
back-to-back bookings read as separate.

**Payout account** (Settings → Payouts, `components/VenuePayoutPanel.tsx`) is
linked inside the portal, not by a redirect: `components/ConnectOnboardingSheet.tsx`
(Stripe's embedded onboarding, the same sheet Team finance uses), fed by
`/api/connect/create-venue-account` with `embedded: true`. Without that flag
the route still returns Stripe's hosted link — the sheet's fallback. It is the
same kind of account as a team's (Stripe covers losses, full Stripe dashboard
under the venue's own login), one per venue per Stripe mode in
`venue_payout_accounts` (`lib/venue-account.ts`). Once Stripe can take card
payments on it the tab is one row naming the bank, opening sort code, last 4,
payout schedule and a link to the Stripe dashboard
(`/api/connect/account-status`). **Card bookings are paid straight to it**
(user, 2 Dec) — see Book.

**A slot holds one booking.** The calendar's manual booking and event listing run
`findBookingClash` (`lib/pitch-day.ts`) before writing, and refuse anything that overlaps a
booking already there; `/api/book/pitch` has always refused a taken hour. It's a check in
the page, not a database constraint. **Cancel Booking only marks the row cancelled**: it
refunds nothing on a card-paid Uniter booking, and cancelling an event's block leaves the
`open_matches` listing live (found 12 Dec, not yet decided).

**Settings saves say what happened.** Every tab reports a failed write instead of showing
"Saved". Opening hours (Schedule) live in `pitch_availability`, created by
`supabase_venue_hours.sql` with owner-only writes — until it is run the tab says so and every
pitch stays open 07:00–22:00. Closures (Holidays) are written to `pitches.blocked_dates`, and
`lib/pitch-day.ts` reads them, so a blocked date closes those hours for booking.

The portal uses the player app's light theme and green (`accent` fills with white text,
`accent-ink` for green text). Hard-coded dark surfaces and the old `#00E676` are gone — use the
tokens. The venue layout cancels the root `<main>`'s `.pb-nav` (`.venue-shell`), since there is
no bottom nav here, so `.h-venue-pane` is exactly the viewport.

### Admin

`/admin/finance` — reconciliation view over the credit ledger and Stripe transfers.
`/admin` is the hub of every event this admin hosts, `/admin/create` posts one, and
`/admin/posts` moderates the teams' match posts (take-down via `/api/posts/take-down`).

**On the phone a staff account gets the admin hub and nothing else** (user, 17 Dec): the
root layout's Gate keeps `role === 'admin'` on `/admin` (Hub · Host an event · Posts,
`mobile/src/app/admin/`) and an event's page, `/tournament/[id]`, where
`mobile/src/components/admin-event-tools.tsx` adds the organiser tools for Uniter's own
events — takings, schedule (match length + break, previewed), results, remove a team, take
down — with the web page's writes and routes. No tabs, Home, Calendar or Profile; Sign out
is on the Hub. Also there: inviting teams (with a discount), player ratings (1–10, in a
folding list) and **per-fixture stats** — who played, goals, assists, yellow/red cards
(`admin-fixture-stats-sheet.tsx` → `tournament_match_players`), saved with the score.
`lib/stats.ts` folds those rows into every player's and team's record beside friendlies.
Left on the web: Finance, adding one fixture by hand, re-rolling a referee.

**Event revenue counts card payments only** (user, 17 Dec): `lib/event-revenue.ts` asks
`/api/admin/event-revenue` (staff only), which sums the `spend` rows entries write to
`team_finance_entries`, net of refunds, and reports the buy-in under each charge (the
payment fee taken off). Entries paid from team credit before 2 Dec are not counted.

`/admin/create` uses the app's own `DatePicker` / `TimePicker` for the date and the
block's start and end, not the browser's native `date`/`time` inputs — staff post these
from a phone like everyone else, and the native controls read differently on every
browser. The two clocks run with `minuteStep={5}`, because a booked block is not always
a whole hour.

### Generating a schedule

The organiser of an event (`/play/tournament/[id]`) is asked **how long a match runs**
and **how long the break between matches is** before generating one. Kickoffs are laid
out as `start + i × (match + break)` — the booked block is no longer divided by the
number of fixtures, which produced slots nobody had agreed with the venue. The panel
shows what the settings would produce (`n games · 18:00 – 20:25`) before anything is
written, and if that runs past the booked end time it says by how much and offers the
longest match length that still fits.

The **break** only decides where kickoffs land and isn't stored. The **match length**
is a fact about each game, so it is written to `tournament_matches.duration_minutes`
(`supabase_tournament_fixture_duration.sql`) and every viewer's schedule shows a finish
time under the kickoff. A fixture added by hand takes the same length, and its kickoff
is picked on the same clock dial as everywhere else. Without the migration the schedule
still generates — the finish time is simply absent.

**Taking Uniter's own event down.** An admin-hosted event is cancelled from the event page
itself (`/play/tournament/[id]`), where staff see a take-down box under the organiser
controls. It goes through `/api/events/take-down`, which flips `open_matches.status` to
`cancelled` — every feed and calendar query already filters that out — and then refunds
every buy-in with the `refund_event_buyin` RPC, which reads what each team **actually**
paid off the ledger (an invitation discount never reaches the listing) and is idempotent, so
a repeated take-down cannot pay twice. Pending invitations are cancelled and each entered
captain gets a bell notification carrying the reason and their refund. The route refuses
anything without `organiser_admin_id` — a team's or a venue's event is their fixture and
their money — and the button hides once kickoff has passed, since football that happened
can't be refunded.

**Removing one unwanted team from it.** The narrow version of the same thing, for an event
that should still go ahead without a particular entrant. On the same page, staff see the
entered teams as a row each with a **Remove** button, behind the same three conditions as the
take-down box (staff, `organiser_admin_id`, before kickoff). `/api/events/kick-team` refunds
that team's buy-in with the same `refund_event_buyin` RPC **before** deleting its
`open_match_teams` row, so a failure leaves the team still entered and the removal retryable
rather than out of the event and out of pocket; a `full` listing goes back to `open`, freeing
the spot. Undoing an entry is more than the row: it also withdraws the squad's availability
answers for the event, deletes the fixtures that team was drawn into and un-assigns referees
drawn from its squad, cancels its pending invitation, and deletes the money the squad had yet
to be asked for (pending `replenish` `player_payments`, unreceived `payment_collection_status`
rows). Anything already paid stays where it is. The captain gets a bell notification carrying
the reason and the refund. The organiser regenerates the schedule afterwards.

## Men's and women's

Two separate facts (`supabase_gender_categories.sql`):

- **`profiles.gender`** — who the player is: `male | female | non_binary | prefer_not_to_say`,
  or null for a player who registered before the question existed
  (`supabase_gender_non_binary.sql` widens the check). `components/GenderPrompt`
  (mounted app-wide) asks that player once; "prefer not to say" is a real answer and ends it.
  A non-binary player is treated exactly like one who preferred not to say: no default
  category, never refused a fill-in (`categoryForGender` in `lib/gender.ts`).
- **`gender_category`** on `teams`, `match_posts`, `ringer_requests` and `open_matches` —
  which competition a team or game is in: `male | female`. There is no mixed category;
  mixed will be the individual-spot social games, which aren't built.

The **database enforces who may take part**, with triggers, so every route and RPC obeys it:
a match post or ringer request is always its team's category (a male team can only post male
games); a team-hosted tournament is its host team's; only a team of an event's category can
enter it (`open_match_teams`) or accept its post (`challenges`); and a team can't change
category while it is entered in, or hosting, an upcoming event — its open posts and ringer
requests move with it otherwise. Uniter and venues choose the category when they create an
event; `/admin/create` and the venue calendar make it a required choice. The routes that take
money check first (`lib/gender-entry.ts`) so the refusal comes before a charge and in plain
words: `/api/tournaments/join`, `/api/challenges/accept`, and `/api/ringer/create-intent` (a
player whose own answer is the other gender can't fill in; prefer-not-to-say can). The
category is self-declared and a leader can change it, so this rests on honesty — staff's
Remove button on an event is the fallback.

**What you see is a default, never a wall.** Feeds open on the viewer's team's category, or
their own gender if they have no team, and anyone who preferred not to say sees everything
(`lib/viewer-gender.ts`). Men's · Women's · All chips widen it: the game feed (all three
sections share one), Fill In, the Teams list and both sides of the Transfer Market (filtered
in the query, since it stops at 30 rows). A game the viewer's team can't take is still
browsable under All with its action greyed — "Women's teams only". `lib/gender.ts` holds the
labels and tests and is pure, so server routes share it; a row from before the migration
reads as male, which every team and game then was. Joining a squad is not gated: the rules
gate teams, not people.

## Availability

Two records, one question — "am I playing?". `lib/event-availability.ts` is the only place
that reads or writes either.

- **The poll** (`availability_requests` / `availability_responses`) asks which of several
  **proposed** dates a player could make. A captain creates one from `PollStatusTile` or
  `/my-team/collect-availability`. A team has exactly one live poll; posting new dates
  replaces it. Creating one rings the bell for the rest of the squad
  (`availability_poll`, opening Home).
- **The fixture answer** (`match_confirmations`, status `confirmed | declined | pending`)
  is per game and stays editable up to kickoff. A friendly keys off `match_id`, a tournament
  entry off `open_match_id` (`supabase_event_availability.sql`) — a tournament has no
  `matches` row.

**The poll is optional.** A captain who takes a match off the feed or enters a tournament
outright never runs one, so committing the team is what raises the question:

- Accepting a challenge writes a pending row per squad member on both sides
  (`ChallengePanel`).
- Entering a tournament does the same (`/api/tournaments/join`), as does creating one and
  entering your own team (`/play/create-tournament`).
- Both then call `seedAvailabilityFromPoll`: if a live poll proposed **that same date**, its
  answers carry straight over — a yes becomes Available, an answer that skipped the date
  becomes Unavailable, a non-reply stays pending. Nobody is asked the same question twice.

Everyone in the squad sees the same list, wherever they are: `AvailabilityList` on Home
(inside `PlayerActionStrip` for players, `PollStatusTile` for the captain, who is a squad
member too), and `AvailabilityButtons` on each Calendar card and in `FixtureDetailSheet`.
The captain's copy carries the squad's tally per game (`loadSquadAnswers`), and
`/my-team/tournament-match/[fixtureId]` shows the same tally as a named list when the captain
is picking a lineup for one of the tournament's games. The tally on Home **is** the named
list: `loadSquadAnswers` returns who answered, not just how many, and tapping
"*n* available · *n* out" expands the two groups of names in place. It's one query per
surface either way — the names ride along with the count rather than being fetched on the
tap — and the line is inert until somebody has actually answered.

Settle Payments reads the fixture's own answers first and falls back to the poll only when
nobody answered the fixture (`SettlePaymentsModal`).

### Games that fit the poll

Before posting a match, a captain should see whether one that suits the squad already exists.
`lib/availability-match.ts` is the one place a game is scored against a team's live poll —
pure, shared by the feed, Post a Match, the server and the phone.

- **What counts as availability**: the poll's dates still ahead. Once anyone has answered,
  only dates at least one player said yes to; before anyone has, every proposed date.
- **Time decides the tier**: *exact* (kickoff within 1h of a poll slot), *close* (within 3h,
  or the same day), *near* (within 2 days). Further away is no fit. Times are London wall
  clock; dates go through `toDateKey`, so legacy display dates work.
- **Location only ranks, never hides.** Team and poll locations are free text and only
  pitches have coordinates, so "near" means sharing a postcode district or a place word
  (score 2) or a postcode area (1) between the slot's location (else the team's) and the
  game's pitch names, addresses, `team_location` or an event's `venue_address`. "London"
  and other filler words don't count. Real distance needs geocoding — not built.
- **Order**: tier, then location, then time gap, then how many said yes.

**On Home** (`GameFeed`) a **Fits your availability** section sits above Matches and
Tournaments, mixing both kinds best-first, each card badged (MATCHES / CLOSE TO / NEAR
AVAILABILITY) with the poll slot it fits ("Your poll: Sat 19 Dec 18:00 · 6 available ·
1h later · same area"). Only games the team could take are lifted — right category, not
entered, not full; they leave their usual section rather than appearing twice. Players see
it too, with Suggest to team. **On Post a Match** (`ExistingFitsHint`) the exact/close fits
are listed above the form with a link to Home; nothing renders when there are none.
The phone has both: `mobile/src/components/game-feed.tsx` and `existing-fits-hint.tsx`.

**The bell** (`lib/availability-alerts-server.ts`, type `availability_match`): when a
match post or event is created, the captain and co-captains of every team whose live poll
it fits at *exact* or *close* (`NOTIFY_TIERS`) are told — same category only, never the
poster/organiser or a team already entered, never a closed team. Once per leader per game
(the link names the game: `/?game=<postId>` or `/play/tournament/<id>`). The server
routes that write posts (`/api/book/pitch` autoPost, `/api/book/post`) call it directly;
the pages that insert from the browser — Post a Match, Create Tournament, `/admin/create`,
the venue calendar — call `announceNewGames` (`lib/game-feed.ts`) →
`/api/availability/alerts`, which only announces games the caller created. **A new place
that creates a post or event must do the same**, or its games never ring the bell. It is
best-effort: a failed alert never fails the post. A poll created *after* a game was posted
raises no alert — the feed section covers that case.

### Voting available is gated; voting unavailable never is

A player who owes the team money can't put themselves forward for a game. Two debts count,
and `lib/availability-gate.ts` is the only place either is weighed:

1. their **joining fee** (`lib/joining-fee.ts`), and
2. their **share of games already played** — outstanding `payment_collection_status` rows
   (`included`, not `received`) for that team. Settle Payments only issues a request for who
   *did* play, so every open row is a past game and no date filter is needed.

Both are the same charge in the end — paying either is a top-up into team credit — so they're
asked for in one breath and paid through the same Top Up button. `owedSummary()` names
whichever apply, so no two surfaces describe the debt differently.

**Only the "available" half is gated.** Ruling yourself out claims no place and costs the team
nothing, and blocking it turned a real "I can't play" into a silence the captain read as
"hasn't replied" and chased. So Available greys out with the reason under it while Unavailable
stays live (`AvailabilityButtons`); on the poll, picking dates is the gated half and
"unavailable for any of these" always sends (`AvailabilityModal`). A blocked player can still
**deselect** a date they'd already picked, because the "none of these" answer is only reachable
with nothing selected — leaving it disabled trapped them with an answer they could neither send
nor clear.

The gate is **client-side only**: nothing in RLS or an API route enforces it, exactly as before.
Every card in a list asks the same question at the same moment, so `loadAvailabilityGate`
shares the **in-flight** promise per `teamId:playerId`. Never a settled one — the answer
changes the instant the player pays, and a cached "still owes" would leave the buttons greyed
after they had.

## Payment model

This is the area that diverged **most** from the brief. The brief says "split payments from
each player at match confirmation". What's built is a **two-phase credit model**, because
collecting from 10–22 people is far too slow and failure-prone to gate a booking on.

**Booking runs on team credit. Settlement runs on individual payments.**

1. **Hold** — the posting team's full pitch fee is earmarked from `team_credits`
   (`balance_pence` / `reserved_pence`) when the post goes live.
2. **Capture & settle** — on match confirmation the hold is captured and the challenging
   team's half is transferred team-to-team.
3. **Replenish** — each player who actually played refills their own team's credit. Either
   they top up manually, or their **saved card is charged off-session** at roster lock
   (`supabase_card_on_file.sql`).
4. **Venue payout** — a pitch booking, a friendly's pitch and a venue's event entry are
   direct charges on the venue's own connected account, so the money never passes through
   Uniter. One connected account per venue (`lib/venue-account.ts`).

**Every team payment is now by team card** (user, 2 Dec): pitch bookings, friendlies and
every event entry — whatever `NEXT_PUBLIC_FINANCE_MODE` says. Steps 1–3 above describe the
credit ledger that is still in the code (and the web's money row while the switch is off);
nothing a team pays for adds to or spends it any more.

Everything is in **pence**, everywhere. Uniter's per-transaction fee lives in
`lib/uniter-fee.ts` and is currently **0** — the rate is being agreed with partners. It was a
bare `0.05`/`1.05` literal at nineteen sites; the constant is now the only place it exists,
and at 0 the fee lines hide themselves rather than printing "£0.00 (0%)". `unitr_fee_pence`
on `player_payments` / `pitch_bookings` is a snapshot, never recomputed, so changing the rate
cannot rewrite what someone already paid.

Uniter's actual revenue in the pilot is the **buy-in on admin-hosted events**: the ledger's
`booking_capture` row carries `open_match_id`, so a capture against an `open_matches` row with
`organiser_admin_id` set is money that stayed with the platform. `/admin/finance` reads it
that way rather than inferring it as a residual. Cancelling such an event writes the money
back as a positive `buyin_refund` row against the same listing, and both `/admin/finance`
and `lib/event-revenue.ts` net the two per team — a fully refunded team stops counting as a
paying entry rather than leaving the cancelled event still claiming revenue.

Variants:
- **Friendlies** (`lib/friendly-server.ts`, user 2 Dec) — each team pays its half of the
  pitch with its team card, straight to the venue: the challenger's first, with its leader
  present (a bank approval is shown to them), and only then is anything written and the
  poster's half charged off-session. If the match can't stand — taken meanwhile, the slot
  gone, the poster's card refused — the challenger is refunded. A post can only be accepted
  while the venue can take cards and the poster has a team card.
- **Secured posts** — the poster already booked and paid for the pitch (`/api/book/pitch`), so
  the challenger's half is a direct charge on the **posting team's** linked bank account,
  paying them back; refused until that team has linked one.
- **Tournaments** — a flat per-team buy-in is charged to the team card at entry; the squad
  settles their shares afterwards in Settle match fees. Invitations can carry a per-team discount. Entry is written in
  exactly two places (`supabase_tournament_entry_lockdown.sql`): `/api/tournaments/join` for
  anything paid, and the `enter_own_tournament` RPC for an organiser fielding a team in their
  own tournament, where there is no buy-in to take. `open_match_teams` takes no client
  inserts — an open policy there meant a team could enter a paid event for free.
- **Ringers** — in a friendly, a guest pays Uniter a **flat £5 by card**. It never touches team credit or the
  pitch split, and a ringer is excluded from settlement via `match_confirmations.is_ringer`.
- **Event ringers** (user, 17 Dec; `lib/ringer-server.ts`, `supabase_event_ringers.sql`) — a
  team leader whose team is entered in an event posts a ringer request on the event's page
  (phone: `event-ringer-panel.tsx`), from entry to kickoff: spots, positions, and a **price
  they choose** (£0–£50), public in Find Games → Fill In or invite-only, plus invitations to
  named registered players (`ringer_invitations`, bell notification). The ringer pays it as a
  **direct charge on the team's linked Stripe account** plus the payment fee — Uniter holds
  nothing — so a paid request needs Team finance's bank account (`/api/ringer/request`
  refuses without one); £0 joins without paying. `/api/ringer/create-intent` and
  `/api/ringer/join` branch on the request's `open_match_id`; `finalizeEventRinger` (also run
  by the Connect webhook, idempotent on the intent) writes the signup, a confirmed
  `is_ringer` answer for the event, a `ringer` row in `team_finance_entries` (the tracked
  balance) and tells the leaders; it refunds the card if the spot has gone. Someone in the
  squad or in another team entered in the same event can't ring. Settle match fees leaves
  ringers out. **Taking the event down refunds every paid ringer** (`refundEventRingers`,
  run by `/api/events/take-down`): on the team's account, a negative `ringer` row off its
  balance, the signup marked `refunded`, the ringer told; open requests and invites are
  cancelled. Idempotent, so taking it down again retries a failed one. The processing
  fee Stripe kept is the team's loss. Not done: refunding a removed team's ringers
  (the team, as seller, refunds from Stripe); the web's Fill In still lists friendly
  ringers only.
- **Refunds** — **team credit top-ups are not refundable to players.** Credit is a
  prepayment for the team's pitches and events, spent and never withdrawn; every top-up
  sheet says so before the payer pays (`lib/team-credit-terms.ts`, the one copy of the
  wording), and the credit log says it where the old cash-out button was. Money can still
  go back out two ways, both through `refund_credit` (`supabase_refunds.sql`), idempotent
  on the Stripe refund id. **Staff cash-out**: `/api/credit/refund` is admin-only — it
  refuses captains — and hands leftover credit back to the cards that funded it, an equal
  amount each, capped at what that player personally paid (`allocateEqually` in
  `lib/team-refunds.ts`). There is no screen for it; `CashOutModal` was removed. **Reversal**:
  `charge.refunded` at the webhook takes back the credit any refunded payment granted,
  including one made by hand in the Stripe dashboard — this one is allowed to drive the
  balance negative, because the money has already gone and the team owes it. Joining-fee
  `paid` figures are deliberately never reversed.
- **Joining fees** — a captain can set a one-off fee (`teams.joining_fee_pence`) asked of every
  member. It is not a separate pot: paying it is a top-up into team credit. The fee owed is
  written onto `team_members.joining_fee_due_pence` at approval (trigger), and
  `joining_fee_paid_pence` is advanced **only inside** `credit_from_payment` /
  `record_cash_credit` (staff-only since `supabase_card_and_credit_lockdown.sql`) —
  deposits pay the joining fee down first. A member with an unpaid fee
  can't join, and can't vote **available** for games — see Voting available below. The fee
  splits across the money row like every other charge: the **amount** is set in Settle
  Payments → Joining fee (and still in Team Settings and at registration), **who has paid it**
  is Payment Status → Joining fee. Both panels live in `components/JoiningFeePanels.tsx`.
  **The captain owes it too.** They play in the games the fee pays for, and they have no
  `team_members` row, so their copy of the same two numbers sits on `teams`
  (`captain_joining_fee_due_pence` / `_paid_pence`, `supabase_captain_joining_fee.sql`).
  Setting a fee — at registration or later in Team Settings — writes it there and fires a bell
  notification telling the captain to top up what they still owe.
  `lib/joining-fee.ts` falls back to those columns when there's no membership row, so every
  gate the squad lives under applies to the captain unchanged.
  **The fee is the team's current fee, not a snapshot** (`supabase_joining_fee_current.sql`).
  It used to be taken once per person and never re-taken, so a captain who changed it charged
  the new figure to arrivals only and a squad could be carrying three different fees at once
  while Payment Status measured each of them against a number nobody was asking for any more.
  Now a write to `joining_fee_pence` restandardises every approved member **and** the captain
  onto it, in the same write, via a trigger on `teams`. Only `due` moves — `paid` is money
  that is already in, so raising the fee leaves the difference owed and lowering it below
  somebody's payments settles them without refunding anything (the credit is still in the
  balance; Payment Status prints what they actually put in). Members whose share goes **up**
  get the captain's DM; a fee that falls, or a Team Settings save that leaves it alone, says
  nothing. The write reaches `team_members` past `guard_team_member_money`
  (`supabase_pilot_security.sql`) on a transaction-local flag the trigger sets, which admits a
  `due`-only change for that one team — otherwise a co-captain saving Team Settings would be
  refused, since the guard only knows the captain's own session.

`payment_collection_status` is a **bookkeeping checklist** the captain ticks off — it does not
move money or call Stripe. The real settlement is the credit ledger.

### Settle Payments vs Payment Status

Two chips in the money row (`components/TeamCreditsBar.tsx`), and the split between them is
**issuing** vs **chasing**. They were blurred before — the joining-fee tracker sat inside
Settle Payments, and the Payment Status sheet opened titled "Collect Payment".

| | Settle Payments (`SettlePaymentsModal`) | Payment Status (the sheet in `TeamCreditsBar`) |
|---|---|---|
| Question | Who owes what, and say so | Who has actually paid |
| Fixtures tab | Pick who played, send the request, then a read-only receipt of what was charged | Every fixture a request was issued for → mark paid / unpaid, remind, drop a player |
| Joining fee tab | Set `teams.joining_fee_pence` — the whole squad moves onto it, so there's somewhere to change it | Per-member paid/due off the team's current fee, with a nudge |

Consequences worth knowing:

- **`payment_collection_status.received` is written in exactly one place now** — `markReceived`
  in `TeamCreditsBar`. It moves `credited_pence` with it and rolls the fixture's
  `fees_settled` (`matches` for a game, `open_match_teams` for a tournament entry).
- **Payment Status keeps fully-paid fixtures listed** rather than filtering to what's still
  owed, because a tick has to be undoable. The chip's red badge counts only fixtures still
  owed, so the number still means "needs you".
- Settle Payments' fixture panel disappears once `fees_settled` is true, exactly as before —
  a settled fixture has nothing left to issue.

## Linked finance (behind a switch — on in production)

The replacement for team credit, built complete behind `lib/finance-mode.ts`
(`NEXT_PUBLIC_FINANCE_MODE=linked`) so the app changes over once instead of
running two pots for live teams. **Off, nothing below is reachable**: the
screens fall back to the credit ones and every `/api/finance/*` route answers
503. `docs/PAYMENT_PIVOT.md` has the plan, what is built and what is left.
**The phone has no switch: it runs linked finance only** (user, 28 Nov —
`lib/finance-mode.native.ts` is `true`). No Top Up, no credit balance, no
credit pay sheet or Settle Payments; every money surface is Team finance. So a
phone build from 0.2.0 on needs the **server's** switch
(`NEXT_PUBLIC_FINANCE_MODE=linked`) on before it reaches anyone: on credit,
`/api/finance/*` answers 503 and `/api/tournaments/join` refuses a quote or a
card finish rather than debit credit. Booking a pitch, friendlies and every
event entry are by team card on the server whatever the switch says (user,
2 Dec).

**The team card pays for event entries** (user, 19 Nov). A leader saves a card
for the team in Team finance (`/api/finance/team-card`,
`supabase_team_card.sql`, `lib/team-card-server.ts`). It sits on a Stripe
customer that belongs to the **team**, not the leader, so any captain or
co-captain can pay with it, replace it or remove it, and it survives a
hand-over. The advice on screen is the design: use the **debit card of the
linked bank account**, so the squad's payment requests (paid out to that
account) are what the card spends; a credit card gets a warning (Stripe's
`funding`). Uniter cannot check the card belongs to that account.
With a card saved, Team finance shows it as one row; tapping it opens its
details with **Change card** and **Unlink card**. Unlinking detaches every card
on the team's customer, so a card still attached there is one a leader meant to
keep: the dashboard records it if the app confirmed it with Stripe but never
reached `save` (`recoverTeamCard`).

Entering (`lib/event-entry-server.ts`, client calls in `lib/event-entry.ts`
shared by both apps) is three calls to `/api/tournaments/join`: **quote**
(price with the invitation discount and the fee on top, and the card —
nothing charged), **charge** (the team card, confirmed server-side with the
leader present, not off-session), and **finish** (after a bank approval the
app drives — `resumeIntent` on the web, `handleNextAction` on the phone).
Where the money goes is part of the charge: Uniter's own event is an ordinary
sale; a venue's or a team's event is a **direct charge** on the host's own
account (the venue's, or the host team's linked one — `entryPayee`), the
card copied onto it, Uniter's fee the application fee. A bank approval on a
direct charge is finished on that account (`stripeForAccount` on the web,
`onStripeAccount` on the phone), and the finish call names it. Every team
payment goes through `chargeTeamCard` (`lib/team-card-server.ts`). `finalizeEventEntry` is
idempotent and is also run by the Stripe webhook, so an app that dies after
paying still ends up entered; it refunds the card if the event filled or was
cancelled meanwhile. No team card → the route answers `NO_TEAM_CARD` and the
sheet points to Team finance. What was charged is a `spend` row in
`team_finance_entries`, which the tracked balance, Settle match fees
(`dashboard.entrySpend`) and refunds read. **Take-down and kick-team refund
that payment** (`refundEventEntryToCard`), so it goes back to the team card.
The fee (`lib/payment-fee.ts`) applies to entries, Uniter's own included
(user, 19 Nov).

**On the phone** the same screens: `finance.tsx` and `finance-sheets.tsx`
(paying through Stripe's PaymentSheet; the bank account linked on Stripe's
hosted page in the in-app browser, returning through
`/api/finance/app-return`, which only hands back to the app's own link). A
request's screenshot is picked from the photo library (`expo-image-picker`,
native — builds from app version 0.2.0).

**Uniter holds no money.** A leader links the team's bank account through
Stripe (an Express Connect account, `team_finance_accounts`, one row per
Stripe mode) and asks the squad for money with **payment requests**.
Linking happens **inside Uniter** (user, 14 Nov): Stripe's embedded
onboarding component in a sheet (`components/ConnectOnboardingSheet.tsx`, shared
with the venue portal's payout account,
`@stripe/connect-js` + `@stripe/react-connect-js`, pinned), fed a short-lived
account-session secret by `/api/finance/account` action `session`. Stripe's
hosted page (action `link`) stays as the fallback if the form won't load.
The questions are Stripe's and can't be dropped — whoever receives the money
must be identified. Uniter answers what it can at creation
(`createConnectAccount`): individual, card category, what the team does, and
the leader's own name (if it is two words or more) and email, which Stripe
shows to confirm instead of asking — 12 questions left of 15 (user, 10 Dec:
only the steps needed to accept payments). Both forms collect only what is
due now (`collection_options` on the hosted page). What is left — phone, date
of birth, address, bank, terms, and a Stripe login (forced by the full
dashboard) — Stripe requires before a card payment. **Stripe covers losses** (user, 1 Dec — live mode refuses
Uniter as losses collector outright): accounts (teams' and venues') are
created through **Accounts v2** (`createConnectAccount` in
`lib/connect-account.ts`) as merchants with card payments and the **full
Stripe dashboard** under the holder's own Stripe login; every later call stays
on v1 with the account's id. A member pays by card as a **direct charge on
the team's account** (`stripeAccount`; the web loads Stripe.js for it with
`stripeForAccount`, the phone re-inits the SDK for it). The team is the
seller: Stripe takes its processing fee from the team and handles refunds and
disputes. The fee added on top (`lib/payment-fee.ts`) covers that, Uniter
takes no application fee, and there's no "save this card" (a saved card lives
on Uniter's account). Sending a request DMs each recipient and rings their
bell (`payment_request`, opening Team finance). Uniter does not refund payment requests; a member asks
the team. Its events only reach Uniter on a **Connect webhook endpoint**
(same URL, `STRIPE_CONNECT_WEBHOOK_SECRET`); `/api/finance/confirm-payment`
covers the payer who comes back. Event entries and friendlies charged on a
venue's or team's account arrive there too. With no linked account a request is bookkeeping: members pay the leader
directly and the leader ticks them off.

One table, three kinds (`payment_requests.kind`):

- `general` — kit, a dinner; sent to whoever the leader ticks.
- `joining_fee` — one live row per team, the whole squad on it, **changed in
  place** when the leader sets the fee again; a trigger on `team_members` adds
  anyone newly approved. It replaces `teams.joining_fee_pence`, which linked
  finance never writes (that would fire the credit triggers and DM the squad
  to top up), so Team Settings and Register Team point to Team Finance.
  The captain is on it like everyone else unless the leader ticks **Exempt
  the captain** (`payment_requests.captain_exempt`, user 13 Nov): then the
  captain is left off and stays off when the fee changes; anything they had
  already paid stays recorded, never refunded. It names the role, so after a
  hand-over the next save of the fee exempts the new captain.
- `match_fee` — one per fixture per team, issued from **Settle match fees**
  with the same "who played" list Settle Payments uses
  (`loadSettleRoster` in `lib/settle-payments.ts`).

`payment_request_members` holds what each member is asked (`amount_pence`) and
has paid (`paid_pence`) — two numbers rather than a flag, so raising the
joining fee leaves the difference owed. **Only `joining_fee` and `match_fee`
block voting Available** (`/api/finance/owed`, read by `lib/joining-fee.ts`
and `lib/availability-gate.ts` when the switch is on).

**The tables are server-only** — RLS on, no policies — so every read and
write goes through `/api/finance/*` on the service key, and the dashboard
route is the one place that decides a member sees only their own requests
while a leader sees the squad's. `lib/team-finance.ts` is the client side
(shapes, calls, the filter rule; no Supabase, no React);
`lib/team-finance-server.ts` the server side. A card payment is recorded by
`applyRequestPayment` from **both** the Stripe webhook and
`/api/finance/confirm-payment`, whichever hears first —
`apply_request_payment` is idempotent on the intent id.

**The balance is tracked, not the bank's**: paid requests plus
`team_finance_entries` (adjustments, logged expenses, team-card spend). Uniter
cannot see the account, so **Set balance** writes the difference from what
the leader reads off their bank as an adjustment.

The screen is `/my-team/finance` (`components/finance/*`): Dashboard (balance,
bank account, requests as posts with an Active / Completed / All filter),
Settle match fees, and a + for a new request or the joining fee. It is a page,
not a sheet — sub-tabs, a feed, a filter and a drill-down don't fit one.
**It keeps itself current** (user, 9 Dec): while open and visible (web) or
focused with the app active (phone) it reloads every 15s (`FINANCE_POLL_MS`),
so members' payments show up live. A payer's own card payment shows at once
(`afterCardPayment`: their row paid, the balance up by the share) and the
screen then waits until the server has recorded it
(`loadDashboardAfterPayment`), because a single reload can beat the webhook
and the confirm call and put "Pay" back on screen.

## Preview mode

A way to try every payment without real money (user, 2 Dec): the same code deployed a
second time on **Stripe's test keys, against the live database**. `docs/PREVIEW_MODE.md` is
the setup. The web preview is its own address and shows an amber "Preview mode" pill on
every page (`components/PreviewBanner`, whenever the key is a test one — local development
too). The phone has one app for both: a **Preview mode** switch on Profile
(`mobile/src/components/preview-mode.tsx`) points it at the preview server and Stripe's test
key (`lib/app-env.native.ts`), read before anything renders; switching restarts the app.

Sharing the database is the point and the risk, and three rules contain it:

- **Only testers can use the preview server.** With `UNITR_PREVIEW=1` set, `getCaller`
  (`lib/api-auth.ts`) treats anyone not in `PREVIEW_TESTERS` as signed out, and refuses
  everyone if the key is live. `/api/preview/access` is what the phone asks before switching.
  A test payment there still marks a real request paid — test with a test team.
- **Test money never touches team credit**, which is real money Uniter holds: the webhook,
  `/api/settle-match` and `/api/credit/apply-replenishment` ignore a payment whose
  `livemode` is false, and every route that would spend credit refuses on a test key
  (`refuseCreditInTestMode`, `lib/preview-mode.ts`).
- **Anything kept per Stripe account is kept per mode** — `team_finance_accounts`,
  `team_cards`, `venue_payout_accounts` — so a test account never replaces a live one, and
  saved cards on `profiles` are never written on a test key (`stripeTestMode()`).

## Data model

Schema updates live as `supabase_*.sql` at the repo root and are applied by hand in
the Supabase SQL editor. Many are designed to be idempotent, but check each file's
dependencies and effects before running it; test/seed scripts also live here, and
some core tables were created manually before these files existed.

Nothing in the repo records which of them a given database has seen, so
**`node scripts/check-migrations.mjs`** asks the database instead: it parses every
`supabase_*.sql` for the tables, columns and functions it creates and checks them
against the live schema, which PostgREST serves in full from a single request. It
sees **objects only** — RLS policies, grants and triggers are invisible to it, so a
file that only tightens policies reports `?` rather than a verdict. RLS is permissive
on many prototype tables, with stricter policies for areas such as profiles, team
chat and tournament entry. Inspect the relevant SQL rather than assuming uniform access.

Core chain: `match_posts → challenges → matches → match_confirmations`.

| File | Adds |
|---|---|
| `supabase_credit_ledger.sql` | `team_credits`, signed `team_credit_transactions`, hold/capture/settle/replenish functions |
| `supabase_card_on_file.sql` | Saved cards on `profiles`, roster-lock settlement |
| `supabase_payment_collection.sql` | `payment_collection_status`, `messages` (DMs) |
| `supabase_dues_settlement.sql` | Partial dues credit via top-up |
| `supabase_venue_payouts.sql` | `venue_transfers`, Connect account on `pitches` |
| `supabase_secured_posts.sql` | `pitch_secured` posts + reimbursement |
| `supabase_open_matches.sql`, `supabase_tournament_*.sql` | Tournaments, schedules, referees, invitations, notifications |
| `supabase_ringers.sql` | `ringer_requests`, `ringer_signups`, `is_ringer` |
| `supabase_transfer_market.sql` | `player_offers`, `friend_requests` |
| `supabase_event_takedown.sql` | Take-down provenance on `open_matches` + `refund_event_buyin` (returns a team's net buy-in to its credit as a `buyin_refund` ledger row); run after `supabase_admin_hosting.sql` |
| `supabase_tournament_entry_lockdown.sql` | Closes client inserts/deletes on `open_match_teams`; `enter_own_tournament` RPC for the organiser's own free entry; run after `supabase_open_matches.sql` |
| `supabase_refunds.sql` | `refund_credit`, `team_card_contributions`, refund columns on the ledger; run after `supabase_joining_fees.sql` |
| `supabase_joining_fees.sql` | `teams.joining_fee_pence`, fee snapshot + paid tracking on `team_members`, approval-time DM, deposits applied to fee first (redefines `credit_from_payment` / `record_cash_credit`; run after `supabase_payment_integrity.sql`) |
| `supabase_team_chat.sql` | `team_chat_messages` + per-person `team_chat_members` (muted / left / last read), `is_team_squad_member()`, `can_post_team_chat()`, and squad-only RLS; run after `supabase_joining_fees.sql` |
| `supabase_multi_select_preferences.sql` | `teams.formats` + `profiles.positions` — the array beside each scalar, backfilled from it; the scalar stays the primary value. No dependencies |
| `supabase_team_invites.sql` | `teams.invite_code` + the four invite-link RPCs (`ensure_`/`rotate_team_invite_code`, `team_by_invite_code`, `join_team_by_invite`); run after `supabase_joining_fees.sql` |
| `supabase_captain_joining_fee.sql` | `teams.captain_joining_fee_due_pence` / `_paid_pence`, the snapshot + notify triggers, and the captain branch of `apply_deposit_to_joining_fee`; run after `supabase_joining_fees.sql` |
| `supabase_joining_fee_current.sql` | The fee stops being a per-person snapshot: a trigger on `teams` carries `joining_fee_pence` onto every approved member and the captain whenever it changes, DMs whoever now owes more, and teaches `guard_team_member_money` to let that one write through; run after `supabase_joining_fees.sql`, `supabase_captain_joining_fee.sql` and `supabase_pilot_security.sql` |
| `supabase_co_captains.sql` | `team_members.is_co_captain`, `is_team_leader()`, `set_co_captain()`, the write guard on the flag, and leader checks in `record_cash_credit` / the invite RPCs / `enter_own_tournament`; run after `supabase_joining_fees.sql`, `supabase_team_invites.sql` and `supabase_tournament_entry_lockdown.sql` |
| `supabase_event_availability.sql` | `match_confirmations.open_match_id` — a confirmation targets a match **or** a tournament entry; run after `supabase_open_matches.sql` |
| `supabase_gender_categories.sql` | `profiles.gender` narrowed to male / female / prefer_not_to_say; `gender_category` (male / female) on `teams`, `match_posts`, `ringer_requests`, `open_matches`, backfilled; triggers that inherit it from the team and refuse cross-category entries, challenges, posts and mid-event changes; run after `supabase_player_demographics.sql`, `supabase_ringers.sql`, `supabase_team_tournaments.sql`, `supabase_tournament_entry_lockdown.sql` |
| `supabase_match_results.sql`, `supabase_match_result_verification.sql` | Results, cross-team score verification |
| `supabase_challenge_lockdown.sql` | Ledger functions service-role only; `match_posts` writes limited to that team's leaders; no client writes to `challenges`; `matches` updatable only by the two teams' leaders. **Run only once `/api/challenges/accept` is deployed**; after `supabase_credit_ledger.sql`, `supabase_secured_posts.sql`, `supabase_core_tables_rls.sql`, `supabase_co_captains.sql` |
| `supabase_pitch_bookings_lockdown.sql` | `pitch_bookings` writable only by the server or the pitch's own venue; `pitches` only by their owner, with Connect / verification / rating columns server-only; secured match posts server-only. **Run only once `/api/book/pitch` and `/api/book/post` are deployed**; after `supabase_pilot_security.sql`, `supabase_co_captains.sql`, `supabase_challenge_lockdown.sql` |
| `supabase_match_result_deletes.sql` | DELETE policies on `match_results` / `match_result_players` for team leaders — without them re-submitting a result and clearing a score conflict silently did nothing; run after `supabase_match_results.sql` and `supabase_co_captains.sql` |
| `supabase_match_suggestions.sql` | Squad players suggesting games to the captain |
| `supabase_match_tactics.sql`, `supabase_team_profile.sql`, `supabase_team_announcements.sql` | Per-match tactics, team profile fields, announcements |
| `supabase_tournament_match_tactics.sql` | `match_tactics.tournament_match_id` — a lineup targets a friendly **or** a tournament fixture; run after `supabase_match_tactics.sql` and `supabase_tournament_schedule.sql` |
| `supabase_tournament_fixture_duration.sql` | `tournament_matches.duration_minutes` — how long one fixture runs, from the organiser's match length; run after `supabase_tournament_schedule.sql` |
| `supabase_pitches.sql`, `supabase_venue.sql` | Pitches, weekly availability (`supabase_venue.sql` was never run on the live database — use `supabase_venue_hours.sql`) |
| `supabase_venue_hours.sql` | `pitch_availability` (a pitch's weekly opening hours) writable only by the pitch's own venue; seeds nothing. Run after `supabase_pitch_bookings_lockdown.sql` |
| `supabase_pilot_security.sql` | Closes the holes a browser could reach past the API routes: `refund_event_buyin` and `apply_replenishment` become service-role only, `profiles.account_type` and `teams.captain_id` become immutable from a client session, joining-fee columns move only by payment, `open_matches` / `tournament_invitations` writes belong to the organiser, and `messages` becomes readable only by its two correspondents. Run after `supabase_core_tables_rls.sql`, `supabase_payment_integrity.sql`, `supabase_joining_fees.sql`, `supabase_event_takedown.sql`, `supabase_admin_hosting.sql` and `supabase_team_tournaments.sql` |
| `supabase_launch_security.sql` | `team_members` write policies matched to the real flows; team money readable only by the team / admins / the paid venue; `team_card_contributions` server-only; card columns on `profiles` unreadable from clients (column grants) + `my_saved_card()`; `api_rate_limits` + `hit_rate_limit()`. **Run only once the web code using `lib/own-card.ts` is deployed and the phone's OTA update is out**; after `supabase_core_tables_rls.sql`, `supabase_pilot_security.sql`, `supabase_co_captains.sql`, `supabase_payment_integrity.sql`, `supabase_refunds.sql`, `supabase_team_chat.sql`, `supabase_transfer_market.sql` |
| `supabase_team_finance.sql` | Linked finance: `team_finance_accounts`, `payment_requests`, `payment_request_members`, `payment_request_payments`, `team_finance_entries` — all RLS-on with no policies (server only); `apply_request_payment` / `reverse_request_payment` (service role only); the trigger adding a newly approved member to the team's joining-fee request; the private `payment-requests` storage bucket. Additive — safe to run while the app is on credit. No dependencies |
| `supabase_team_card.sql` | `team_cards` — the team card (a Stripe customer per team per mode, the saved card's id, brand, last 4, expiry, funding, who saved it). RLS on, no policies (server only). Additive. Run after `supabase_team_finance.sql` |
| `supabase_team_finance_captain_exempt.sql` | `payment_requests.captain_exempt` — the joining fee can leave the captain off. Additive; without it the exemption is refused and everything else works. Run after `supabase_team_finance.sql` |
| `supabase_account_deletion.sql` | `hand_over_team()` (captaincy to a co-captain, re-filing the captain-keyed rows) and `delete_auth_identities()`, both service-role only — called by `/api/team/hand-over` and `/api/account/delete`; run after `supabase_co_captains.sql`, `supabase_captain_joining_fee.sql`, `supabase_joining_fee_current.sql`, `supabase_pilot_security.sql` |
| `supabase_gender_non_binary.sql` | `profiles.gender` accepts `non_binary` again; run after `supabase_gender_categories.sql` |
| `supabase_venue_payout_accounts.sql` | `venue_payout_accounts` — a venue's Stripe account per Stripe mode (charges ready, payouts enabled, who linked it), backfilled from `pitches.stripe_account_id`. RLS on, no policies (server only). Additive; until it is run live mode falls back to the pitches column and preview mode can't link a venue. No dependencies |
| `supabase_event_ringers.sql` | Ringer requests/signups for an event entry (`open_match_id`, `invite_only`), `ringer_invitations`, `ringer` kind in `team_finance_entries`, `tournament_match_players` (per-fixture goals/assists/cards) + `can_record_event_stats()`; ringer requests become leader-only writes and signups server-only. Run after `supabase_ringers.sql`, `supabase_event_availability.sql`, `supabase_co_captains.sql`, `supabase_gender_categories.sql`, `supabase_team_finance.sql`, `supabase_tournament_schedule.sql` |
| `supabase_card_and_credit_lockdown.sql` | `profiles` card columns (`stripe_customer_id`, `stripe_payment_method_id`, `card_brand`, `card_last4`) writable only by the server — a client may clear them, never set them; `record_cash_credit` and `reimburse_team` become service-role only. **Run only once the card-save routes are deployed**; after `supabase_pilot_security.sql`, `supabase_card_on_file.sql`, `supabase_co_captains.sql`, `supabase_team_tournaments.sql` |

## Conventions worth knowing

- **Dates are two shapes.** Newer rows store ISO `"2026-07-30"`; older ones store the display
  string the picker produced, `"Wed, 03 JUN 2026"`. Compared raw, `"W" > "2"`, so every legacy
  row sorts as if it were in the future — forever. **Always** normalise through
  `lib/match-dates.ts` (`toDateKey`, `isUpcomingDate`, `sortKey`, `fmtKickoff`,
  `isKickoffPast`). Kickoff comparisons use Europe/London wall-clock strings so the answer
  never depends on the viewer's device timezone.
- **No Supabase embedded selects across unregistered FKs.** `teams.captain_id → profiles` and
  several others have no relationship in the schema cache; embedding them fails the *whole*
  query with PGRST200. Fetch separately and merge.
- **Missing migrations degrade, they don't crash.** Selecting from a table that isn't there
  fails the query — features guard for it and disable the button with an explanation
  (see `useSuggestions` in `GameFeed.tsx`, `RingerRequestPanel`).
- **Lineups follow the match size.** Selectable formats are 5 / 7 / 8 / 11-a-side, and
  `lib/formations.ts` groups formations by players-per-side. A friendly reads its size off
  `confirmed_pitch.format` (falling back to the posting team's `teams.format`), a tournament
  fixture off `open_matches.format`, and a saved team preset off the formation key itself —
  keys are unique across sizes, so a stored string still names exactly one layout. A
  formation belonging to another size renders as that size's default (`resolveFormation`)
  rather than drawing eleven dots on a 5-a-side board; saves write the resolved key. Slot
  order inside a formation is still history — adding formations is safe, reordering is not.
- **A saved setup can name players, and names are resolved late.** `team_tactics.lineup` is
  the same `{ slotIndex: player_id }` shape as `match_tactics.lineup`, so loading a preset
  into a fixture copies its players straight onto that game's board — filtered to who can
  actually play it, so anybody who declined or left the squad lands nowhere. Everywhere a
  preset is *displayed*, an id is looked up in the current squad and an unknown one renders
  as an empty slot: a transfer leaves a hole in the plan, never a ghost name. Re-saving the
  preset drops those ids. Changing a preset's match size clears its lineup outright, because
  slot indexes mean different positions on a different board.
- **Times are picked on the app's dial, never a native `<input type="time">`.**
  `components/DateTimePickers.tsx` is the only time control, and by default it returns a
  **whole hour** — pitch slots, poll dates and venue opening rules all are one, and every
  caller relies on it. Pass `minuteStep` (5 is the only value used) to ask for minutes as
  well: the dial then runs hours-first, minutes-second like a phone's clock picker, with a
  tappable `9:30 AM` read-out to go back. Off by default, so nothing that wants an hour can
  be handed `:37`. Both the calendar and the dial open **centred over a scrim**, portalled to
  `<body>` at `z-[70]` (above sheets), not as a dropdown under the field; the dial closes with
  Done or a tap outside. **Done confirms the time the dial is showing** — an empty field opens
  on 9 AM, and Done picks it; a tap outside picks nothing. The mobile app's
  `mobile/src/components/date-time-pickers.tsx` is the same pair, same values, same centred
  opening, same Done.
- **Back goes back.** A screen's back arrow returns to the screen the user was actually on:
  `<a href={fallback} onClick={backLinkClick}>` for a link, `goBack(router, fallback)` for a
  button (`lib/back-navigation.ts`). Never a bare `href="/my-team"` (it reopened My Team on
  Manage Match whatever tab you'd left) and never a bare `router.back()` (opened from a
  notification it leaves the app). `BackNavigationTracker`, mounted in `app/layout.tsx`,
  keeps a per-tab stack of visited paths in sessionStorage; with no screen of ours behind,
  the fallback is used. "Back to …" links on error and finished states stay fixed. The
  phone's back buttons use `goBack()` (`mobile/src/go-back.ts`): the screen underneath, or
  Home if there is none. Its tabs need nothing — the screen below stays mounted.
- **Tabs live in the URL**, so Back lands on the tab you left: `useUrlTab` / `writeUrlParam`
  (`lib/url-tab.ts`, replaceState with `history.state` kept — Next stores its router state
  there). My Team `?tab=`, Members `?sub=`, Stats `?stat=`, Manage Match and tournament
  fixture `?tab=`, Transfer Market `?tab=`, Team finance `?tab=`, Home's game type
  `?games=`, Calendar `?filter=`/`?date=`, Search `?q=`/`?tab=`. A new tabbed screen
  that links away should do the same.
- **z-index floor.** TopBar and BottomNav are `z-40` chrome; every sheet/modal is `z-[60]`,
  above them. At equal z the nav silently paints over the bottom of a sheet.
- **Money is pence, integers, everywhere.** Never floats, never pounds in the DB.
- **PaymentIntents pin `allow_redirects: "never"`.** It keeps the Payment Element to methods
  that finish in place. Left on, Stripe offers whatever the live account has enabled —
  Klarna, Revolut Pay, iDEAL — and those finish by sending the payer to the provider's own
  site. Test mode hides this: fewer methods are enabled there.
- **Never call `stripe.confirmPayment` directly — use `confirmCardPayment`**
  (`lib/confirm-payment.ts`). It is the only place a card payment is confirmed, and it exists
  because 3D Secure on mobile breaks the plain call in two different ways. Both were hit on a
  live card; neither shows up in test mode, where cards skip SCA.
  1. **The tab survives but the promise hangs.** `confirmPayment` resolves from a polling loop
     inside Stripe's 3DS iframe. "Approve in your banking app" backgrounds the tab by
     definition, and a backgrounded tab has its timers throttled and network suspended — so
     the loop freezes exactly when the bank approves, and returning does not restart it.
     Nothing reloads, so the on-mount recovery below never runs either. `confirmCardPayment`
     races the promise against the **server**: on every return to the foreground it retrieves
     the intent, resolves on `succeeded`/`processing`, and on `requires_action` re-drives the
     challenge once with `handleNextAction`, which finds the approval already waiting.
     Failures are deliberately not watched for — a fresh intent sits at
     `requires_payment_method`, and treating that as terminal would fail every payment on
     sight.
  2. **The tab is evicted entirely.** The client secret is written to localStorage *before*
     confirming (`lib/pending-payment.ts`), because it has to outlive the page.
     `ResumePaymentBanner`, mounted app-wide in `app/layout.tsx`, reads it on the next load,
     asks Stripe what happened, and either resumes or reports. The entry's `kind` bounds what
     it may claim: `credit` is safe to resume outright because the webhook grants the credit
     off the intent's metadata, while `booking` had a client-side write after the charge that
     no resume recovers — so the banner says the money moved and the booking may not have,
     rather than reporting a success the payer disproves later.
  Every confirm also carries a `return_url` of `/payment-return` (`paymentReturnUrl()`). The
  redirect is still only taken when a bank insists, but supplying it removes the failure where
  Stripe needs to redirect, finds nowhere to go, and errors instead of taking the payment.
- **Saving a card is the same problem — use `confirmCardSetup`, never `stripe.confirmSetup`.**
  A SetupIntent runs the identical 3D Secure challenge; the bank does not care that no money is
  moving. So it goes through the same file, the same server-side race and the same `return_url`.
  Three things differ. Its pending entry's `kind` is **`"card"`** with an amount of 0 — nothing
  is charged, and the banner never prints a figure. Its follow-up write (the payment method onto
  the profile) **can** be replayed from the intent alone, so `ResumePaymentBanner` finishes it
  rather than reporting an orphan; that write lives once in `lib/save-card.ts` so a recovered
  card is saved identically to a normal one. And `/api/create-setup-intent` writes
  `stripe_customer_id` to the profile when it mints the customer, not after the card saves —
  otherwise a challenge that costs the payer their tab loses the id and the next attempt creates
  a second customer. `/payment-return` reads **`setup_intent_client_secret`** as well as
  `payment_intent_client_secret`; reading only the latter told someone who had just authorised
  a card that we couldn't find their payment.
- **Resuming a payment always asks the server first, and is always bounded**
  (`resumeIntent` in `lib/confirm-payment.ts`). `ResumePaymentBanner` used to call
  `handleNextAction` straight out, which is fine for an intent that still has a challenge
  left and catastrophic for one that doesn't: Stripe mounts a 3D Secure frame that polls for
  an answer nobody will ever send, the promise never settles, and "Finishing your payment…"
  becomes the end of the road — on a payment that had, in fact, already succeeded. So the
  intent's real status is retrieved before anything is driven, only `requires_action` /
  `requires_confirmation` are driven at all, and the drive races the same server watcher the
  confirm path uses against a 45s timeout. A timeout keeps the pending entry and offers
  **Check again** rather than a verdict — the bank may still be deciding.
- **One Stripe customer per player, written when it is created**
  (`ensureStripeCustomer` in `lib/stripe-customer.ts`). Every intent route needs the payer's
  customer, because `setup_future_usage: "off_session"` only attaches a card to one, and
  off-session settlement charges `stripe_customer_id` + `stripe_payment_method_id` as a
  **pair**. Three of the four routes used to mint a customer when the profile had none and
  then throw the id away, so a player who paid four times had four customers holding one card
  each and a profile pointing at none of them — which is how a saved card fails off-session
  with "no such payment method for this customer". All four routes now go through the one
  helper, which persists the id before the intent is created.
  **Except under a test key:** local development runs Stripe in test mode against the *live*
  database, whose customer ids are all live ones a test key can't see. So with `sk_test_` the
  helper finds or creates a test customer by `metadata.playerId` and never touches the profile,
  and `lib/stripe-mode.ts` (`STRIPE_TEST_MODE`) stops every client from writing card details
  to a profile or offering "Save this card" — a test card would overwrite a real player's.
- **"Save this card" is a tick box in the card form, not a prompt after the charge**
  (`useSaveCardTickbox` in `components/SaveCardPrompt.tsx`). Unticked by default — it is
  consent to store a card. The old popup only appeared for a player the profile lookup said
  had no card yet, so a half-written customer id meant it never appeared at all and there was
  no way to save a card while paying. Ticking it costs no second authentication: the card is
  copied off the intent that just paid, via `commit(paymentIntent.id)` on the success path.
  Every card surface renders `saveCard.checkbox` under its `PaymentElement` — the top-up
  sheet, dues top-up, ringer checkout, pitch booking and `/pay/[matchId]`.
- **The server never reads through Next's data cache.** Next 14.2 caches every
  `fetch` in a route handler that has only a GET, even with
  `dynamic = "force-dynamic"` (that opts out pages, not routes) — so Supabase
  reads there were served from Vercel's cache indefinitely: Team finance showed a
  paid request as owed and an old balance, and a linked bank account or card as
  unlinked for days (found 9 Dec). `adminSupabase` and `verifiedUser` fetch
  through `noStoreFetch` (`lib/no-store-fetch.ts`), and a GET-only route also
  declares `export const fetchCache = "force-no-store"`. A new server-side
  Supabase client must do the same.
- **Every API route authenticates its caller.** RLS is `using (true)` and the anon key is
  public, so the API routes are where authorisation actually happens. A route identifies the
  caller with `getCallerId` / `getCaller` from `lib/api-auth.ts` (the Supabase JWT in the
  `Authorization` header — never an id from the body) and checks entitlement with
  `isTeamLeader` (captain or co-captain — the usual one), `isTeamCaptain`, `isTeamMember`,
  `ownsPitch` or `isAdmin` from the same file. The browser side is `authedPost` /
  `authedDelete` / `authedGet` in `lib/authed-fetch.ts` — a plain `fetch("/api/…")` from a
  component is a bug, it will 401.
- **The API routes are not the only door.** The anon key ships in the bundle, so anything the
  browser can reach through PostgREST — every table with a permissive policy, every function
  still granted to `authenticated` — is reachable without touching a route at all. A new
  `security definer` function is granted to PUBLIC the moment it is created: **revoke it**
  unless it checks its own caller, or the route guarding it is decoration. `refund_event_buyin`
  and `apply_replenishment` were both reachable that way, and both minted money
  (`supabase_pilot_security.sql`). The matching rule for tables: if a column decides who may
  act (`profiles.account_type`, `teams.captain_id`) or how much is owed
  (`price_per_team_pence`, the joining-fee snapshots), a server route reading it is trusting
  something the client can write.
- **Team credit exists only where money reached Uniter.** Credit is a team's share of the
  money Uniter holds, and spending it makes Uniter pay a venue or refund a card for real, so
  nothing may add to a balance without a verified payment behind it: the webhook,
  `/api/settle-match` (which credits what it charged, less the fee — never a figure from the
  body), `/api/credit/apply-replenishment`, and the server-side ledger functions. Cash a
  player hands the captain is not in Uniter's account and never becomes credit; Payment
  Status' "Mark paid" is bookkeeping only. `record_cash_credit` survives for staff in the
  SQL editor.
- **Saved cards are written by the server, and read only by their owner.** The routes that
  charge off-session trust the customer/payment-method pair they find on `profiles`, so
  `/api/payment-method` (after a SetupIntent) and `/api/payment-intent-method` (after a
  payment) save a card only once Stripe confirms it is on the caller's own customer, and
  the database refuses a client write that sets one. Clearing a card stays a client write.
  Since `supabase_launch_security.sql` the four card columns are **not readable from a
  client at all** — column privileges, because `profiles` is otherwise world-readable.
  A client reads its own card with `loadOwnCard` (`lib/own-card.ts` → `my_saved_card()`).
  Two consequences: **never `select("*")` on `profiles` from a client** (it asks for the
  card columns and fails), and **a migration that adds a `profiles` column must re-run
  §3 of that file**, which grants select column by column.
- **Team money is readable by the team.** `team_credits` and `team_credit_transactions`
  are visible to the team's squad, admins, and (ledger only) the venue whose pitch a row
  paid for; `team_card_contributions` to the server only. `team_members` writes follow
  the real flows — own pending row, own approved row only against a pending offer, leaders
  update/remove, own delete.
- **Payment routes are rate limited and credit is capped.** Every route that opens a
  PaymentIntent, SetupIntent or off-session charge calls `paymentRateLimit`
  (`lib/rate-limit.ts`, 20 per person per 10 minutes, counted in Postgres). A top-up into
  credit is refused before charging if it would take the team over
  `TEAM_CREDIT_CAP_PENCE` (£1,000, `lib/credit-cap.ts`); paying something owed is not
  capped, and the webhook always credits what actually arrived.
- **Card disputes reverse credit.** `charge.dispute.created` takes back the credit the
  disputed payment created (`refund_credit`, keyed on the dispute id) and notifies every
  admin; `charge.dispute.closed` notifies them of the verdict. A won dispute is not
  reinstated automatically — staff decide. Both events must be enabled on the Stripe
  webhook endpoint.
- **Amounts are derived server-side, never believed.** The payer, their Stripe customer and
  the amount all come from the session and the database. `/api/connect/venue-transfer` is the
  sharp end: it moves real money out of the platform balance, so it caps every transfer at
  `payoutCeilingPence` — what the referenced booking or tournament actually costs — and is
  staff-only; the apps' payouts run inside the routes that took the money. The transfer itself lives in
  `lib/venue-payout.ts` so `/api/tournaments/join` can pay a venue by calling the function
  rather than forging an HTTP request to a route that now demands a session.
- **Accepting a match post runs on the server** (`/api/challenges/accept`,
  `lib/friendly-server.ts`). Three calls, like an entry: quote, charge the challenger's team
  card, finish after a bank approval. `finalizeFriendly` claims the post with a conditional
  update, writes the challenge / match / booking / squad rows and charges the poster's half —
  rolling back and refunding the challenger if anything fails. It is idempotent on the
  challenger's intent and also run by the webhook. `ChallengePanel` (and the phone) only name
  the post, the pitch option and their team. The fee comes from `pitches.price_per_hour`, or
  for a secured post from its verified booking (`lib/secured-booking.ts`) — never from the
  post's `pitch_options`, which the poster writes. The ledger functions (`split_pitch_fee`,
  `reimburse_secured_pitch`, …) are no longer called.
- **Booking a pitch runs on the server too** (`/api/book/pitch`) — see Book above. If you
  change how a direct booking is priced, paid or posted, change the route, not the panels.
- **Venues are paid by the charge itself.** A booking, a friendly's pitch and a venue's
  event entry are charged on the venue's account and recorded in `venue_transfers` with no
  transfer id, so Reports still count them. `payVenue` / `/api/connect/venue-transfer`
  (staff-only) remain for reconciling an old credit-era transfer by hand.
- **A venue account Stripe won't honour with this key is forgotten** (`forgetVenueAccount`):
  the backfill copied some test-mode accounts as live (found 2 Dec), which left a venue
  unable ever to link. A test account found in live mode is kept as the venue's test one.
- **A venue's Stripe account is read through `lib/venue-account.ts`**, never off
  `pitches.stripe_account_id` — that column holds one account for both Stripe modes, so
  preview mode would overwrite a live one. It is still written in live mode, and read as
  the fallback until `supabase_venue_payout_accounts.sql` is run.

## Technical areas still requiring real expertise

- **Stripe Connect at scale** — per-venue KYC/onboarding, live payouts, dispute handling.
  Currently test mode with one connected account per venue.
- **Pitch booking API** — real venue inventory and reservation, rather than platform-owned rows.
- **Real-time messaging** — group chats, match chats, presence, push.
- **Stats/video ingestion** — upload, transcode, storage, playback.
- **Matchmaking algorithm** — ranking opponents by stats + availability overlap.
- **League engine** — tables, fixture generation, standings.
