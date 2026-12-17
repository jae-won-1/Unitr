import { NextRequest, NextResponse } from "next/server";
import { stripe } from "@/lib/stripe";
import { adminSupabase } from "@/lib/supabase-admin";
import { ensureStripeCustomer } from "@/lib/stripe-customer";
import { getCaller, unauthorized } from "@/lib/api-auth";
import { paymentRateLimit } from "@/lib/rate-limit";
import { playerCategoryRefusal } from "@/lib/gender-entry";
import { feeOnTop } from "@/lib/payment-fee";
import {
  eventRingerRefusal, finalizeEventRinger, loadEventRingerRequest, loadRingerEvent, teamPayeeAccount,
} from "@/lib/ringer-server";

// Card payment for a ringer spot. The price is a flat fee paid to Uniter and
// is read from the request row server-side — never from the client — so the
// amount can't be tampered with. Availability is re-checked here so a player
// isn't asked for card details for a spot that has just gone.
export async function POST(req: NextRequest) {
  try {
    // The ringer paying is the caller — a playerId in the body would let
    // someone open a spot in another player's name and, worse, reuse their
    // saved Stripe customer.
    const caller = await getCaller(req);
    if (!caller) return unauthorized();
    const limited = await paymentRateLimit(caller.id);
    if (limited) return limited;
    const playerId = caller.id;
    const email = caller.email;

    const { requestId } = await req.json();
    if (!requestId) {
      return NextResponse.json({ error: "Missing requestId" }, { status: 400 });
    }

    // A ringer for a team's entry in an event (lib/ringer-server.ts): the
    // captain's price, paid straight into the team's own account — or, for a
    // free spot, no payment at all.
    const eventRequest = await loadEventRingerRequest(requestId);
    if (eventRequest) {
      const refusal = await eventRingerRefusal(eventRequest, playerId);
      if (refusal) return NextResponse.json({ error: refusal }, { status: 409 });
      const pricePence = Math.max(0, Math.round(eventRequest.price_pence ?? 0));
      if (pricePence === 0) {
        const outcome = await finalizeEventRinger(null, null, { requestId, playerId });
        if (outcome.status === "refunded") return NextResponse.json({ error: outcome.message }, { status: 409 });
        return NextResponse.json({ joined: true, amountPence: 0 });
      }
      const stripeAccount = await teamPayeeAccount(eventRequest.team_id);
      if (!stripeAccount) {
        return NextResponse.json(
          { error: "This team can't take card payments right now. Ask the captain to check Team finance." },
          { status: 409 },
        );
      }
      const event = await loadRingerEvent(eventRequest.open_match_id);
      const feePence = feeOnTop(pricePence);
      const paymentIntent = await stripe.paymentIntents.create(
        {
          amount: pricePence + feePence,
          currency: "gbp",
          automatic_payment_methods: { enabled: true, allow_redirects: "never" },
          // finalizeEventRinger reads everything off this metadata.
          metadata: {
            type: "event_ringer",
            requestId,
            playerId,
            openMatchId: eventRequest.open_match_id,
            teamId: eventRequest.team_id,
            pricePence: String(pricePence),
            feePence: String(feePence),
          },
          description: `Uniter ringer — ${event?.title ?? "event"}`,
          ...(email ? { receipt_email: email } : {}),
        },
        { stripeAccount },
      );
      return NextResponse.json({
        clientSecret: paymentIntent.client_secret,
        stripeAccountId: stripeAccount,
        amountPence: pricePence + feePence,
        pricePence,
        feePence,
      });
    }

    const { data: request } = await adminSupabase
      .from("ringer_requests")
      .select("id, match_id, team_id, spots, price_pence, status")
      .eq("id", requestId)
      .maybeSingle();
    if (!request) return NextResponse.json({ error: "Ringer request not found" }, { status: 404 });
    if (request.status !== "open") {
      return NextResponse.json({ error: "This ringer spot is no longer available." }, { status: 409 });
    }
    // A women's team short of players is asking for women, and the reverse.
    // Checked here, before a card is asked for — never after the charge.
    const wrongCategory = await playerCategoryRefusal(playerId, requestId);
    if (wrongCategory) return NextResponse.json({ error: wrongCategory }, { status: 409 });

    const { data: signups } = await adminSupabase
      .from("ringer_signups")
      .select("player_id")
      .eq("request_id", requestId);
    if ((signups ?? []).some((s) => s.player_id === playerId)) {
      return NextResponse.json({ error: "You've already joined this match." }, { status: 409 });
    }
    if ((signups ?? []).length >= request.spots) {
      return NextResponse.json({ error: "This ringer spot has just been filled." }, { status: 409 });
    }

    const amount = Math.round(request.price_pence ?? 500);

    // Attach to a Stripe customer and mark the card for future off-session
    // reuse, so the player can tick "save this card" before paying. The
    // customer is read from the profile (and written back the first time it is
    // created) rather than taken from the request body — the client already
    // can't be trusted with the amount.
    const customer = await ensureStripeCustomer(playerId, email);

    const paymentIntent = await stripe.paymentIntents.create({
      amount,
      currency: "gbp",
      customer,
      setup_future_usage: "off_session",
      receipt_email: email ?? undefined,
      // allow_redirects "never" keeps the Payment Element to methods that
      // finish in place (cards, wallets). Left on, Stripe offers whatever the
      // LIVE account has enabled — Klarna, iDEAL, Bancontact — and those
      // finish by sending the payer to the provider's own site. Every confirm
      // in this app is confirmPayment({ redirect: "if_required" }) with no
      // return_url, so a payer choosing one of those gets an error instead of
      // a payment. Test mode hides this: fewer methods are enabled there.
      automatic_payment_methods: { enabled: true, allow_redirects: "never" },
      metadata: {
        type: "ringer_fee",
        requestId,
        playerId,
        matchId: request.match_id,
        teamId: request.team_id,
      },
      description: `Uniter ringer spot — £${(amount / 100).toFixed(2)}`,
    });

    return NextResponse.json({ clientSecret: paymentIntent.client_secret, amountPence: amount, customerId: customer });
  } catch (err) {
    console.error("Ringer intent error:", err);
    return NextResponse.json({ error: "Payment setup failed" }, { status: 500 });
  }
}
