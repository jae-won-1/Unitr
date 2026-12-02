import { NextRequest, NextResponse } from "next/server";
import { stripe } from "@/lib/stripe";
import { adminSupabase } from "@/lib/supabase-admin";
import { getCallerId, ownsPitch, forbidden, unauthorized } from "@/lib/api-auth";
import { bankDetails, canTakeCards, STRIPE_DASHBOARD_URL } from "@/lib/connect-account";
import { forgetVenueAccount, isStaleAccountError, loadVenueAccount, saveVenueAccount } from "@/lib/venue-account";
import type { VenuePayoutStatus } from "@/lib/team-finance";

export const dynamic = "force-dynamic";

// Where a VENUE's payout account stands, asked of Stripe and saved
// (lib/venue-account.ts) — the venue counterpart of /api/finance/account's
// refresh + details. One account covers every pitch the venue owns.
//
// `ready` is what matters for bookings: card bookings are direct charges on
// the venue's account, so it has to be able to take a card payment.
export async function POST(req: NextRequest) {
  try {
    const callerId = await getCallerId(req);
    if (!callerId) return unauthorized();

    const { pitchId } = await req.json().catch(() => ({}));
    if (!pitchId) return NextResponse.json({ error: "Missing pitchId" }, { status: 400 });
    if (!(await ownsPitch(callerId, pitchId))) return forbidden("That pitch belongs to another venue.");

    const { data: pitch } = await adminSupabase
      .from("pitches").select("venue_owner_id").eq("id", pitchId).maybeSingle();
    const ownerId = pitch?.venue_owner_id as string | null;
    if (!ownerId) return NextResponse.json({ error: "Pitch not found" }, { status: 404 });

    const none: VenuePayoutStatus = { connected: false, submitted: false, ready: false, payoutsEnabled: false, details: null };
    const existing = await loadVenueAccount(ownerId);
    if (!existing) return NextResponse.json(none);

    let account;
    try {
      account = await stripe.accounts.retrieve(existing.stripeAccountId);
    } catch (err) {
      // An account Stripe won't honour with this key (gone, or from the other
      // mode) can never be finished: forget it, so the venue links afresh.
      if (!isStaleAccountError(err)) throw err;
      await forgetVenueAccount(ownerId, existing.stripeAccountId, err);
      return NextResponse.json(none);
    }
    const flags = {
      detailsSubmitted: account.details_submitted ?? false,
      chargesReady: canTakeCards(account),
      payoutsEnabled: account.payouts_enabled ?? false,
    };
    await saveVenueAccount(ownerId, existing.stripeAccountId, flags);

    const body: VenuePayoutStatus = {
      connected: true,
      submitted: flags.detailsSubmitted,
      ready: flags.chargesReady,
      payoutsEnabled: flags.payoutsEnabled,
      details: bankDetails(account),
      dashboardUrl: STRIPE_DASHBOARD_URL,
    };
    return NextResponse.json(body);
  } catch (err) {
    console.error("Connect account-status error:", err);
    return NextResponse.json({ error: "Could not check the payout account. Try again in a moment." }, { status: 500 });
  }
}
