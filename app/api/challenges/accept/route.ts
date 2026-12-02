import { NextRequest, NextResponse } from "next/server";
import { stripe } from "@/lib/stripe";
import { getCallerId, isTeamLeader, forbidden, unauthorized } from "@/lib/api-auth";
import { paymentRateLimit } from "@/lib/rate-limit";
import { chargeTeamCard, loadTeamCard, TeamCardTableMissing } from "@/lib/team-card-server";
import {
  finalizeFriendly, friendlyMetadata, isFriendlyRefusal, priceFriendly, type FriendlyOutcome,
} from "@/lib/friendly-server";

// Accept a match post: the challenger's captain (or a co-captain) takes one of
// the poster's pitch options, and each team pays its half of the pitch with
// its TEAM CARD (user, 2 Dec) — there is no team credit. lib/friendly-server.ts
// has the rules; this route is the three calls the challenge sheet makes:
//
//   1. quote: true — check the post and price the challenger's half, and name
//      the card it goes on. Nothing is charged.
//   2. no paymentIntentId — charge the challenger's team card (the leader
//      present) and, once paid, record the match and charge the posting
//      team's half. If the bank wants an approval, the answer carries the
//      client secret and the account it is on, for the app to finish.
//   3. paymentIntentId + stripeAccountId — after that approval: verify the
//      intent with Stripe and record the match.
//
// Nothing about the charge comes from the request except which post, which of
// its pitch options and which team: the fee and who is paid are read from the
// database. If the match can't stand once paid, the card is refunded.
//
// Errors carry a `code` the caller can act on: NO_TEAM_CARD, TAKEN,
// SLOT_TAKEN, VENUE_NOT_READY, POSTER_NO_CARD, POSTER_NOT_READY,
// POSTER_CARD_FAILED, WRONG_CATEGORY, BAD_PITCH.

const fail = (status: number, code: string, error: string, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ code, error, ...extra }, { status });

function answer(outcome: FriendlyOutcome) {
  if (outcome.status === "refunded") return fail(409, outcome.code, outcome.reason, { refunded: true });
  if (outcome.status === "not_a_friendly") return fail(400, "BAD_PAYMENT", "That payment isn't for a match.");
  return NextResponse.json({
    matchId: outcome.matchId,
    pitchBookingId: outcome.pitchBookingId,
    feePence: outcome.feePence,
    halfPence: outcome.halfPence,
    postingTeamId: outcome.postingTeamId,
    pitchId: outcome.pitchId,
  });
}

export async function POST(req: NextRequest) {
  try {
    const userId = await getCallerId(req);
    if (!userId) return unauthorized();

    const body = await req.json().catch(() => ({}));
    const { postId, pitchOptionId, teamId, quote, paymentIntentId, stripeAccountId } = body;
    if (!postId || !pitchOptionId || !teamId) {
      return NextResponse.json({ error: "Missing postId, pitchOptionId or teamId" }, { status: 400 });
    }
    if (!(await isTeamLeader(userId, teamId))) {
      return forbidden("Only the captain or a co-captain can accept a match for the team.");
    }

    // ── 3. Finish after the bank's approval ──
    if (paymentIntentId) {
      if (typeof paymentIntentId !== "string" || !paymentIntentId.startsWith("pi_")
          || typeof stripeAccountId !== "string" || !stripeAccountId.startsWith("acct_")) {
        return NextResponse.json({ error: "Missing payment" }, { status: 400 });
      }
      const pi = await stripe.paymentIntents.retrieve(paymentIntentId, {}, { stripeAccount: stripeAccountId });
      const m = pi.metadata ?? {};
      if (m.type !== "friendly_accept" || m.postId !== postId || m.teamId !== teamId
          || m.pitchOptionId !== pitchOptionId || m.userId !== userId) {
        return forbidden("That payment isn't for this match.");
      }
      if (pi.status !== "succeeded") return fail(409, "NOT_PAID", "That payment hasn't gone through yet.");
      // finalizeFriendly checks the account is the one this match pays, and
      // refunds the card if it isn't.
      return answer(await finalizeFriendly(pi, stripeAccountId));
    }

    const price = await priceFriendly(postId, pitchOptionId, teamId);
    if (isFriendlyRefusal(price)) return fail(price.status, price.code, price.error);
    const totalPence = price.challengerHalfPence + price.challengerFeePence;
    const totals = {
      feePence: price.feePence,
      halfPence: price.challengerHalfPence,
      serviceFeePence: price.challengerFeePence,
      totalPence,
      secured: price.secured,
    };
    const noCard = () => fail(409, "NO_TEAM_CARD",
      "Your team hasn't saved a team card yet. Add one in Team finance — it pays your half of the pitch.", totals);

    // ── 1. The price, and the card it goes on ──
    if (quote) {
      let card;
      try {
        card = await loadTeamCard(teamId);
      } catch (e) {
        if (e instanceof TeamCardTableMissing) {
          return NextResponse.json({ error: "The team card isn't set up on this database yet — run supabase_team_card.sql." }, { status: 503 });
        }
        throw e;
      }
      if (!card?.stripe_payment_method_id) return noCard();
      return NextResponse.json({ quote: true, ...totals, card: { brand: card.brand, last4: card.last4 } });
    }

    // ── 2. Charge the challenger's team card ──
    const limited = await paymentRateLimit(userId);
    if (limited) return limited;

    const charged = await chargeTeamCard({
      teamId,
      amountPence: totalPence,
      applicationFeePence: price.challengerFeePence,
      stripeAccount: price.payee,
      allowAction: true,
      metadata: friendlyMetadata(price, userId),
      description: price.secured
        ? `Your half of ${price.post.team_name}'s pitch — ${price.pitch.name}, ${price.post.match_date}`
        : `Pitch — ${price.pitch.name}, ${price.post.match_date} ${price.pitchTime} (your half, vs ${price.post.team_name})`,
    });
    if (!charged.ok) {
      if (charged.code === "NO_TEAM_CARD") return noCard();
      if (charged.code === "REQUIRES_ACTION" && charged.intent?.client_secret) {
        return NextResponse.json({
          requiresAction: true,
          clientSecret: charged.intent.client_secret,
          paymentIntentId: charged.intent.id,
          stripeAccountId: price.payee,
          ...totals,
        });
      }
      return fail(402, "DECLINED", charged.error);
    }
    if (charged.intent.status !== "succeeded") {
      // Rare for a card: the webhook records the match when it lands.
      return NextResponse.json({ processing: true, ...totals });
    }
    return answer(await finalizeFriendly(charged.intent, price.payee));
  } catch (err) {
    console.error("challenge accept error:", err);
    return NextResponse.json({ error: "Something went wrong accepting the match." }, { status: 500 });
  }
}
