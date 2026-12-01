import { stripe } from "@/lib/stripe";

// How Uniter's Connect accounts (teams' linked bank accounts and venues'
// payout accounts) are created.
//
// STRIPE COVERS LOSSES (user, 1 Dec). Live mode refuses to let Uniter be the
// losses collector at all — v1 or v2 (found 30 Nov – 1 Dec,
// `account_creation_losses_collector_unavailable`). So each account is its
// own merchant: a payment to it is a DIRECT charge made on that account
// (`stripeAccount`), Stripe takes its processing fee from it and handles its
// refunds, disputes and negative balances, and Uniter is not liable. Stripe
// does not allow the Express dashboard with Stripe-covered losses, so the
// account holder gets the full Stripe dashboard, signing in with their own
// Stripe login.
//
// Created through ACCOUNTS V2; everything after creation — account sessions,
// account links, retrieve — stays on the v1 API, which accepts a v2 account's
// id and answers in the v1 shape (docs.stripe.com/connect/accounts-v2). In
// that shape the account is ready once `capabilities.card_payments` is active.
//
// Answers Stripe would otherwise ask the leader for are filled in here, so
// onboarding is shorter: the business type and what the business does.

type NewAccount = {
  email?: string | null;
  name?: string | null;
  productDescription: string;
  /** Card-network category: 7997 sports clubs, 7941 athletic fields. */
  mcc: string;
  entityType: "company" | "individual";
  metadata: Record<string, string>;
};

export async function createConnectAccount(a: NewAccount): Promise<string> {
  const account = await stripe.v2.core.accounts.create({
    dashboard: "full",
    contact_email: a.email ?? undefined,
    display_name: a.name ?? undefined,
    identity: { country: "gb", entity_type: a.entityType },
    configuration: {
      merchant: {
        mcc: a.mcc,
        capabilities: { card_payments: { requested: true } },
      },
    },
    defaults: {
      currency: "gbp",
      locales: ["en-GB"],
      responsibilities: { fees_collector: "stripe", losses_collector: "stripe" },
      profile: { product_description: a.productDescription },
    },
    metadata: a.metadata,
  });
  return account.id;
}

/** Whether a (v1-shaped) account can take a direct card charge yet. */
export function canTakeCards(account: { capabilities?: { card_payments?: string } | null; charges_enabled?: boolean }): boolean {
  return account.capabilities?.card_payments === "active" && account.charges_enabled !== false;
}

/** Where a leader manages the account: Stripe's own dashboard, under their own login. */
export const STRIPE_DASHBOARD_URL = "https://dashboard.stripe.com/";
