import type Stripe from "stripe";
import { stripe } from "@/lib/stripe";

// How Uniter's Connect accounts (teams' linked bank accounts and venues'
// payout accounts) are created.
//
// They are Express-style accounts: Stripe runs onboarding and the payouts
// dashboard, and Uniter makes every charge itself as a destination charge,
// so Uniter is the party liable for refunds, disputes and negative balances.
//
// Created through ACCOUNTS V2. Live mode refuses every v1 account with Uniter
// as the losses collector, with `type` or with controller properties alike
// (found 30 Nov and 1 Dec: "You tried to create an Accounts v1 connected
// account with your platform as the losses collector. Use Accounts v2…").
// A v2 account with the RECIPIENT configuration is the one Stripe documents
// for destination charges without on_behalf_of. Everything after creation —
// account sessions, account links, retrieve, login links, transfer_data —
// stays on the v1 API, which accepts a v2 account's id and answers in the v1
// shape (docs.stripe.com/connect/accounts-v2).

// Money paid to a team or venue waits this long in its Stripe balance before
// it goes to the bank (user, 1 Dec). Uniter is the losses collector, so a
// refund with reverse_transfer after a payout leaves the account negative and
// Uniter covers it if Stripe can't recover it. A week in the balance means a
// refund almost always finds the money still there. It doesn't protect
// against disputes, which can arrive months later.
export const PAYOUT_DELAY_DAYS = 7;

type NewAccount = {
  email?: string | null;
  name?: string | null;
  productDescription: string;
  /** Omitted: Stripe's onboarding asks whether it is a company or a person. */
  entityType?: "company" | "individual";
  metadata: Record<string, string>;
};

export async function createConnectAccount(a: NewAccount): Promise<string> {
  const account = await stripe.v2.core.accounts.create({
    dashboard: "express",
    contact_email: a.email ?? undefined,
    display_name: a.name ?? undefined,
    identity: { country: "gb", ...(a.entityType ? { entity_type: a.entityType } : {}) },
    configuration: {
      recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } },
    },
    defaults: {
      currency: "gbp",
      locales: ["en-GB"],
      responsibilities: { fees_collector: "application", losses_collector: "application" },
      profile: { product_description: a.productDescription },
    },
    metadata: a.metadata,
  });

  // The payout delay is a v1 setting. If Stripe won't take it here, the
  // account is still usable — log it rather than fail the link, and set the
  // delay in the dashboard by hand.
  try {
    const settings: Stripe.AccountUpdateParams.Settings = {
      payouts: { schedule: { interval: "daily", delay_days: PAYOUT_DELAY_DAYS } },
    };
    await stripe.accounts.update(account.id, { settings });
  } catch (err) {
    console.error("connect-account: payout delay not set on", account.id, err instanceof Error ? err.message : err);
  }

  return account.id;
}
