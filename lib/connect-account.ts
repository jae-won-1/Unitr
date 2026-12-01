import type Stripe from "stripe";

// How Uniter's Connect accounts (teams' linked bank accounts and venues'
// payout accounts) are described to Stripe when they are created.
//
// They are Express accounts: Stripe runs onboarding and the payouts
// dashboard, and Uniter makes every charge itself as a destination charge,
// so Uniter is the party liable for refunds, disputes and negative balances.
// The legacy `type: "express"` meant exactly that, but Stripe refuses it in
// live mode now that the platform profile names Uniter as the losses
// collector (found 30 Nov: "You tried to create an Accounts v1 connected
// account using the legacy `type` field with your platform as the losses
// collector"). These controller properties are Stripe's documented
// equivalent of an Express account, without `type`
// (docs.stripe.com/connect/migrate-to-controller-properties).
export const EXPRESS_CONTROLLER: Stripe.AccountCreateParams.Controller = {
  losses: { payments: "application" },
  fees: { payer: "application" },
  requirement_collection: "stripe",
  stripe_dashboard: { type: "express" },
};

// Money paid to a team or venue waits this long in its Stripe balance before
// it goes to the bank (user, 1 Dec). Uniter is the losses collector, so a
// refund with reverse_transfer after a payout leaves the account negative and
// Uniter covers it if Stripe can't recover it. A week in the balance means a
// refund almost always finds the money still there. It doesn't protect
// against disputes, which can arrive months later.
export const PAYOUT_DELAY_DAYS = 7;

export const CONNECT_PAYOUT_SETTINGS: Stripe.AccountCreateParams.Settings = {
  payouts: { schedule: { interval: "daily", delay_days: PAYOUT_DELAY_DAYS } },
};
