// Accepting a match post with the team card — the client side of the three
// calls /api/challenges/accept takes (see the route and lib/friendly-server.ts).
// Shared by the web's ChallengePanel and the phone's challenge sheet: no React,
// no DOM, no Stripe SDK. Each app finishes a bank approval with its own Stripe
// library, pointed at `stripeAccountId`, and then calls finishFriendly.

import { authedPost } from "@/lib/authed-fetch";

export type FriendlyTarget = { postId: string; pitchOptionId: string; teamId: string };

export type FriendlyTotals = {
  /** The whole pitch fee. */
  feePence: number;
  /** This team's half of it. */
  halfPence: number;
  /** Uniter's fee on that half. */
  serviceFeePence: number;
  /** What the team card is charged. */
  totalPence: number;
  /** The posting team already paid the venue; this half pays them back. */
  secured: boolean;
};

export type FriendlyAnswer =
  | { kind: "matched"; matchId: string }
  /** Paid; the match is recorded the moment the payment lands (webhook). */
  | { kind: "processing" }
  | { kind: "quote"; totals: FriendlyTotals; card: { brand: string | null; last4: string | null } }
  | { kind: "needs_card"; error: string }
  /** The bank wants the leader to approve the charge, on `stripeAccountId`. */
  | { kind: "needs_action"; clientSecret: string; paymentIntentId: string; stripeAccountId: string }
  /** Refused — `code` from the route (TAKEN, SLOT_TAKEN, …); `refunded` when
   *  the card was charged and has been given its money back. */
  | { kind: "refused"; code: string | null; error: string; refunded?: boolean };

type Body = Record<string, unknown>;

async function call(target: FriendlyTarget, extra: Body): Promise<FriendlyAnswer> {
  let res: Response;
  try {
    res = await authedPost("/api/challenges/accept", { ...target, ...extra });
  } catch {
    return { kind: "refused", code: null, error: "Couldn't reach Uniter. Nothing was charged — try again." };
  }
  const d = (await res.json().catch(() => ({}))) as Body;
  if (d.code === "NO_TEAM_CARD") return { kind: "needs_card", error: String(d.error) };
  if (!res.ok) {
    return {
      kind: "refused",
      code: typeof d.code === "string" ? d.code : null,
      error: String(d.error ?? "Couldn't accept this match. Nothing was charged."),
      refunded: d.refunded === true,
    };
  }
  if (d.quote) {
    return {
      kind: "quote",
      totals: {
        feePence: Number(d.feePence ?? 0), halfPence: Number(d.halfPence ?? 0),
        serviceFeePence: Number(d.serviceFeePence ?? 0), totalPence: Number(d.totalPence ?? 0),
        secured: d.secured === true,
      },
      card: (d.card as { brand: string | null; last4: string | null }) ?? { brand: null, last4: null },
    };
  }
  if (d.requiresAction && typeof d.clientSecret === "string" && typeof d.paymentIntentId === "string"
      && typeof d.stripeAccountId === "string") {
    return { kind: "needs_action", clientSecret: d.clientSecret, paymentIntentId: d.paymentIntentId, stripeAccountId: d.stripeAccountId };
  }
  if (d.processing) return { kind: "processing" };
  if (typeof d.matchId === "string") return { kind: "matched", matchId: d.matchId };
  return { kind: "refused", code: null, error: "Couldn't accept this match. Please try again." };
}

/** Step 1 — this team's half and the card it goes on. Charges nothing. */
export function quoteFriendly(target: FriendlyTarget): Promise<FriendlyAnswer> {
  return call(target, { quote: true });
}

/** Step 2 — charge the team card; usually ends "matched". */
export function payFriendly(target: FriendlyTarget): Promise<FriendlyAnswer> {
  return call(target, {});
}

/** Step 3 — after the bank's approval, record the match. Safe to repeat. */
export function finishFriendly(target: FriendlyTarget, paymentIntentId: string, stripeAccountId: string): Promise<FriendlyAnswer> {
  return call(target, { paymentIntentId, stripeAccountId });
}
