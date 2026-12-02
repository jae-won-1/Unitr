"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import BottomSheet from "@/components/BottomSheet";
import { authedPost } from "@/lib/authed-fetch";
import { STRIPE_TEST_MODE } from "@/lib/stripe-mode";
import { bankLabel, type VenuePayoutStatus } from "@/lib/team-finance";

// Stripe's embedded onboarding needs a browser, so it never renders on the server.
const ConnectOnboardingSheet = dynamic(() => import("@/components/ConnectOnboardingSheet"), { ssr: false });

// Venue Settings → Payouts: the venue's payout account, one for every pitch it
// owns. Pitch bookings paid by card are charged straight onto this account and
// Stripe pays them out to the venue's bank — Uniter never holds the money
// (app/api/book/pitch). The same shape as a team's bank account on Team
// finance: link it in a sheet, then one row naming the bank, with its details
// on tap (/api/connect/account-status).

type Pitch = { id: string; name: string; price_per_hour: number };

function BankIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#0E7A3C" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0">
      <path d="M3 10 12 4l9 6" /><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8" /><path d="M3 20h18" />
    </svg>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 px-3.5 py-2.5">
      <dt className="text-text-secondary">{label}</dt><dd className="font-semibold text-right">{value}</dd>
    </div>
  );
}

export default function VenuePayoutPanel({ pitches }: { pitches: Pitch[] }) {
  const primaryId = pitches[0]?.id;
  const [status, setStatus] = useState<VenuePayoutStatus | null>(null);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [onboarding, setOnboarding] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [starting, setStarting] = useState(false);
  // Bumped after the onboarding sheet closes, so Stripe is asked again.
  const [check, setCheck] = useState(0);

  useEffect(() => {
    if (!primaryId) return;
    let live = true;
    setChecking(true);
    authedPost("/api/connect/account-status", { pitchId: primaryId })
      .then(async (res) => {
        const d = await res.json().catch(() => ({}));
        if (!live) return;
        if (res.ok) { setStatus(d as VenuePayoutStatus); setError(null); }
        else setError(d.error ?? "Couldn't check the payout account.");
      })
      .catch(() => { if (live) setError("Couldn't reach the payment service."); })
      .finally(() => { if (live) setChecking(false); });
    return () => { live = false; };
  }, [primaryId, check]);

  const fetchClientSecret = async () => {
    const res = await authedPost("/api/connect/create-venue-account", { pitchId: primaryId, embedded: true });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.clientSecret) throw new Error(d.error ?? "Couldn't start linking with Stripe.");
    return d.clientSecret as string;
  };

  // The fallback: Stripe's own page, taking the whole tab.
  const hosted = async () => {
    setOnboarding(false);
    setStarting(true);
    setError(null);
    const res = await authedPost("/api/connect/create-venue-account", { pitchId: primaryId }).catch(() => null);
    const d = res ? await res.json().catch(() => ({})) : {};
    if (res?.ok && d.onboardingUrl) { window.location.href = d.onboardingUrl; return; }
    setError(d.error ?? "Couldn't reach Stripe.");
    setStarting(false);
  };

  const covers = pitches.length > 1 ? ` It covers all ${pitches.length} of your pitches.` : "";
  const testNote = STRIPE_TEST_MODE ? " Preview mode — test payments only, no real money moves." : "";

  if (!status && checking) {
    return <div className="py-12 text-center text-sm text-text-secondary">Checking your payout account…</div>;
  }

  const ready = Boolean(status?.ready);
  const waiting = Boolean(status?.connected && status.submitted && !ready);
  const details = status?.details ?? null;

  return (
    <div className="space-y-4 pb-8">
      <div className="bg-surface border border-border shadow-card rounded-card p-4">
        {ready ? (
          <>
            <p className="font-bold text-sm">Payout account</p>
            <button type="button" onClick={() => setShowDetails(true)}
              className="w-full flex items-center gap-3 mt-2 bg-panel border border-border rounded-btn px-3.5 py-3 text-left">
              <BankIcon />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold truncate">{details ? bankLabel(details) : "Bank account linked"}</p>
                <p className="text-[11px] text-text-secondary flex items-center gap-1">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#0E7A3C" strokeWidth="3" strokeLinecap="round"><polyline points="20 6 9 17 4 12" /></svg>
                  Linked · taking card bookings
                </p>
              </div>
              <span className="text-xs font-bold text-accent-ink">View</span>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-text-secondary flex-shrink-0"><path d="m9 18 6-6-6-6" /></svg>
            </button>
            <p className="text-[11px] text-text-secondary mt-2 leading-snug">
              Card bookings on your pitches are paid straight into this account.{covers} Takings are in Reports.{testNote}
            </p>
          </>
        ) : (
          <>
            <p className="font-bold text-sm">
              {waiting ? "Stripe is checking your account" : status?.connected ? "Finish linking your bank account" : "Link your bank account"}
            </p>
            <p className="text-xs text-text-secondary mt-1 leading-snug">
              {waiting
                ? "Your details are in. Card bookings switch on once Stripe has checked them — usually within minutes, sometimes a day or two."
                : "Players and teams pay for bookings by card, straight into this account — Uniter never holds the money, and Stripe pays it out to your bank. Until it's linked your pitches can't be booked by card."}
              {covers}{testNote}
            </p>
            {waiting ? (
              <>
                <button type="button" onClick={() => setCheck((n) => n + 1)} disabled={checking}
                  className="w-full mt-3 py-2.5 rounded-btn bg-accent text-white font-bold text-sm disabled:opacity-50">
                  {checking ? "Checking…" : "Check again"}
                </button>
                <button type="button" onClick={() => { setError(null); setOnboarding(true); }}
                  className="w-full mt-2 py-2 text-xs font-semibold text-text-secondary">
                  Stripe asking for more? Open setup again
                </button>
              </>
            ) : (
              <button type="button" onClick={() => { setError(null); setOnboarding(true); }} disabled={starting || !primaryId}
                className="w-full mt-3 py-2.5 rounded-btn bg-accent text-white font-bold text-sm disabled:opacity-50">
                {starting ? "Starting…" : status?.connected ? "Finish setting up" : "Link bank account"}
              </button>
            )}
          </>
        )}
        {error && <p className="text-xs text-red-600 mt-2">{error}</p>}
      </div>

      {showDetails && (
        <BottomSheet title="Payout account" subtitle="Card bookings are paid out here by Stripe. Uniter never holds the money."
          onClose={() => setShowDetails(false)}>
          <div className="space-y-3">
            <div className="flex items-center gap-3 bg-panel border border-border rounded-btn px-3.5 py-3">
              <BankIcon />
              <p className="text-sm font-semibold">{bankLabel(details)}</p>
            </div>
            <dl className="text-xs divide-y divide-border border border-border rounded-btn">
              {details?.sortCode && <Row label="Sort code" value={details.sortCode} />}
              {details?.last4 && <Row label="Account number" value={`••••${details.last4}`} />}
              <Row label="Card bookings" value={details?.cardPayments ? "On" : "Off"} />
              <Row label="Payouts" value={details?.payouts ? details.payoutSchedule ?? "On" : "Paused by Stripe"} />
              <Row label="Covers" value={pitches.length === 1 ? pitches[0].name : `${pitches.length} pitches`} />
            </dl>
            {details?.needsAttention && (
              <p className="text-[11px] text-yellow-700 bg-yellow-500/10 border border-yellow-500/30 rounded-btn px-3 py-2 leading-snug">
                Stripe needs something more from you — check your Stripe dashboard.
              </p>
            )}
            <a href={status?.dashboardUrl ?? "https://dashboard.stripe.com/"} target="_blank" rel="noopener noreferrer"
              className="block w-full py-3 rounded-btn bg-accent text-white font-bold text-sm text-center">
              Open Stripe dashboard
            </a>
            <p className="text-[11px] text-text-secondary text-center leading-snug">
              Change the bank account, see payouts or refund a booking there, signed in with your own Stripe login.
            </p>
          </div>
        </BottomSheet>
      )}

      {onboarding && (
        <ConnectOnboardingSheet
          title="Link your bank account"
          fetchClientSecret={fetchClientSecret}
          onClose={() => { setOnboarding(false); setCheck((n) => n + 1); }}
          onFinished={() => { setOnboarding(false); setCheck((n) => n + 1); }}
          onUseHostedPage={() => { void hosted(); }}
        />
      )}

      {pitches.length > 1 && (
        <div className="bg-surface border border-border rounded-card p-4">
          <p className="text-xs font-semibold text-text-secondary uppercase tracking-wider mb-2">Covered pitches</p>
          <div className="space-y-1.5">
            {pitches.map((p) => (
              <div key={p.id} className="flex items-center justify-between text-sm">
                <span className="font-medium">{p.name}</span>
                <span className="text-xs text-text-secondary">£{p.price_per_hour}/hr</span>
              </div>
            ))}
          </div>
          <p className="text-[10px] text-text-secondary mt-3">Takings are still tracked per pitch — see Reports.</p>
        </div>
      )}
    </div>
  );
}
