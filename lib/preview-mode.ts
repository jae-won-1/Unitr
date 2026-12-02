import { NextResponse } from "next/server";

// Preview mode (CLAUDE.md): a second copy of the server running Stripe's TEST
// keys against the SAME database as the live site, so payments can be tried
// without real money. Local development is the same set-up.
//
// Team credit is the one thing that can't be shared: it is real money Uniter
// holds, spent for real (a venue transfer, a refund to a card). So a server on
// test keys neither adds to it (the webhook, /api/settle-match and
// /api/credit/apply-replenishment ignore a test payment — `livemode` is false)
// nor spends it (here). Server only.

export const STRIPE_TEST_KEY = (process.env.STRIPE_SECRET_KEY ?? "").startsWith("sk_test_");

/** A refusal for any route that would spend team credit, on a test-key server. */
export function refuseCreditInTestMode(): NextResponse | null {
  if (!STRIPE_TEST_KEY) return null;
  return NextResponse.json(
    { code: "PREVIEW_NO_CREDIT", error: "Team credit can't be used in preview mode — it's real money. Pay by card instead." },
    { status: 409 },
  );
}
