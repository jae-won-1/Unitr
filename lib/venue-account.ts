import { adminSupabase } from "@/lib/supabase-admin";

// A venue's payout account — its Stripe connected account, one per venue (the
// group of pitches sharing a venue_owner_id) per Stripe mode
// (supabase_venue_payout_accounts.sql). Server only.
//
// Pitch bookings paid by card are DIRECT charges on this account: the money is
// the venue's from the moment it is paid and Stripe pays it out, so Uniter
// never holds it (user, 2 Dec). Team-credit bookings still reach it by
// transfer (lib/venue-payout.ts) until credit is gone.
//
// Before the table existed the account lived on pitches.stripe_account_id,
// one column for both Stripe modes. Until the migration is run that column is
// read instead — but only in live mode, since a test key can't use a live
// account and preview mode must never overwrite one.

/** Mirrors lib/team-finance-server.ts: anything but a test key is live. */
export const STRIPE_LIVEMODE = !(process.env.STRIPE_SECRET_KEY ?? "").startsWith("sk_test_");

export type VenueAccount = {
  venueOwnerId: string;
  stripeAccountId: string;
  detailsSubmitted: boolean;
  /** Can take a direct card charge (lib/connect-account.ts canTakeCards). */
  chargesReady: boolean;
  payoutsEnabled: boolean;
};

/** Thrown when supabase_venue_payout_accounts.sql hasn't been run. */
class TableMissing extends Error {}

async function fromTable(ownerId: string): Promise<VenueAccount | null> {
  const { data, error } = await adminSupabase.from("venue_payout_accounts")
    .select("venue_owner_id, stripe_account_id, details_submitted, charges_ready, payouts_enabled")
    .eq("venue_owner_id", ownerId).eq("livemode", STRIPE_LIVEMODE).maybeSingle();
  if (error) throw new TableMissing(error.message);
  if (!data) return null;
  return {
    venueOwnerId: data.venue_owner_id as string,
    stripeAccountId: data.stripe_account_id as string,
    detailsSubmitted: Boolean(data.details_submitted),
    chargesReady: Boolean(data.charges_ready),
    payoutsEnabled: Boolean(data.payouts_enabled),
  };
}

async function fromPitches(ownerId: string): Promise<VenueAccount | null> {
  if (!STRIPE_LIVEMODE) return null;
  const { data } = await adminSupabase.from("pitches")
    .select("stripe_account_id, payouts_enabled").eq("venue_owner_id", ownerId)
    .not("stripe_account_id", "is", null).order("created_at", { ascending: true }).limit(1).maybeSingle();
  if (!data?.stripe_account_id) return null;
  return {
    venueOwnerId: ownerId,
    stripeAccountId: data.stripe_account_id as string,
    detailsSubmitted: Boolean(data.payouts_enabled),
    // Unknown until Stripe is asked (account-status refreshes it).
    chargesReady: Boolean(data.payouts_enabled),
    payoutsEnabled: Boolean(data.payouts_enabled),
  };
}

export async function loadVenueAccount(ownerId: string): Promise<VenueAccount | null> {
  try {
    return await fromTable(ownerId);
  } catch (e) {
    if (e instanceof TableMissing) return fromPitches(ownerId);
    throw e;
  }
}

/** The venue that owns a pitch, and its payout account in this mode. */
export async function venueAccountForPitch(pitchId: string): Promise<{ ownerId: string | null; account: VenueAccount | null }> {
  const { data: pitch } = await adminSupabase.from("pitches").select("venue_owner_id").eq("id", pitchId).maybeSingle();
  const ownerId = (pitch?.venue_owner_id as string | null) ?? null;
  return { ownerId, account: ownerId ? await loadVenueAccount(ownerId) : null };
}

/**
 * Is this Stripe error "that account can't be used with this key" — gone, or
 * made in the other mode? The table was backfilled from pitches.stripe_account_id
 * as live, but some of those were test accounts from before live mode (found
 * 2 Dec): Stripe refuses them for good, and the venue could never link again.
 */
export function isStaleAccountError(err: unknown): boolean {
  const e = err as { code?: string; message?: string; statusCode?: number };
  return e?.code === "resource_missing" || e?.code === "account_invalid"
    || /testmode key|livemode key|test account|live account|No such account|does not have access to account/i.test(e?.message ?? "");
}

/**
 * Drop a venue's account record that Stripe won't honour with this key, so
 * the venue is offered "Link bank account" afresh. A test account found in
 * live mode is kept as the venue's test-mode account, where it belongs.
 */
export async function forgetVenueAccount(ownerId: string, stripeAccountId: string, err: unknown): Promise<void> {
  const message = (err as { message?: string })?.message ?? "";
  if (STRIPE_LIVEMODE && /test account|testmode key/i.test(message)) {
    await adminSupabase.from("venue_payout_accounts").upsert(
      { venue_owner_id: ownerId, livemode: false, stripe_account_id: stripeAccountId },
      { onConflict: "venue_owner_id,livemode", ignoreDuplicates: true },
    );
  }
  await adminSupabase.from("venue_payout_accounts").delete()
    .eq("venue_owner_id", ownerId).eq("livemode", STRIPE_LIVEMODE).eq("stripe_account_id", stripeAccountId);
  if (STRIPE_LIVEMODE) {
    await adminSupabase.from("pitches").update({ stripe_account_id: null, payouts_enabled: false })
      .eq("venue_owner_id", ownerId).eq("stripe_account_id", stripeAccountId);
  }
  console.warn(`venue-account: dropped ${stripeAccountId.slice(0, 9)}… for this mode — ${message}`);
}

/**
 * Record a venue's account, or what Stripe now says about it. In live mode it
 * is stamped on the venue's pitches too, for the readers of the old column.
 */
export async function saveVenueAccount(
  ownerId: string,
  stripeAccountId: string,
  flags: { detailsSubmitted?: boolean; chargesReady?: boolean; payoutsEnabled?: boolean; linkedBy?: string } = {},
): Promise<{ saved: boolean; error?: string }> {
  const row: Record<string, unknown> = {
    venue_owner_id: ownerId,
    livemode: STRIPE_LIVEMODE,
    stripe_account_id: stripeAccountId,
    updated_at: new Date().toISOString(),
  };
  if (flags.detailsSubmitted !== undefined) row.details_submitted = flags.detailsSubmitted;
  if (flags.chargesReady !== undefined) row.charges_ready = flags.chargesReady;
  if (flags.payoutsEnabled !== undefined) row.payouts_enabled = flags.payoutsEnabled;
  if (flags.linkedBy) row.linked_by = flags.linkedBy;

  const { error } = await adminSupabase.from("venue_payout_accounts")
    .upsert(row, { onConflict: "venue_owner_id,livemode" });

  if (STRIPE_LIVEMODE) {
    const pitchFlags: Record<string, unknown> = { stripe_account_id: stripeAccountId };
    if (flags.payoutsEnabled !== undefined) pitchFlags.payouts_enabled = flags.chargesReady ?? flags.payoutsEnabled;
    await adminSupabase.from("pitches").update(pitchFlags).eq("venue_owner_id", ownerId);
  } else if (error) {
    // Test mode has nowhere else to keep it.
    return { saved: false, error: "Run supabase_venue_payout_accounts.sql before linking a venue in preview mode." };
  }
  if (error) console.warn("venue-account: table write failed, kept on pitches:", error.message);
  return { saved: true };
}
