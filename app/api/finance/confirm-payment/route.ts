import { NextRequest, NextResponse } from "next/server";
import { stripe } from "@/lib/stripe";
import { getCallerId, unauthorized } from "@/lib/api-auth";
import { applyRequestPayment, financeOff, loadFinanceAccount } from "@/lib/team-finance-server";

export const dynamic = "force-dynamic";

// The payer's browser saying "that card payment finished". The Stripe webhook
// records the same payment; this exists so the tick shows straight away and so
// local development works without a webhook forwarder. Whichever arrives
// second does nothing (apply_request_payment is idempotent on the intent).
//
// Nothing is believed from the body except which intent to look at: Stripe is
// asked whether it succeeded, and it has to be the caller's own payment.
export async function POST(req: NextRequest) {
  const off = financeOff();
  if (off) return off;

  try {
    const callerId = await getCallerId(req);
    if (!callerId) return unauthorized();

    const { paymentIntentId, stripeAccountId } = await req.json().catch(() => ({}));
    if (typeof paymentIntentId !== "string" || !paymentIntentId.startsWith("pi_")) {
      return NextResponse.json({ error: "Missing paymentIntentId" }, { status: 400 });
    }
    // A request payment is a direct charge on the team's account, so the
    // intent lives there. An app from before direct charges sends no account;
    // it can only have a platform intent, which is looked up as before.
    const onAccount = typeof stripeAccountId === "string" && stripeAccountId.startsWith("acct_") ? stripeAccountId : null;

    const pi = await stripe.paymentIntents.retrieve(paymentIntentId, {}, onAccount ? { stripeAccount: onAccount } : undefined);
    if (pi.metadata?.type !== "payment_request" || pi.metadata.playerId !== callerId) {
      return NextResponse.json({ error: "That isn't your payment." }, { status: 403 });
    }
    // The account came from the body: it must be the one the database holds
    // for the team the intent says it paid.
    if (onAccount) {
      const account = pi.metadata.teamId ? await loadFinanceAccount(pi.metadata.teamId) : null;
      if (account?.stripe_account_id !== onAccount) {
        return NextResponse.json({ error: "That isn't your payment." }, { status: 403 });
      }
    }
    if (pi.status !== "succeeded") {
      // Still processing: the webhook will record it when it lands.
      return NextResponse.json({ applied: false, status: pi.status });
    }

    const outcome = await applyRequestPayment(pi);
    return NextResponse.json({ applied: outcome === "applied" || outcome === "already" });
  } catch (err) {
    console.error("finance/confirm-payment error:", err);
    return NextResponse.json({ error: "Couldn't confirm that payment." }, { status: 500 });
  }
}
