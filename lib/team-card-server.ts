import type Stripe from "stripe";
import { stripe } from "@/lib/stripe";
import { adminSupabase } from "@/lib/supabase-admin";
import { loadNames, STRIPE_LIVEMODE } from "@/lib/team-finance-server";
import type { TeamCard } from "@/lib/team-finance";

// The team card — server half (supabase_team_card.sql). A card a leader saves
// on a Stripe customer that belongs to the team, used to pay for the team's
// event entries (lib/event-entry-server.ts), pitch bookings (/api/book/pitch)
// and friendlies (/api/challenges/accept) — chargeTeamCard below.

export type TeamCardRow = {
  team_id: string;
  stripe_customer_id: string;
  stripe_payment_method_id: string | null;
  brand: string | null;
  last4: string | null;
  exp_month: number | null;
  exp_year: number | null;
  funding: string | null;
  saved_by: string | null;
};

/** Thrown while supabase_team_card.sql hasn't been run. */
export class TeamCardTableMissing extends Error {}

const MISSING_TABLE = new Set(["42P01", "PGRST205"]);

export async function loadTeamCard(teamId: string): Promise<TeamCardRow | null> {
  const { data, error } = await adminSupabase
    .from("team_cards")
    .select("team_id, stripe_customer_id, stripe_payment_method_id, brand, last4, exp_month, exp_year, funding, saved_by")
    .eq("team_id", teamId).eq("livemode", STRIPE_LIVEMODE).maybeSingle();
  if (error) {
    if (MISSING_TABLE.has(error.code ?? "")) throw new TeamCardTableMissing();
    throw new Error(`team card lookup failed: ${error.message}`);
  }
  return (data as TeamCardRow | null) ?? null;
}

/** The team's Stripe customer, created the first time a leader adds a card. */
export async function ensureTeamCustomer(teamId: string): Promise<string> {
  const existing = await loadTeamCard(teamId);
  if (existing) return existing.stripe_customer_id;

  const { data: team } = await adminSupabase.from("teams").select("name").eq("id", teamId).maybeSingle();
  const customer = await stripe.customers.create(
    {
      name: (team?.name as string | undefined)?.trim() || "Uniter team",
      metadata: { teamId, type: "uniter_team" },
    },
    // Two leaders tapping at once must not give the team two customers.
    { idempotencyKey: `team-customer-${teamId}-${STRIPE_LIVEMODE ? "live" : "test"}` },
  );
  const { error } = await adminSupabase.from("team_cards").upsert(
    { team_id: teamId, livemode: STRIPE_LIVEMODE, stripe_customer_id: customer.id },
    { onConflict: "team_id,livemode", ignoreDuplicates: true },
  );
  if (error) throw new Error(`team card row failed: ${error.message}`);
  return (await loadTeamCard(teamId))?.stripe_customer_id ?? customer.id;
}

/** Write a card Stripe has confirmed onto the team's row. */
export async function recordTeamCard(teamId: string, pm: Stripe.PaymentMethod, savedBy: string | null): Promise<void> {
  if (!pm.card) throw new Error("team card record: not a card");
  const { error } = await adminSupabase.from("team_cards").update({
    stripe_payment_method_id: pm.id,
    brand: pm.card.brand,
    last4: pm.card.last4,
    exp_month: pm.card.exp_month,
    exp_year: pm.card.exp_year,
    funding: pm.card.funding,
    saved_by: savedBy,
    updated_at: new Date().toISOString(),
  }).eq("team_id", teamId).eq("livemode", STRIPE_LIVEMODE);
  if (error) throw new Error(`team card save failed: ${error.message}`);
}

/**
 * A card Stripe holds for the team that the row doesn't know about: the
 * leader confirmed it, then the app never got as far as "save" (closed, lost
 * signal, a bank redirect that reloaded the page). Unlinking detaches every
 * card from the team's customer, so one still attached there was meant to
 * stay: record the newest. Only asked when the row says there is no card.
 */
export async function recoverTeamCard(teamId: string, row: TeamCardRow | null): Promise<TeamCardRow | null> {
  if (!row || row.stripe_payment_method_id) return row;
  const intents = await stripe.setupIntents.list({
    customer: row.stripe_customer_id, limit: 10, expand: ["data.payment_method"],
  });
  const found = intents.data.find((si) => {
    const pm = si.payment_method;
    return si.status === "succeeded" && si.metadata?.teamId === teamId
      && !!pm && typeof pm !== "string" && !!pm.card && pm.customer === row.stripe_customer_id;
  });
  if (!found) return row;
  await recordTeamCard(teamId, found.payment_method as Stripe.PaymentMethod, found.metadata?.savedBy ?? null);
  return loadTeamCard(teamId);
}

/** Detach every card on the team's customer, so none can be charged. */
export async function detachAllTeamCards(customerId: string): Promise<void> {
  const cards = await stripe.paymentMethods.list({ customer: customerId, type: "card", limit: 100 });
  for (const pm of cards.data) {
    try {
      await stripe.paymentMethods.detach(pm.id);
    } catch (e) {
      const err = e as { code?: string; message?: string };
      // Already gone is what we wanted.
      if (err.code !== "resource_missing" && !/not attached/i.test(err.message ?? "")) throw e;
    }
  }
}

export type TeamCardCharge =
  | { ok: true; intent: Stripe.PaymentIntent }
  | {
      ok: false;
      code: "NO_TEAM_CARD" | "REQUIRES_ACTION" | "DECLINED";
      error: string;
      /** REQUIRES_ACTION with `allowAction`: the open intent the app finishes. */
      intent?: Stripe.PaymentIntent;
    };

/**
 * Charge the team card — the one way a team pays for anything (user, 2 Dec):
 * pitch bookings, event entries and friendlies.
 *
 * `stripeAccount` names who is paid. With one, it is a DIRECT charge on that
 * account (a venue's, or a host team's linked account): the card is copied
 * onto it from the team's customer, the money is that account's from the
 * start, and Uniter's fee is the application fee. Without one it is Uniter's
 * own sale (Uniter's events).
 *
 * `offSession` when the team's leaders aren't the ones pressing the button
 * (the posting team's half of a friendly): a bank that wants an approval then
 * gets a REQUIRES_ACTION and nothing is charged. With a leader present and
 * `allowAction`, a bank approval leaves the intent open for the app to finish
 * (its client secret is on `intent`); without `allowAction` it is cancelled.
 */
export async function chargeTeamCard(opts: {
  teamId: string;
  amountPence: number;
  /** Uniter's fee, out of a direct charge. Ignored for Uniter's own sale. */
  applicationFeePence?: number;
  stripeAccount: string | null;
  offSession?: boolean;
  allowAction?: boolean;
  metadata: Record<string, string>;
  description: string;
  idempotencyKey?: string;
}): Promise<TeamCardCharge> {
  let card: TeamCardRow | null;
  try {
    card = await loadTeamCard(opts.teamId);
  } catch (e) {
    if (e instanceof TeamCardTableMissing) {
      return { ok: false, code: "NO_TEAM_CARD", error: "The team card isn't set up on this database yet — run supabase_team_card.sql." };
    }
    throw e;
  }
  if (!card?.stripe_payment_method_id) {
    return { ok: false, code: "NO_TEAM_CARD", error: "No team card saved. A captain or co-captain adds one in Team finance." };
  }

  const onAccount = opts.stripeAccount ? { stripeAccount: opts.stripeAccount } : undefined;
  const fee = opts.stripeAccount && (opts.applicationFeePence ?? 0) > 0
    ? { application_fee_amount: opts.applicationFeePence } : {};
  const approval = "The team card's bank wants to approve this payment.";
  try {
    // A direct charge needs its own copy of the card on the paid account; a
    // copy has no customer there, so the intent names none.
    const paymentMethod = opts.stripeAccount
      ? (await stripe.paymentMethods.create(
          { customer: card.stripe_customer_id, payment_method: card.stripe_payment_method_id },
          onAccount,
        )).id
      : card.stripe_payment_method_id;
    const intent = await stripe.paymentIntents.create({
      amount: opts.amountPence,
      currency: "gbp",
      payment_method: paymentMethod,
      ...(opts.stripeAccount ? {} : { customer: card.stripe_customer_id }),
      payment_method_types: ["card"],
      confirm: true,
      ...(opts.offSession ? { off_session: true } : {}),
      ...fee,
      metadata: { ...opts.metadata, paidWith: "team_card" },
      description: opts.description,
    }, { ...(onAccount ?? {}), ...(opts.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : {}) });

    if (intent.status === "succeeded" || intent.status === "processing") return { ok: true, intent };
    if (intent.status === "requires_action" && opts.allowAction && !opts.offSession) {
      return { ok: false, code: "REQUIRES_ACTION", error: approval, intent };
    }
    await stripe.paymentIntents.cancel(intent.id, {}, onAccount).catch(() => {});
    return intent.status === "requires_action"
      ? { ok: false, code: "REQUIRES_ACTION", error: approval }
      : { ok: false, code: "DECLINED", error: "The team card couldn't be charged. Check it in Team finance." };
  } catch (err) {
    const e = err as { code?: string; message?: string; type?: string };
    if (e.code === "authentication_required") return { ok: false, code: "REQUIRES_ACTION", error: approval };
    if (e.type === "StripeCardError" || e.code === "card_declined" || e.code === "expired_card") {
      return { ok: false, code: "DECLINED", error: `The team card was declined${e.message ? `: ${e.message}` : "."} Check it, or replace it in Team finance.` };
    }
    throw err;
  }
}

/** What a leader's screen shows: the saved card, or nothing. */
export async function describeTeamCard(row: TeamCardRow | null, callerId: string): Promise<TeamCard | null> {
  if (!row?.stripe_payment_method_id) return null;
  const savedByName = row.saved_by ? (await loadNames([row.saved_by])).get(row.saved_by) ?? null : null;
  return {
    brand: row.brand,
    last4: row.last4,
    expMonth: row.exp_month,
    expYear: row.exp_year,
    funding: row.funding,
    savedByName,
    savedByMe: row.saved_by === callerId,
  };
}
