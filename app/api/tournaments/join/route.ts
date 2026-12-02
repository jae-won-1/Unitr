import { NextRequest, NextResponse } from "next/server";
import { adminSupabase } from "@/lib/supabase-admin";
import { getCallerId, isTeamLeader, forbidden, unauthorized } from "@/lib/api-auth";
import { stripe } from "@/lib/stripe";
import { paymentRateLimit } from "@/lib/rate-limit";
import {
  afterEventEntry, entryPayee, finalizeEventEntry, isRefusal, loadEvent, priceEventEntry,
} from "@/lib/event-entry-server";
import { chargeTeamCard, loadTeamCard, TeamCardTableMissing } from "@/lib/team-card-server";

// Entering an event — every event, paid with the TEAM CARD (user, 2 Dec).
// There is no team credit any more. A leader saves a card for the team in
// Team finance (/api/finance/team-card) — ideally the debit card of the team's
// linked bank account, which is where the squad's payment requests are paid
// out — and entries are charged to it. Three calls, all from the entry sheet:
//
//   1. quote: true — check the entry and price it (invitation discount, the
//      fee on top). Nothing is charged; the leader sees the total and the card.
//   2. no paymentIntentId — charge the team card, the leader present. A venue's
//      or a team's event is a direct charge on that host's Stripe account;
//      Uniter's own event is an ordinary sale (lib/event-entry-server.ts).
//      Usually that is the end: the entry is recorded at once. If the bank
//      wants the leader to approve it, the answer carries the client secret
//      and the account it is on, for the app to finish.
//   3. paymentIntentId (+ stripeAccountId) — after the app finished that
//      approval: verify the intent with Stripe and record the entry.
//
// Recording is finalizeEventEntry, idempotent, and also run by the Stripe
// webhook — so an app that dies after paying still ends up entered — and it
// refunds the card if the event filled or was cancelled while the payment was
// going through. A free entry is simply recorded.

type Body = {
  openMatchId: string;
  teamId: string;
  teamName?: string;
  paymentIntentId?: string;
  stripeAccountId?: string;
  quote?: boolean;
};

async function enterByCard(userId: string, body: Body) {
  const { openMatchId, teamId, teamName, paymentIntentId, quote } = body;

  const entered = (buyInPence: number, totalPence: number) =>
    NextResponse.json({ ok: true, buyInPence, totalPence, paidBy: "team_card" });

  // ── 3. Finish after the bank's approval ──
  if (paymentIntentId) {
    // The intent lives on the host's account (or Uniter's, for Uniter's own
    // event). Which account that is comes from the event, never the body: the
    // body's account only has to agree with it.
    const event = await loadEvent(openMatchId);
    if (!event) return NextResponse.json({ error: "Tournament not found" }, { status: 404 });
    const who = await entryPayee(event);
    const payee = isRefusal(who) ? null : who.payee;
    if ((body.stripeAccountId ?? null) !== payee) return forbidden("That payment isn't for this entry.");

    const pi = await stripe.paymentIntents.retrieve(paymentIntentId, {}, payee ? { stripeAccount: payee } : {});
    if (pi.metadata?.type !== "event_entry" || pi.metadata.openMatchId !== openMatchId
        || pi.metadata.teamId !== teamId) {
      return forbidden("That payment isn't for this entry.");
    }
    if (pi.status !== "succeeded") {
      return NextResponse.json({ error: "That payment hasn't gone through yet." }, { status: 409 });
    }
    const outcome = await finalizeEventEntry(pi, payee);
    if (outcome.status === "refunded") {
      return NextResponse.json({ error: outcome.reason, refunded: true }, { status: 409 });
    }
    if (outcome.status === "not_an_entry") {
      return NextResponse.json({ error: "That payment isn't for an entry." }, { status: 400 });
    }
    return entered(outcome.buyInPence, outcome.totalPence);
  }

  const price = await priceEventEntry(openMatchId, teamId);
  if (isRefusal(price)) return NextResponse.json({ error: price.refusal }, { status: price.status });

  // Nothing to pay (a full-discount invitation, a free event): just enter.
  if (price.totalPence <= 0) {
    if (quote) return NextResponse.json({ quote: true, buyInPence: 0, feePence: 0, totalPence: 0, card: null });
    const { error: joinErr } = await adminSupabase.from("open_match_teams").insert({
      open_match_id: openMatchId, team_id: teamId, team_name: teamName ?? "",
      joined_by: userId, payment_status: "paid",
    });
    if (joinErr) {
      return NextResponse.json({ error: `Couldn't enter the tournament: ${joinErr.message}` }, { status: 500 });
    }
    await afterEventEntry({
      event: price.event, teamId, userId, joinedBefore: price.joinedCount, invite: price.invite,
    });
    return entered(0, 0);
  }

  const totals = { buyInPence: price.buyInPence, feePence: price.feePence, totalPence: price.totalPence };
  const noCard = () => NextResponse.json({
    error: "Your team hasn't saved a team card yet. Add one in Team finance — it pays for entries.",
    code: "NO_TEAM_CARD",
    ...totals,
  }, { status: 409 });

  // ── 1. The price, and the card it will go on ──
  if (quote) {
    let card;
    try {
      card = await loadTeamCard(teamId);
    } catch (err) {
      if (err instanceof TeamCardTableMissing) {
        return NextResponse.json(
          { error: "The team card isn't set up on this database yet — run supabase_team_card.sql." },
          { status: 503 },
        );
      }
      throw err;
    }
    if (!card?.stripe_payment_method_id) return noCard();
    return NextResponse.json({ quote: true, ...totals, card: { brand: card.brand, last4: card.last4 } });
  }

  // ── 2. Charge the team card ──
  const limited = await paymentRateLimit(userId);
  if (limited) return limited;

  const charged = await chargeTeamCard({
    teamId,
    amountPence: price.totalPence,
    // On a host's account Uniter's fee is the application fee; on Uniter's own
    // sale the whole charge is Uniter's already.
    applicationFeePence: price.feePence,
    stripeAccount: price.payee,
    // Confirmed now, with the leader present (not off-session): if the bank
    // wants an approval, the app shows it to the leader who pressed Pay.
    allowAction: true,
    // finalizeEventEntry records the entry off this metadata — the only link
    // between the charge and what it bought.
    metadata: {
      type: "event_entry",
      openMatchId,
      teamId,
      userId,
      teamName: (teamName ?? "").slice(0, 120),
      buyInPence: String(price.buyInPence),
      feePence: String(price.feePence),
      host: price.host,
      ...(price.invite && price.invite.status === "pending" ? { inviteId: price.invite.id } : {}),
    },
    description: `Uniter — entry to ${price.event.title || "a tournament"}`,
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
    return NextResponse.json({ error: charged.error }, { status: 402 });
  }

  if (charged.intent.status === "processing") {
    // Rare for a card; the webhook records the entry when it lands.
    return NextResponse.json({ ok: true, processing: true, ...totals, paidBy: "team_card" });
  }
  const outcome = await finalizeEventEntry(charged.intent, price.payee);
  if (outcome.status === "refunded") {
    return NextResponse.json({ error: outcome.reason, refunded: true }, { status: 409 });
  }
  return entered(price.buyInPence, price.totalPence);
}

export async function POST(req: NextRequest) {
  try {
    // Entering a tournament spends the team's money, so the entrant is the
    // signed-in caller, not whoever the body claims.
    const userId = await getCallerId(req);
    if (!userId) return unauthorized();

    const body = await req.json();
    const { openMatchId, teamId } = body;
    if (!openMatchId || !teamId) {
      return NextResponse.json({ error: "Missing openMatchId or teamId" }, { status: 400 });
    }
    if (!(await isTeamLeader(userId, teamId))) {
      return forbidden("Only the captain or a co-captain can enter the team into a tournament.");
    }
    return await enterByCard(userId, body as Body);
  } catch (err) {
    console.error("tournaments/join error:", err);
    return NextResponse.json({ error: "Could not join tournament" }, { status: 500 });
  }
}
