import { NextRequest, NextResponse } from "next/server";
import { stripe } from "@/lib/stripe";
import { createConnectAccount } from "@/lib/connect-account";
import { adminSupabase } from "@/lib/supabase-admin";
import { getCaller, ownsPitch, forbidden, unauthorized } from "@/lib/api-auth";
import { forgetVenueAccount, isStaleAccountError, loadVenueAccount, saveVenueAccount } from "@/lib/venue-account";

export const dynamic = "force-dynamic";

// Create (or reuse) ONE Stripe connected account per VENUE and start its
// onboarding. A venue is the group of pitches sharing a venue_owner_id, so a
// multi-pitch venue gets a single payout account. Kept per Stripe mode
// (lib/venue-account.ts), so preview mode links a test account of its own.
//
// Pitch bookings paid by card are charged directly on this account, and
// Stripe pays them out to the venue's bank (user, 2 Dec) — Uniter never holds
// the money. Like a team's account it is its own merchant, with the full
// Stripe dashboard under the venue's own Stripe login (lib/connect-account.ts).
export async function POST(req: NextRequest) {
  try {
    // Only that venue's manager (or an admin) may start it: otherwise anyone
    // could point a venue's bookings at an account they control.
    const caller = await getCaller(req);
    if (!caller) return unauthorized();

    // embedded: true → onboarding inside Venue Settings (Stripe's embedded
    // component) instead of a link to Stripe's hosted page.
    const { pitchId, embedded } = await req.json().catch(() => ({}));
    if (!pitchId) return NextResponse.json({ error: "Missing pitchId" }, { status: 400 });
    if (!(await ownsPitch(caller.id, pitchId))) return forbidden("That pitch belongs to another venue.");

    const { data: pitch } = await adminSupabase
      .from("pitches").select("id, name, contact_email, venue_owner_id").eq("id", pitchId).maybeSingle();
    const ownerId = (pitch?.venue_owner_id as string | null) ?? null;
    if (!pitch || !ownerId) return NextResponse.json({ error: "Pitch not found" }, { status: 404 });

    // Reuse the venue's account — but only if Stripe can still find it and it
    // really is this venue's (legacy data pointed pitches at a shared demo).
    let accountId: string | null = null;
    const existing = await loadVenueAccount(ownerId);
    if (existing) {
      try {
        const acct = await stripe.accounts.retrieve(existing.stripeAccountId);
        const meta = acct.metadata ?? {};
        if (meta.venueOwnerId === ownerId || meta.pitchId === pitch.id) accountId = existing.stripeAccountId;
      } catch (err) {
        // Gone on Stripe's side, or from the other mode — forget it and make
        // a new one.
        if (isStaleAccountError(err)) await forgetVenueAccount(ownerId, existing.stripeAccountId, err);
      }
    }

    if (!accountId) {
      const { data: first } = await adminSupabase.from("pitches")
        .select("name").eq("venue_owner_id", ownerId).order("created_at", { ascending: true }).limit(1).maybeSingle();
      accountId = await createConnectAccount({
        email: (pitch.contact_email as string | null) ?? caller.email,
        name: (first?.name as string | undefined) ?? (pitch.name as string | null),
        entityType: "company",
        mcc: "7941",
        productDescription: "Football pitch hire, booked and paid for through the Uniter app",
        metadata: { venueOwnerId: ownerId, pitchId: pitch.id, type: "uniter_venue" },
      });
      const saved = await saveVenueAccount(ownerId, accountId, {
        detailsSubmitted: false, chargesReady: false, payoutsEnabled: false, linkedBy: caller.id,
      });
      if (!saved.saved) return NextResponse.json({ error: saved.error }, { status: 503 });
    }

    // In-app onboarding: a short-lived secret that unlocks onboarding for this
    // one account only, for components/ConnectOnboardingSheet.
    if (embedded === true) {
      const session = await stripe.accountSessions.create({
        account: accountId,
        components: { account_onboarding: { enabled: true } },
      });
      return NextResponse.json({ accountId, clientSecret: session.client_secret });
    }

    // Stripe's hosted page — the fallback if the in-app form won't load.
    const origin = req.headers.get("origin") ?? new URL(req.url).origin;
    const link = await stripe.accountLinks.create({
      account: accountId,
      refresh_url: `${origin}/venue/settings?connect=refresh`,
      return_url: `${origin}/venue/settings?connect=done`,
      type: "account_onboarding",
    });
    return NextResponse.json({ accountId, onboardingUrl: link.url });
  } catch (err) {
    console.error("Connect create-venue-account error:", err);
    return NextResponse.json({ error: "Couldn't reach Stripe. Try again in a moment." }, { status: 500 });
  }
}
