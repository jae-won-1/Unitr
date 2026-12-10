import type Stripe from "stripe";
import { stripe } from "@/lib/stripe";
import { adminSupabase } from "@/lib/supabase-admin";
import { seedAvailabilityFromPoll } from "@/lib/event-availability";
import { feeOn } from "@/lib/uniter-fee";
import { securedBookingPence } from "@/lib/secured-booking";
import { teamCategoryRefusal } from "@/lib/gender-entry";
import { loadFinanceAccount } from "@/lib/team-finance-server";
import { venueAccountForPitch } from "@/lib/venue-account";
import { chargeTeamCard, loadTeamCard } from "@/lib/team-card-server";

// Accepting a match post (a friendly), paid with the TEAM CARD (user, 2 Dec).
// Server only — /api/challenges/accept and the Stripe webhook.
//
// There is no team credit. Each team pays its half of the pitch with its own
// team card, and the money goes straight to whoever is owed it:
//
//   ordinary post  both halves are direct charges on the VENUE's Stripe
//                  account — the challenger's while its leader is present
//                  (a bank approval is shown to them), the poster's
//                  off-session once the challenger's has gone through;
//   secured post   the poster already booked and paid for the pitch
//                  (/api/book/pitch), so the challenger's half is a direct
//                  charge on the POSTING TEAM's linked bank account — paying
//                  them back.
//
// The challenger pays first, and only then is anything written
// (finalizeFriendly): the post claimed, the challenge, booking and match rows,
// the poster charged. If the match can't stand — taken meanwhile, the slot
// booked, the poster's card refused — the challenger's card is refunded and
// nothing is left behind. finalizeFriendly is idempotent and also run by the
// webhook, so an app that dies after a bank approval still ends matched (or
// refunded).
//
// Every amount comes from the database: the fee from `pitches` or a verified
// secured booking (lib/secured-booking.ts), never from the post.

type PitchOption = { id: string; name: string; price: number; time?: string; [k: string]: unknown };

type PostRow = {
  id: string;
  team_id: string;
  captain_id: string;
  team_name: string;
  status: string;
  payment_mode: string | null;
  pitch_options: PitchOption[] | null;
  match_date: string;
  match_time: string;
  secured_booking_id: string | null;
};

export type FriendlyRefusal = { code: string; error: string; status: number };

export type FriendlyPrice = {
  post: PostRow;
  team: { id: string; name: string; captain_id: string | null };
  pitch: PitchOption;
  pitchTime: string;
  secured: boolean;
  feePence: number;
  posterHalfPence: number;
  challengerHalfPence: number;
  /** Uniter's fee on each half, taken as the application fee. */
  challengerFeePence: number;
  posterFeePence: number;
  /** Who the challenger's half is paid to: the venue, or (secured) the posting team. */
  payee: string;
};

const refuse = (status: number, code: string, error: string): FriendlyRefusal => ({ status, code, error });

export function isFriendlyRefusal(x: object): x is FriendlyRefusal {
  return typeof (x as FriendlyRefusal).code === "string" && typeof (x as FriendlyRefusal).error === "string";
}

async function loadPost(postId: string): Promise<PostRow | null> {
  const { data } = await adminSupabase
    .from("match_posts")
    .select("id, team_id, captain_id, team_name, status, payment_mode, pitch_options, match_date, match_time, secured_booking_id")
    .eq("id", postId).maybeSingle();
  return (data as PostRow | null) ?? null;
}

/**
 * Is the hour free of anyone else's booking? A booking for THIS post doesn't
 * count: finalizeFriendly writes one, and the route and the webhook both run
 * it for the same payment — so the second caller used to find the first one's
 * booking, call the slot taken and refund the challenger while the match
 * stood and the poster had paid (found 10 Dec, test run).
 */
async function slotIsFree(pitchId: string, date: string, time: string, postId: string): Promise<boolean> {
  const { data } = await adminSupabase
    .from("pitch_bookings").select("id")
    .eq("pitch_id", pitchId).eq("match_date", date).eq("start_time", time)
    .neq("status", "cancelled")
    .or(`post_id.is.null,post_id.neq.${postId}`)
    .limit(1);
  return (data ?? []).length === 0;
}

/**
 * May this team take this post with this pitch option, what does each side
 * pay, and to whom? Moves nothing. `open` false when finishing a payment, so
 * the post's own status is checked by the claim instead.
 */
export async function priceFriendly(
  postId: string, pitchOptionId: string, teamId: string, open = true,
): Promise<FriendlyPrice | FriendlyRefusal> {
  const post = await loadPost(postId);
  if (!post) return refuse(404, "NOT_FOUND", "That match post no longer exists.");
  if (open && post.status !== "open") return refuse(409, "TAKEN", "Another team took this match just before you.");
  if (post.team_id === teamId) return refuse(400, "OWN_POST", "You can't challenge your own team's post.");

  const { data: team } = await adminSupabase
    .from("teams").select("id, name, captain_id").eq("id", teamId).maybeSingle();
  if (!team) return refuse(404, "NOT_FOUND", "Team not found.");

  // Men's teams play men's games, women's teams women's — refused before any
  // money; the database refuses the challenge row as well.
  const wrongCategory = await teamCategoryRefusal(teamId, { table: "match_posts", id: postId });
  if (wrongCategory) return refuse(409, "WRONG_CATEGORY", wrongCategory);

  const pitch = (post.pitch_options ?? []).find((p) => p.id === pitchOptionId);
  if (!pitch) return refuse(400, "BAD_PITCH", "That pitch isn't one of this post's options.");
  const { data: pitchRow } = await adminSupabase
    .from("pitches").select("price_per_hour, is_verified").eq("id", pitch.id).maybeSingle();
  if (!pitchRow || !pitchRow.is_verified) return refuse(400, "BAD_PITCH", "That pitch isn't bookable any more.");

  const secured = post.payment_mode === "secured";
  let feePence: number;
  let payee: string;
  if (secured) {
    // What the poster's booking actually cost, and only if it is real and was
    // paid through Uniter.
    const paid = await securedBookingPence(post.secured_booking_id, post.team_id, {
      pitchId: pitch.id, date: post.match_date,
    });
    if (paid === null) return refuse(409, "BAD_SECURED", "This post's pitch booking can't be verified, so it can't be accepted.");
    feePence = paid;
    const account = await loadFinanceAccount(post.team_id);
    if (!account?.transfers_active) {
      return refuse(409, "POSTER_NOT_READY",
        `${post.team_name} hasn't linked a bank account yet, so they can't be paid back for the pitch. Try again once they have.`);
    }
    payee = account.stripe_account_id;
  } else {
    feePence = Math.round(Number(pitchRow.price_per_hour) * 100);
    const { account } = await venueAccountForPitch(pitch.id);
    if (!account?.chargesReady) {
      return refuse(409, "VENUE_NOT_READY", "This venue hasn't set up card payments yet, so it can't be booked. Pick another pitch.");
    }
    payee = account.stripeAccountId;
    // The posting team pays its half by its own team card, off-session.
    let posterCard = null;
    try { posterCard = await loadTeamCard(post.team_id); } catch { posterCard = null; }
    if (!posterCard?.stripe_payment_method_id) {
      return refuse(409, "POSTER_NO_CARD",
        `${post.team_name} hasn't saved a team card, so they can't pay their half of the pitch. This match can't be confirmed yet.`);
    }
  }
  if (!(feePence > 0)) return refuse(409, "BAD_PITCH", "That pitch has no price set.");

  const pitchTime = (pitch.time as string | undefined) ?? post.match_time;
  if (!secured && open && !(await slotIsFree(pitch.id, post.match_date, pitchTime, post.id))) {
    return refuse(409, "SLOT_TAKEN", `${pitch.name} was just booked by another team. Select a different pitch option.`);
  }

  const posterHalfPence = Math.ceil(feePence / 2); // poster absorbs the odd penny
  const challengerHalfPence = feePence - posterHalfPence;
  return {
    post, team: team as FriendlyPrice["team"], pitch, pitchTime, secured, feePence,
    posterHalfPence, challengerHalfPence,
    challengerFeePence: feeOn(challengerHalfPence),
    posterFeePence: secured ? 0 : feeOn(posterHalfPence),
    payee,
  };
}

/** The metadata the challenger's charge carries — all finalizeFriendly reads. */
export function friendlyMetadata(p: FriendlyPrice, userId: string): Record<string, string> {
  return {
    type: "friendly_accept",
    postId: p.post.id,
    pitchOptionId: p.pitch.id,
    teamId: p.team.id,
    userId,
    halfPence: String(p.challengerHalfPence),
    feePence: String(p.challengerFeePence),
  };
}

export type FriendlyOutcome =
  | { status: "matched" | "already"; matchId: string; pitchBookingId: string | null; feePence: number; halfPence: number; postingTeamId: string; pitchId: string }
  /** Paid, but the match couldn't stand — the challenger's card has been refunded. */
  | { status: "refunded"; code: string; reason: string }
  | { status: "not_a_friendly" };

async function refundChallenger(pi: Stripe.PaymentIntent, payee: string, code: string, reason: string): Promise<FriendlyOutcome> {
  await stripe.refunds.create(
    {
      payment_intent: pi.id,
      ...(pi.application_fee_amount ? { refund_application_fee: true } : {}),
      metadata: { type: "friendly_unused", postId: pi.metadata.postId ?? "", teamId: pi.metadata.teamId ?? "" },
    },
    { stripeAccount: payee, idempotencyKey: `friendly-unused-${pi.id}` },
  );
  return { status: "refunded", code, reason };
}

/**
 * Record the match a succeeded challenger payment paid for: claim the post,
 * write the challenge / booking / match / squad rows and charge the posting
 * team's half. Idempotent on the challenger's intent (the route and the
 * webhook both call it). Throws only on a failure a retry could fix.
 */
export async function finalizeFriendly(pi: Stripe.PaymentIntent, payee: string | null): Promise<FriendlyOutcome> {
  if (pi.metadata?.type !== "friendly_accept") return { status: "not_a_friendly" };
  const { postId, pitchOptionId, teamId, userId } = pi.metadata;
  if (!postId || !pitchOptionId || !teamId || !userId || !payee) {
    console.error(`friendly: ${pi.id} has unusable metadata`);
    return { status: "not_a_friendly" };
  }

  // Already recorded (the route and the webhook racing, or a retry).
  const { data: done } = await adminSupabase
    .from("team_finance_entries").select("match_id")
    .eq("team_id", teamId).eq("stripe_payment_intent_id", pi.id).not("match_id", "is", null).limit(1);
  if (done && done.length > 0) {
    const matchId = done[0].match_id as string;
    const { data: m } = await adminSupabase.from("matches")
      .select("posting_team_id, confirmed_pitch").eq("id", matchId).maybeSingle();
    return {
      status: "already", matchId, pitchBookingId: null,
      feePence: Number(pi.metadata.halfPence) * 2, halfPence: Number(pi.metadata.halfPence),
      postingTeamId: (m?.posting_team_id as string) ?? "", pitchId: pitchOptionId,
    };
  }

  const price = await priceFriendly(postId, pitchOptionId, teamId, false);
  if (isFriendlyRefusal(price)) {
    return refundChallenger(pi, payee, price.code, `${price.error} Your team card has been refunded.`);
  }
  const { post, team, pitch, pitchTime, secured, feePence, posterHalfPence, challengerHalfPence } = price;
  if (price.payee !== payee || pi.amount < challengerHalfPence) {
    // Paid to someone else, or less than this match costs now: it buys nothing.
    return refundChallenger(pi, payee, "PRICE_CHANGED", "The price of this match changed while you were paying. Your team card has been refunded.");
  }
  if (!secured && !(await slotIsFree(pitch.id, post.match_date, pitchTime, post.id))) {
    return refundChallenger(pi, payee, "SLOT_TAKEN", `${pitch.name} was booked while you were paying. Your team card has been refunded.`);
  }

  // Claim the post, conditional on it still being open, so two captains
  // accepting at once can't both get it — the loser is refunded.
  const { data: claimed } = await adminSupabase
    .from("match_posts").update({ status: "matched" })
    .eq("id", post.id).eq("status", "open").select("id");
  if (!claimed || claimed.length === 0) {
    // Either another team took it, or this same payment is being recorded by
    // the other caller (the route and the webhook racing) — which must not be
    // refunded. Wait briefly for that other caller's match to appear.
    for (let i = 0; i < 8; i++) {
      const { data: mine } = await adminSupabase.from("matches")
        .select("id, posting_team_id").eq("post_id", post.id).eq("challenging_team_id", team.id).limit(1);
      if (mine && mine.length > 0) {
        return {
          status: "already", matchId: mine[0].id as string, pitchBookingId: null, feePence,
          halfPence: challengerHalfPence, postingTeamId: post.team_id, pitchId: pitch.id,
        };
      }
      const { data: theirs } = await adminSupabase.from("challenges")
        .select("id").eq("post_id", post.id).neq("challenger_team_id", team.id).eq("status", "accepted").limit(1);
      if (theirs && theirs.length > 0) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    return refundChallenger(pi, payee, "TAKEN", "Another team took this match just before you. Your team card has been refunded.");
  }

  // Everything written from here is undone if the posting team can't pay.
  const undo: (() => PromiseLike<unknown>)[] = [
    () => adminSupabase.from("match_posts").update({ status: "open" }).eq("id", post.id),
  ];
  const rollback = async () => { for (const u of undo.reverse()) await u(); };

  const { data: challenge } = await adminSupabase.from("challenges").insert({
    post_id: post.id,
    challenger_team_id: team.id,
    challenger_team_name: team.name,
    // The team's captain, whoever pressed the button — every "our fixtures"
    // query keys off this id.
    challenger_captain_id: team.captain_id ?? userId,
    selected_pitch: pitch,
    status: "accepted",
  }).select("id").single();
  if (challenge) undo.push(() => adminSupabase.from("challenges").delete().eq("id", challenge.id));

  // The booking row the venue portal's calendar shows. A secured post already
  // has one (the poster's own booking) — update its names instead.
  const perPlayerPence = Math.round(feePence / 22);
  let pitchBookingId: string | null = null;
  if (secured && post.secured_booking_id) {
    await adminSupabase.from("pitch_bookings").update({
      booker_name: `${post.team_name} vs ${team.name}`,
      player_count: 22,
      per_player_pence: perPlayerPence,
    }).eq("id", post.secured_booking_id);
    pitchBookingId = post.secured_booking_id;
  } else {
    const startTime = pitchTime || "12:00";
    const [h, m] = startTime.split(":").map(Number);
    const endTime = `${String(Math.min((h || 12) + 1, 23)).padStart(2, "0")}:${String(m || 0).padStart(2, "0")}`;
    const { data: bookingRow, error: bookingErr } = await adminSupabase.from("pitch_bookings").insert({
      pitch_id: pitch.id,
      post_id: post.id,
      booked_by: userId,
      match_date: post.match_date,
      start_time: startTime,
      end_time: endTime,
      booker_name: `${post.team_name} vs ${team.name}`,
      booking_type: "platform",
      total_price_pence: feePence,
      player_count: 22,
      per_player_pence: perPlayerPence,
      unitr_fee_pence: price.challengerFeePence + price.posterFeePence,
      status: "confirmed",
      payment_status: "pending",
    }).select("id").single();
    if (bookingErr) console.error("friendly: pitch_bookings insert failed:", bookingErr.message);
    else if (bookingRow) {
      pitchBookingId = bookingRow.id;
      undo.push(() => adminSupabase.from("pitch_bookings").delete().eq("id", bookingRow.id));
    }
  }

  const { data: matchRecord, error: matchErr } = await adminSupabase.from("matches").insert({
    post_id: post.id,
    posting_team_id: post.team_id,
    challenging_team_id: team.id,
    confirmed_pitch: pitch,
    match_date: post.match_date,
    match_time: pitchTime,
  }).select("id").single();
  if (matchErr || !matchRecord) {
    await rollback();
    // A database refusal a retry may fix: the webhook redelivers, the route
    // says so. The challenger's money is still theirs to get back.
    console.error(`friendly: match insert failed for ${pi.id}:`, matchErr?.message);
    return refundChallenger(pi, payee, "FAILED", "The match couldn't be created. Your team card has been refunded.");
  }
  undo.push(() => adminSupabase.from("matches").delete().eq("id", matchRecord.id));

  // ── The posting team's half (ordinary post): its own team card, charged
  // off-session on the venue's account. If its bank wants an approval or the
  // card is refused, the match can't stand.
  let posterIntentId: string | null = null;
  if (!secured) {
    const charged = await chargeTeamCard({
      teamId: post.team_id,
      amountPence: posterHalfPence + price.posterFeePence,
      applicationFeePence: price.posterFeePence,
      stripeAccount: payee,
      offSession: true,
      metadata: {
        type: "friendly_poster_half", postId: post.id, matchId: matchRecord.id, teamId: post.team_id,
        challengerIntent: pi.id,
      },
      description: `Pitch — ${pitch.name}, ${post.match_date} ${pitchTime} (your half, vs ${team.name})`,
      idempotencyKey: `friendly-poster-${pi.id}`,
    }).catch((e) => {
      console.error(`friendly: poster charge errored for ${pi.id}:`, e);
      return { ok: false as const, code: "DECLINED" as const, error: "" };
    });
    if (!charged.ok) {
      await rollback();
      return refundChallenger(pi, payee, "POSTER_CARD_FAILED",
        `${post.team_name}'s team card couldn't be charged for their half, so the match wasn't confirmed. Your team card has been refunded.`);
    }
    posterIntentId = charged.intent.id;
  }

  // ── Both halves are in. Nothing below may undo the match. ──

  const note = `Pitch — ${pitch.name}, ${post.match_date} ${pitchTime}`;
  const entries: Record<string, unknown>[] = [{
    team_id: team.id, kind: "spend", amount_pence: -(pi.amount_received || pi.amount),
    note: `${note} (vs ${post.team_name})`, created_by: userId,
    match_id: matchRecord.id, booking_id: pitchBookingId, stripe_payment_intent_id: pi.id,
  }];
  if (posterIntentId) {
    entries.push({
      team_id: post.team_id, kind: "spend", amount_pence: -(posterHalfPence + price.posterFeePence),
      note: `${note} (vs ${team.name})`, created_by: null,
      match_id: matchRecord.id, booking_id: pitchBookingId, stripe_payment_intent_id: posterIntentId,
    });
  } else {
    // Secured: the challenger's half went straight into the posting team's
    // bank account — money in, on its tracked balance.
    entries.push({
      team_id: post.team_id, kind: "spend", amount_pence: challengerHalfPence,
      note: `${team.name} paid their half — ${pitch.name}, ${post.match_date}`, created_by: null,
      match_id: matchRecord.id, booking_id: pitchBookingId, stripe_payment_intent_id: pi.id,
    });
  }
  const { error: entryErr } = await adminSupabase.from("team_finance_entries").insert(entries);
  if (entryErr) console.error(`friendly: spend rows failed for ${pi.id}:`, entryErr.message);

  if (!secured && pitchBookingId) {
    await adminSupabase.from("pitch_bookings").update({ payment_status: "paid" }).eq("id", pitchBookingId);
    // Paid straight to the venue: recorded where its Reports read takings.
    await adminSupabase.from("venue_transfers").insert({
      pitch_id: pitch.id, booking_id: pitchBookingId, team_id: post.team_id,
      stripe_account_id: payee, stripe_transfer_id: null, amount_pence: feePence, status: "paid",
    }).then(({ error }) => { if (error) console.error("friendly: venue takings row failed:", error.message); });
  }

  // The poster's other open posts are withdrawn — one fixture at a time.
  await adminSupabase.from("match_posts")
    .update({ status: "cancelled" }).eq("team_id", post.team_id).eq("status", "open").neq("id", post.id);

  // "Are you playing?" for both squads (approved members + both captains),
  // pre-filled from a poll that proposed this exact date.
  try {
    const { data: members } = await adminSupabase
      .from("team_members").select("player_id, team_id")
      .in("team_id", [post.team_id, team.id]).eq("status", "approved");
    const allPlayers = [
      ...((members ?? []) as { player_id: string; team_id: string }[]),
      { player_id: post.captain_id, team_id: post.team_id },
      { player_id: team.captain_id ?? userId, team_id: team.id },
    ].filter((p, i, arr) => p.player_id && arr.findIndex((x) => x.player_id === p.player_id) === i);
    if (allPlayers.length > 0) {
      await adminSupabase.from("match_confirmations").insert(
        allPlayers.map((p) => ({ match_id: matchRecord.id, player_id: p.player_id, team_id: p.team_id, status: "pending" })),
      );
      for (const squadTeamId of [post.team_id, team.id]) {
        await seedAvailabilityFromPoll(adminSupabase, {
          teamId: squadTeamId,
          target: { matchId: matchRecord.id },
          date: post.match_date,
          time: pitchTime,
          playerIds: allPlayers.filter((p) => p.team_id === squadTeamId).map((p) => p.player_id),
        });
      }
    }
  } catch (err) {
    console.error("friendly: availability seed failed:", err);
  }

  return {
    status: "matched", matchId: matchRecord.id, pitchBookingId, feePence, halfPence: challengerHalfPence,
    postingTeamId: post.team_id, pitchId: pitch.id,
  };
}
