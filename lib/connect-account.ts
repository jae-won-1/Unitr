import type Stripe from "stripe";
import { stripe } from "@/lib/stripe";
import type { BankAccountDetails } from "@/lib/team-finance";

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
// onboarding is shorter (user, 10 Dec: "only the steps needed to accept
// payments"): the business type, what the business does, its card category,
// and — for a person — their name and email from their Uniter account.
// Stripe shows prefilled answers for the holder to confirm or correct rather
// than asking them; measured on a test account, name + email take 3 of the
// 15 questions off the list. Nothing else can be: the holder's phone, date of
// birth, address and bank account, the terms, and (because Stripe covers
// losses, so the account has the full dashboard) a Stripe login are what
// Stripe requires before an account can take a card payment.

type NewAccount = {
  email?: string | null;
  name?: string | null;
  productDescription: string;
  /** Card-network category: 7997 sports clubs, 7941 athletic fields. */
  mcc: string;
  entityType: "company" | "individual";
  /** The person the account is for, when entityType is individual: their full name. */
  personName?: string | null;
  metadata: Record<string, string>;
};

/**
 * A full name as Stripe's two fields, or nothing: one word ("NMcaptain") is
 * more likely a nickname than a legal name, so Stripe asks instead.
 */
export function splitPersonName(full: string | null | undefined): { given_name: string; surname: string } | null {
  const words = (full ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return null;
  return { given_name: words.slice(0, -1).join(" "), surname: words[words.length - 1] };
}

export async function createConnectAccount(a: NewAccount): Promise<string> {
  const person = a.entityType === "individual"
    ? { ...(splitPersonName(a.personName) ?? {}), ...(a.email ? { email: a.email } : {}) }
    : {};
  const account = await stripe.v2.core.accounts.create({
    dashboard: "full",
    contact_email: a.email ?? undefined,
    display_name: a.name ?? undefined,
    identity: {
      country: "gb",
      entity_type: a.entityType,
      ...(Object.keys(person).length > 0 ? { individual: person } : {}),
    },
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

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);

function payoutSchedule(s: Stripe.Account.Settings.Payouts.Schedule | undefined): string | null {
  if (!s) return null;
  const after = typeof s.delay_days === "number" && s.delay_days > 0
    ? `, ${s.delay_days} day${s.delay_days === 1 ? "" : "s"} after each payment` : "";
  switch (s.interval) {
    case "daily": return `Daily${after}`;
    case "weekly": return `Weekly${s.weekly_anchor && DAYS.includes(s.weekly_anchor) ? ` on ${cap(s.weekly_anchor)}s` : ""}${after}`;
    case "monthly": return `Monthly${s.monthly_anchor ? ` on day ${s.monthly_anchor}` : ""}${after}`;
    case "manual": return "When the account holder asks, in Stripe";
    default: return null;
  }
}

/**
 * The bank Stripe pays an account's money into (a team's or a venue's): the
 * default for pounds, else the first bank account on it. Stripe only gives out
 * the last 4 digits of the number, and the sort code.
 */
export function bankDetails(account: Stripe.Account): BankAccountDetails {
  const banks = (account.external_accounts?.data ?? [])
    .filter((e): e is Stripe.BankAccount => e.object === "bank_account");
  const bank = banks.find((b) => b.default_for_currency && b.currency === "gbp") ?? banks[0] ?? null;
  const routing = bank?.routing_number?.replace(/\D/g, "") ?? "";
  return {
    bankName: bank?.bank_name ?? null,
    last4: bank?.last4 ?? null,
    sortCode: routing.length === 6 ? routing.replace(/(\d{2})(\d{2})(\d{2})/, "$1-$2-$3") : null,
    cardPayments: canTakeCards(account),
    payouts: account.payouts_enabled ?? false,
    payoutSchedule: payoutSchedule(account.settings?.payouts?.schedule),
    needsAttention: Boolean(account.requirements?.disabled_reason)
      || (account.requirements?.currently_due?.length ?? 0) > 0
      || (account.requirements?.past_due?.length ?? 0) > 0,
  };
}
