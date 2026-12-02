import { NextRequest, NextResponse } from "next/server";
import type Stripe from "stripe";
import { stripe } from "@/lib/stripe";
import { canTakeCards, createConnectAccount, STRIPE_DASHBOARD_URL } from "@/lib/connect-account";
import { adminSupabase } from "@/lib/supabase-admin";
import { getCaller, isTeamLeader, forbidden, unauthorized } from "@/lib/api-auth";
import { financeOff, loadFinanceAccount, loadNames, STRIPE_LIVEMODE, UUID } from "@/lib/team-finance-server";
import type { AccountAction, BankAccountDetails, FinanceAccount } from "@/lib/team-finance";

export const dynamic = "force-dynamic";

// The team's linked bank account — a Stripe Connect account, the same kind a
// venue has (/api/connect/create-venue-account). Money the squad pays into
// payment requests is charged directly on it and Stripe pays it out to the
// bank; Stripe, not Uniter, covers its losses (lib/connect-account.ts).
//
//   session    start, or carry on with, onboarding inside Uniter (embedded)
//   link       the same on Stripe's hosted page — the fallback
//   refresh    ask Stripe whether the account can take payments yet
//   dashboard  a link to Stripe's own payouts page
//   details    the bank, sort code and payout schedule, read from Stripe —
//              any leader may see them; only the holder can change them
//
// The account belongs to the PERSON who linked it: Stripe holds their identity
// and bank details. So only they can continue onboarding or open the payouts
// page — another leader is told whose it is. Ideally it is a club account, or
// a personal one kept only for the team.

const ACTIONS: AccountAction[] = ["link", "session", "refresh", "dashboard", "details"];
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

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

// The bank Stripe pays the team's money into: the account's default for
// pounds, else the first bank account on it. Stripe only gives out the last 4
// digits of the number, and the sort code.
function bankDetails(account: Stripe.Account): BankAccountDetails {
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

export async function POST(req: NextRequest) {
  const off = financeOff();
  if (off) return off;

  try {
    const caller = await getCaller(req);
    if (!caller) return unauthorized();

    const { teamId, action, returnTo } = await req.json().catch(() => ({}));
    if (!UUID.test(teamId ?? "")) return bad("Missing teamId");
    if (!ACTIONS.includes(action)) return bad("Unknown action.");
    if (!(await isTeamLeader(caller.id, teamId))) {
      return forbidden("Only the captain or a co-captain can manage the team's bank account.");
    }

    const existing = await loadFinanceAccount(teamId);
    const ownerName = async (id: string) => (await loadNames([id])).get(id) ?? "another leader";

    const describe = async (
      row: { linked_by: string; transfers_active: boolean; details_submitted: boolean } | null,
    ): Promise<FinanceAccount> => ({
      linked: Boolean(row),
      submitted: Boolean(row?.details_submitted),
      ready: Boolean(row?.transfers_active),
      linkedByMe: row?.linked_by === caller.id,
      linkedByName: row ? await ownerName(row.linked_by) : null,
    });

    // Both ask Stripe where the account stands and save it; details also says
    // which bank the money goes to.
    if (action === "refresh" || action === "details") {
      if (!existing) {
        if (action === "details") return bad("The team hasn't linked a bank account yet.", 404);
        return NextResponse.json({ account: await describe(null) });
      }
      const account = await stripe.accounts.retrieve(existing.stripe_account_id);
      const flags = {
        details_submitted: account.details_submitted ?? false,
        // The column predates direct charges: it now records whether the
        // account can take a card payment of its own (lib/connect-account.ts).
        transfers_active: canTakeCards(account),
        payouts_enabled: account.payouts_enabled ?? false,
        updated_at: new Date().toISOString(),
      };
      await adminSupabase.from("team_finance_accounts").update(flags)
        .eq("team_id", teamId).eq("livemode", STRIPE_LIVEMODE);
      const described = await describe({ ...existing, ...flags });
      if (action === "refresh") return NextResponse.json({ account: described });
      return NextResponse.json({ account: described, details: bankDetails(account) });
    }

    if (existing && existing.linked_by !== caller.id) {
      return bad(`${await ownerName(existing.linked_by)} linked the team's bank account, so only they can manage it.`, 409);
    }

    if (action === "dashboard") {
      if (!existing?.details_submitted) return bad("Finish linking the bank account first.", 409);
      // An account with the full Stripe dashboard has its own Stripe login, so
      // there is no login link to mint: send them to Stripe to sign in.
      return NextResponse.json({ url: STRIPE_DASHBOARD_URL });
    }

    // ── link / session ─────────────────────────────────────────────────
    let accountId = existing?.stripe_account_id ?? null;
    if (!accountId) {
      const { data: team } = await adminSupabase.from("teams").select("name").eq("id", teamId).maybeSingle();
      // No business_type: Stripe's onboarding asks, so a club with its own
      // bank account can register as one and an individual as themselves.
      accountId = await createConnectAccount({
        email: caller.email,
        name: (team?.name as string | undefined)?.trim() || null,
        // Most teams are run by a person, not a registered club. A club that
        // is one can still be changed in the Stripe dashboard.
        entityType: "individual",
        mcc: "7997",
        productDescription: "Amateur football team collecting match fees and subs from its own players",
        metadata: { teamId, linkedBy: caller.id, type: "uniter_team" },
      });
      const { error } = await adminSupabase.from("team_finance_accounts").insert({
        team_id: teamId, livemode: STRIPE_LIVEMODE, stripe_account_id: accountId, linked_by: caller.id,
      });
      if (error) {
        console.error("finance/account: could not record account", accountId, error.message);
        return bad("Couldn't save the linked account. Check supabase_team_finance.sql has been run.", 500);
      }
    }

    // Onboarding inside Uniter's own page: Stripe's embedded component, which
    // asks the same questions as the hosted page without leaving the app. The
    // client secret is short-lived and only unlocks onboarding for this one
    // account, so it is safe to hand to the leader's browser.
    if (action === "session") {
      const session = await stripe.accountSessions.create({
        account: accountId,
        components: {
          // Bank account collection is on by default; the feature flag is
          // only for accounts whose requirements the platform collects.
          account_onboarding: { enabled: true },
        },
      });
      return NextResponse.json({ clientSecret: session.client_secret });
    }

    // The hosted page — kept as the fallback if the embedded form can't load.
    const origin = req.headers.get("origin") ?? new URL(req.url).origin;
    // From the phone: Stripe only returns to an https address, so it returns
    // to /api/finance/app-return, which hands back to the app's own link.
    // That route refuses anything but the app's scheme.
    const appReturn = typeof returnTo === "string" && /^(uniter|exp):\/\//.test(returnTo)
      ? `${origin}/api/finance/app-return?to=${encodeURIComponent(returnTo)}`
      : null;
    const link = await stripe.accountLinks.create({
      account: accountId,
      refresh_url: appReturn ? `${appReturn}&connect=refresh` : `${origin}/my-team/finance?connect=refresh`,
      return_url: appReturn ? `${appReturn}&connect=done` : `${origin}/my-team/finance?connect=done`,
      type: "account_onboarding",
    });
    return NextResponse.json({ url: link.url });
  } catch (err) {
    console.error("finance/account error:", err);
    // Stripe refuses every accounts.create until the platform has signed up
    // for Connect (per mode — test and live are switched on separately). That
    // is a setup step for Uniter's staff, not something the leader can retry.
    const message = err instanceof Error ? err.message : "";
    // Same for a platform that joined Connect after Stripe moved new
    // integrations to Accounts v2: v1 creation must be allowed in the
    // dashboard (Settings → Developers → API policies → Accounts v1 support).
    // And live mode refuses connected accounts until the platform profile
    // (Connect → platform profile questionnaire) is complete (found 29 Nov).
    if (/signed up for Connect|Accounts v1|platform profile/i.test(message)) {
      return bad("Uniter hasn't finished setting up bank linking with Stripe yet. Try again later.", 503);
    }
    return bad("Couldn't reach Stripe. Try again in a moment.", 500);
  }
}
