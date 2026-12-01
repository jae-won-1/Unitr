"use client";

import { useEffect, useState } from "react";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import BottomSheet from "@/components/BottomSheet";
import TestModeNote from "@/components/TestModeNote";
import { stripePromise, cardElementOptions } from "@/lib/stripe-client";
import { confirmCardSetup } from "@/lib/confirm-payment";
import { cardLabel, failed, teamCardAction, type TeamCard } from "@/lib/team-finance";

// The team card on Team finance — what pays for the team's event entries.
//
// A leader saves it once; any leader can then pay with it, change it or
// unlink it, because it sits on the team's own Stripe customer
// (/api/finance/team-card). The advice under it is the point of the design:
// use the DEBIT card of the bank account linked above, so what the squad pays
// into requests (paid out to that account) is the money the card spends.
//
// With a card saved the panel is one row naming it; tapping it opens the
// card's details with Change card and Unlink card.

function CardIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#0E7A3C" strokeWidth="2" strokeLinecap="round" className="flex-shrink-0">
      <rect x="2" y="5" width="20" height="14" rx="2" /><path d="M2 10h20" />
    </svg>
  );
}

const expiry = (c: TeamCard) =>
  c.expMonth && c.expYear ? `${String(c.expMonth).padStart(2, "0")}/${String(c.expYear).slice(-2)}` : null;

const fundingLabel = (f: string | null) =>
  f === "debit" ? "Debit card" : f === "credit" ? "Credit card" : f === "prepaid" ? "Prepaid card" : "Card";

function SetupForm({ teamId, clientSecret, onSaved }: {
  teamId: string; clientSecret: string; onSaved: (card: TeamCard | null) => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (!stripe || !elements) return;
    setSaving(true);
    setError(null);
    // Never stripe.confirmSetup() directly — saving a card runs the same 3D
    // Secure challenge a payment does (lib/confirm-payment.ts).
    const { error: setupError, setupIntent } = await confirmCardSetup({ stripe, elements, clientSecret });
    if (setupError || !setupIntent?.id) {
      setError(setupError?.message ?? "Couldn't save that card.");
      setSaving(false);
      return;
    }
    const res = await teamCardAction(teamId, "save", setupIntent.id);
    if (failed(res)) { setError(res.error); setSaving(false); return; }
    onSaved(res.card ?? null);
  };

  return (
    <div className="space-y-3">
      <div className="bg-surface border border-border rounded-btn p-4">
        <PaymentElement options={cardElementOptions} />
      </div>
      <TestModeNote />
      {error && <p className="text-xs text-red-600 text-center">{error}</p>}
      <button type="button" onClick={save} disabled={!stripe || saving}
        className="w-full py-3.5 rounded-btn bg-accent text-white font-bold text-sm disabled:opacity-50">
        {saving ? "Saving…" : "Save team card"}
      </button>
    </div>
  );
}

export default function TeamCardPanel({ teamId, card: loaded, unavailable, onChanged }: {
  teamId: string;
  card: TeamCard | null;
  /** Set while supabase_team_card.sql hasn't been run. */
  unavailable?: string;
  onChanged: () => void | Promise<void>;
}) {
  // What the last save or unlink returned, shown at once rather than waiting
  // on the dashboard to reload; the next load replaces it.
  const [card, setCard] = useState<TeamCard | null>(loaded);
  useEffect(() => { setCard(loaded); }, [loaded]);

  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    setBusy(true);
    setError(null);
    const res = await teamCardAction(teamId, "setup");
    setBusy(false);
    if (failed(res) || !res.clientSecret) { setError(failed(res) ? res.error : "Couldn't start adding the card."); return; }
    setShowDetails(false);
    setClientSecret(res.clientSecret);
  };

  const remove = async () => {
    setBusy(true);
    setError(null);
    const res = await teamCardAction(teamId, "remove");
    setBusy(false);
    setConfirmRemove(false);
    if (failed(res)) { setError(res.error); return; }
    setCard(null);
    setShowDetails(false);
    await onChanged();
  };

  if (unavailable) {
    return (
      <div className="bg-surface border border-border shadow-card rounded-card p-4 opacity-60">
        <p className="font-bold text-sm">Team card</p>
        <p className="text-xs text-text-secondary mt-1">{unavailable}</p>
      </div>
    );
  }

  return (
    <div className="bg-surface border border-border shadow-card rounded-card p-4">
      <p className="font-bold text-sm">Team card</p>

      {card ? (
        <button type="button" onClick={() => { setError(null); setConfirmRemove(false); setShowDetails(true); }}
          className="w-full flex items-center gap-3 mt-2 bg-panel border border-border rounded-btn px-3.5 py-3 text-left">
          <CardIcon />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold">{cardLabel(card)}</p>
            <p className="text-[11px] text-text-secondary">
              {expiry(card) ? `Expires ${expiry(card)} · ` : ""}Pays for event entries
            </p>
          </div>
          <span className="text-xs font-bold text-accent-ink">Manage</span>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-text-secondary flex-shrink-0"><path d="m9 18 6-6-6-6" /></svg>
        </button>
      ) : (
        <>
          <p className="text-xs text-text-secondary mt-1 leading-snug">
            The card your team pays for event entries with. Use the debit card of the bank account linked above:
            what your squad pays in goes to that account, so it&apos;s the money this card spends. Any captain or
            co-captain can use it.
          </p>
          <button type="button" onClick={start} disabled={busy}
            className="w-full mt-3 py-2.5 rounded-btn bg-accent text-white font-bold text-sm disabled:opacity-50">
            {busy ? "Starting…" : "Add team card"}
          </button>
        </>
      )}
      {error && !showDetails && <p className="text-xs text-red-600 mt-2">{error}</p>}

      {showDetails && card && (
        <BottomSheet title="Team card" subtitle="Pays for the team's event entries. Refunds come back to it."
          onClose={() => { if (!busy) setShowDetails(false); }}>
          <div className="space-y-3">
            <div className="flex items-center gap-3 bg-panel border border-border rounded-btn px-3.5 py-3">
              <CardIcon />
              <p className="text-sm font-semibold">{cardLabel(card)}</p>
            </div>
            <dl className="text-xs divide-y divide-border border border-border rounded-btn">
              <div className="flex justify-between px-3.5 py-2.5"><dt className="text-text-secondary">Type</dt><dd className="font-semibold">{fundingLabel(card.funding)}</dd></div>
              {expiry(card) && (
                <div className="flex justify-between px-3.5 py-2.5"><dt className="text-text-secondary">Expires</dt><dd className="font-semibold">{expiry(card)}</dd></div>
              )}
              <div className="flex justify-between px-3.5 py-2.5"><dt className="text-text-secondary">Added by</dt><dd className="font-semibold">{card.savedByMe ? "You" : card.savedByName ?? "A leader"}</dd></div>
            </dl>
            {card.funding === "credit" && (
              <p className="text-[11px] text-yellow-700 bg-yellow-500/10 border border-yellow-500/30 rounded-btn px-3 py-2 leading-snug">
                This is a credit card. What your squad pays goes to the team&apos;s bank account, not to this card —
                use that account&apos;s debit card so the two stay together.
              </p>
            )}
            {error && <p className="text-xs text-red-600 text-center">{error}</p>}
            {confirmRemove ? (
              <div className="space-y-2">
                <p className="text-xs text-text-secondary text-center">
                  Unlink {cardLabel(card)}? Entries can&apos;t be paid for until a leader adds a card again.
                </p>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setConfirmRemove(false)} disabled={busy}
                    className="flex-1 py-3 rounded-btn border border-border text-sm font-bold">Keep it</button>
                  <button type="button" onClick={remove} disabled={busy}
                    className="flex-1 py-3 rounded-btn bg-danger text-white text-sm font-bold disabled:opacity-60">
                    {busy ? "Unlinking…" : "Unlink card"}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <button type="button" onClick={start} disabled={busy}
                  className="w-full py-3 rounded-btn bg-accent text-white font-bold text-sm disabled:opacity-50">
                  {busy ? "Starting…" : "Change card"}
                </button>
                <button type="button" onClick={() => setConfirmRemove(true)} disabled={busy}
                  className="w-full py-3 rounded-btn border border-border text-danger font-bold text-sm disabled:opacity-50">
                  Unlink card
                </button>
              </div>
            )}
          </div>
        </BottomSheet>
      )}

      {clientSecret && (
        <BottomSheet title={card ? "Change the team card" : "Add a team card"}
          subtitle="Nothing is charged now. Your bank may ask you to approve it." onClose={() => setClientSecret(null)}>
          <Elements stripe={stripePromise} options={{ clientSecret, appearance: { theme: "stripe", variables: { colorPrimary: "#008000", borderRadius: "12px" } } }}>
            <SetupForm teamId={teamId} clientSecret={clientSecret}
              onSaved={async (saved) => { setClientSecret(null); if (saved) setCard(saved); await onChanged(); }} />
          </Elements>
        </BottomSheet>
      )}
    </div>
  );
}
