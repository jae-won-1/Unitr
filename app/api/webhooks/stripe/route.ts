import { NextRequest, NextResponse } from "next/server";
import type Stripe from "stripe";
import { stripe } from "@/lib/stripe";
import { adminSupabase } from "@/lib/supabase-admin";
import { applyRequestPayment } from "@/lib/team-finance-server";
import { finalizeEventEntry } from "@/lib/event-entry-server";
import { finalizeFriendly } from "@/lib/friendly-server";
import { finalizeEventRinger } from "@/lib/ringer-server";

// Stripe webhook — the ONLY place a card payment turns into team credit.
//
// The browser used to do this: confirmPayment() resolved, then the client
// called add_credit(). Nothing tied the two together, so credit could be
// minted without paying, and a payment whose tab closed mid-flow charged the
// player and credited nobody. Stripe tells us here instead, and keeps
// retrying until we acknowledge, so the credit survives a closed tab.
//
// Idempotency lives in credit_from_payment(), keyed on the PaymentIntent id
// — Stripe delivers at-least-once and will replay events.

export const runtime = "nodejs";        // needs the raw body and node crypto
export const dynamic = "force-dynamic"; // never cache a webhook

// A bell notification for every admin. Best effort: a failed notification must
// not make Stripe redeliver an event whose money side already succeeded.
async function notifyStaff(title: string, body: string): Promise<void> {
  const { data: admins } = await adminSupabase.from("profiles").select("id").eq("account_type", "admin");
  if (!admins?.length) return;
  const { error } = await adminSupabase.from("notifications").insert(
    admins.map((a) => ({ user_id: a.id, type: "stripe_dispute", title, body, link: "/admin/finance" })),
  );
  if (error) console.error("stripe-webhook: staff notification failed:", error.message);
}

export async function POST(req: NextRequest) {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    console.error("stripe-webhook: STRIPE_WEBHOOK_SECRET is not set");
    return NextResponse.json({ error: "Webhook not configured" }, { status: 500 });
  }
  // credit_from_payment is granted to service_role only. Without the service
  // key adminSupabase silently falls back to the anon key and every credit
  // would fail permission-denied — fail loudly here instead.
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()) {
    console.error("stripe-webhook: SUPABASE_SERVICE_ROLE_KEY is not set");
    return NextResponse.json({ error: "Webhook not configured" }, { status: 500 });
  }

  const signature = req.headers.get("stripe-signature");
  if (!signature) {
    return NextResponse.json({ error: "Missing stripe-signature" }, { status: 400 });
  }

  // Must be the raw, unparsed body — any reserialisation breaks the signature.
  const rawBody = await req.text();

  // Two endpoints point here: Uniter's own account's events, and events on
  // connected accounts (a payment request is a direct charge on the team's
  // account, so its events only arrive on the Connect endpoint). Each has its
  // own signing secret.
  const connectSecret = process.env.STRIPE_CONNECT_WEBHOOK_SECRET?.trim();
  let event: Stripe.Event;
  try {
    try {
      event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
    } catch (err) {
      if (!connectSecret) throw err;
      event = stripe.webhooks.constructEvent(rawBody, signature, connectSecret);
    }
  } catch (err) {
    // Unverified: could be anyone. Never act on it.
    console.error("stripe-webhook: signature verification failed:", (err as Error).message);
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  try {
    switch (event.type) {
      case "payment_intent.succeeded": {
        const pi = event.data.object as Stripe.PaymentIntent;

        // A member paying a payment request (docs/PAYMENT_PIVOT.md). The money
        // went to the team's own linked account as part of the charge; all
        // that is left is to tick their row. Idempotent on the intent id, and
        // /api/finance/confirm-payment may already have done it.
        if (pi.metadata?.type === "payment_request") {
          try {
            const outcome = await applyRequestPayment(pi);
            console.log(`stripe-webhook: payment request ${pi.id}: ${outcome}`);
          } catch (err) {
            // The payer HAS been charged — 5xx so Stripe redelivers.
            console.error("stripe-webhook:", (err as Error).message);
            return NextResponse.json({ error: "Could not record payment" }, { status: 500 });
          }
          break;
        }

        // An event entry paid by the team card. /api/tournaments/join records
        // it when the payer's app comes back; this is for the app that never
        // does. Same function, idempotent, and it refunds the card if the
        // entry can no longer stand. A venue's or a team's event is charged on
        // the host's account, so it arrives on the Connect endpoint with
        // event.account set.
        if (pi.metadata?.type === "event_entry") {
          try {
            const outcome = await finalizeEventEntry(pi, event.account ?? null);
            console.log(`stripe-webhook: event entry ${pi.id}: ${outcome.status}`);
          } catch (err) {
            // The payer HAS been charged — 5xx so Stripe redelivers.
            console.error("stripe-webhook:", (err as Error).message);
            return NextResponse.json({ error: "Could not record entry" }, { status: 500 });
          }
          break;
        }

        // A friendly's challenger paying their half with the team card, on the
        // venue's (or the posting team's) account — so on the Connect
        // endpoint. /api/challenges/accept records the match when the app
        // comes back; this is for the app that doesn't. Idempotent.
        // A ringer paying into a team's account for an event spot — on the
        // Connect endpoint. /api/ringer/join records it when the app comes
        // back; this is for the app that doesn't. Idempotent.
        if (pi.metadata?.type === "event_ringer") {
          try {
            const outcome = await finalizeEventRinger(pi, event.account ?? null);
            console.log(`stripe-webhook: event ringer ${pi.id}: ${outcome.status}`);
          } catch (err) {
            console.error("stripe-webhook:", (err as Error).message);
            return NextResponse.json({ error: "Could not record ringer" }, { status: 500 });
          }
          break;
        }

        if (pi.metadata?.type === "friendly_accept") {
          try {
            const outcome = await finalizeFriendly(pi, event.account ?? null);
            console.log(`stripe-webhook: friendly ${pi.id}: ${outcome.status}`);
          } catch (err) {
            console.error("stripe-webhook:", (err as Error).message);
            return NextResponse.json({ error: "Could not record match" }, { status: 500 });
          }
          break;
        }

        if (pi.metadata?.type !== "team_credits") break;   // other flows settle elsewhere

        const teamId = pi.metadata.teamId;
        if (!teamId) {
          // Nothing to credit and a retry can't fix it — ack so Stripe stops.
          console.error(`stripe-webhook: ${pi.id} has type=team_credits but no teamId`);
          break;
        }

        // Test money never becomes team credit: preview mode and local
        // development share the live database, and credit is spent for real
        // — a venue transfer, a refund to a card (CLAUDE.md, Preview mode).
        if (!pi.livemode) {
          console.log(`stripe-webhook: ${pi.id} is a test payment — no credit granted`);
          break;
        }

        // amount_received is what actually landed; amount is what we asked for.
        const amountPence = pi.amount_received || pi.amount;
        const { data, error } = await adminSupabase.rpc("credit_from_payment", {
          p_team_id: teamId,
          p_amount_pence: amountPence,
          p_player_id: pi.metadata.playerId || null,
          p_payment_intent_id: pi.id,
        });

        if (error) {
          // The player HAS been charged. Return 5xx so Stripe redelivers
          // rather than losing the credit — the RPC is idempotent, so a
          // replay after a partial success is harmless.
          console.error(`stripe-webhook: credit failed for ${pi.id}:`, error.message);
          return NextResponse.json({ error: "Could not apply credit" }, { status: 500 });
        }
        console.log(`stripe-webhook: credited ${amountPence}p to team ${teamId} (${pi.id}), balance now ${data}p`);
        break;
      }

      // A refund — ours from /api/credit/refund, or one made by hand in the
      // Stripe dashboard. Either way the credit that payment granted has to
      // come back off the team, or the ledger says a team holds money the
      // bank has already returned.
      //
      // refund_credit is idempotent on the refund id, so our own route having
      // debited it already makes this a no-op. That is deliberate: the route
      // debits for an immediate answer, this is the safety net for when it
      // couldn't, and for refunds the app never saw.
      case "charge.refunded": {
        const charge = event.data.object as Stripe.Charge;
        const piId = typeof charge.payment_intent === "string"
          ? charge.payment_intent
          : charge.payment_intent?.id;
        if (!piId) break;

        // A refunded payment-request payment never became team credit: take it
        // back off what the member is recorded as having paid instead. The
        // function takes the charge's cumulative refunded total, so a
        // redelivery is harmless. On a database without
        // supabase_team_finance.sql the lookup simply finds nothing.
        const { data: requestPayment } = await adminSupabase
          .from("payment_request_payments").select("id")
          .eq("stripe_payment_intent_id", piId).maybeSingle();
        if (requestPayment) {
          const { error } = await adminSupabase.rpc("reverse_request_payment", {
            p_payment_intent_id: piId,
            p_refunded_total_pence: charge.amount_refunded,
          });
          if (error) {
            console.error(`stripe-webhook: request refund failed for ${piId}:`, error.message);
            return NextResponse.json({ error: "Could not apply refund" }, { status: 500 });
          }
          break;
        }
        // Anything else on a connected account never became team credit.
        if (event.account) break;

        // The event's own refunds list can be truncated, so ask for the set.
        const refunds = await stripe.refunds.list({ charge: charge.id, limit: 100 });

        for (const refund of refunds.data) {
          if (refund.status !== "succeeded") continue;

          // Which team's credit did this payment create? The deposit row the
          // webhook (or settle-match) wrote is the record of that — safer
          // than the PaymentIntent metadata, which a ringer fee or a card
          // setup wouldn't have filled in the same way.
          const { data: deposit } = await adminSupabase
            .from("team_credit_transactions")
            .select("team_id, player_id, amount_pence")
            .eq("stripe_payment_intent_id", piId)
            .maybeSingle();
          if (!deposit) continue;   // a payment that never became team credit

          // Never reverse more credit than the payment granted: settle-match
          // charges the share plus the 5% fee but only credits the share, so
          // a full refund of that charge exceeds the credit it created.
          const amount = Math.min(refund.amount, deposit.amount_pence as number);
          if (amount <= 0) continue;

          const { error } = await adminSupabase.rpc("refund_credit", {
            p_team_id: deposit.team_id,
            p_amount_pence: amount,
            p_player_id: deposit.player_id,
            p_stripe_refund_id: refund.id,
            p_payment_intent_id: piId,
            // The money is already back on the card. If the team has spent
            // the credit since, the balance goes negative and they owe it —
            // see supabase_refunds.sql.
            p_allow_negative: true,
          });
          if (error) {
            console.error(`stripe-webhook: refund reversal failed for ${refund.id}:`, error.message);
            return NextResponse.json({ error: "Could not apply refund" }, { status: 500 });
          }
          console.log(`stripe-webhook: reversed ${amount}p from team ${deposit.team_id} (${refund.id})`);
        }
        break;
      }

      // A card dispute (chargeback). Stripe pulls the disputed amount out of
      // the platform balance the moment it opens, so the money is gone exactly
      // as with a refund — the credit it created comes back off the team, by
      // the same refund_credit, keyed on the dispute id so a redelivery can't
      // take it twice. Staff are told, because a dispute needs evidence
      // submitted in the Stripe dashboard within its deadline.
      case "charge.dispute.created": {
        const dispute = event.data.object as Stripe.Dispute;
        // A dispute on a team's own account is between the team and Stripe,
        // who covers it — the team answers it in its Stripe dashboard.
        if (event.account) break;
        const piId = typeof dispute.payment_intent === "string"
          ? dispute.payment_intent
          : dispute.payment_intent?.id;

        const { data: deposit } = piId
          ? await adminSupabase.from("team_credit_transactions")
              .select("team_id, player_id, amount_pence")
              .eq("stripe_payment_intent_id", piId).maybeSingle()
          : { data: null };

        if (deposit) {
          const amount = Math.min(dispute.amount, deposit.amount_pence as number);
          if (amount > 0) {
            const { error } = await adminSupabase.rpc("refund_credit", {
              p_team_id: deposit.team_id,
              p_amount_pence: amount,
              p_player_id: deposit.player_id,
              p_stripe_refund_id: dispute.id,
              p_payment_intent_id: piId,
              p_allow_negative: true,
            });
            if (error) {
              console.error(`stripe-webhook: dispute reversal failed for ${dispute.id}:`, error.message);
              return NextResponse.json({ error: "Could not apply dispute" }, { status: 500 });
            }
            console.log(`stripe-webhook: dispute ${dispute.id} reversed ${amount}p from team ${deposit.team_id}`);
          }
        }

        await notifyStaff(
          "Card dispute opened",
          `A £${(dispute.amount / 100).toFixed(2)} payment is disputed (${dispute.reason}). `
            + (deposit ? "The team credit it created has been taken back. " : "")
            + "Respond in the Stripe dashboard before the deadline.",
        );
        break;
      }

      // The bank's verdict. Won: Stripe returns the money to the platform.
      // The credit is NOT reinstated automatically — deliberately, because a
      // won dispute is rare and staff should decide, in the SQL editor, whether
      // the team gets it back. Lost: nothing more to do.
      case "charge.dispute.closed": {
        const dispute = event.data.object as Stripe.Dispute;
        if (event.account) break;
        await notifyStaff(
          dispute.status === "won" ? "Card dispute won" : "Card dispute closed",
          dispute.status === "won"
            ? `Dispute ${dispute.id} was won and the £${(dispute.amount / 100).toFixed(2)} is back with Uniter. The team's credit was not reinstated — do that by hand if it should be.`
            : `Dispute ${dispute.id} closed as ${dispute.status}.`,
        );
        break;
      }

      case "payment_intent.payment_failed": {
        const pi = event.data.object as Stripe.PaymentIntent;
        console.warn(`stripe-webhook: payment failed ${pi.id}: ${pi.last_payment_error?.message ?? "unknown"}`);
        break;
      }

      default:
        break;  // unhandled types are acknowledged, not retried
    }
  } catch (err) {
    console.error("stripe-webhook: handler threw:", err);
    return NextResponse.json({ error: "Handler error" }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
