"use client";

import { useState } from "react";
import { stripeForAccount, stripePromise } from "@/lib/stripe-client";
import { resumeIntent } from "@/lib/confirm-payment";
import { finishEntry, payEntry, quoteEntry, type EntryAnswer, type EntryTotals } from "@/lib/event-entry";
import { cardLabel } from "@/lib/team-finance";
import { useAuth } from "@/contexts/AuthContext";
import { fmtKickoff } from "@/lib/match-dates";

// The buy-in sheet for entering a tournament. Lived inside the old /play page;
// it moved out when Play was split so both the Home feed and the tournament
// detail page can raise the same flow.
//
// The buy-in is charged to the TEAM CARD a leader saved in Team finance — for
// every event, with no team credit (user, 2 Dec). The sheet asks the route
// (/api/tournaments/join) for the price first (nothing charged), shows the
// total with the fee and the card, and only then charges it. The route
// re-applies any invitation discount authoritatively; the discount here just
// keeps the UI in sync. If the bank wants an approval, the leader gives it here
// (resumeIntent, on the host's Stripe account when it is a venue's or a team's
// event) and a last call records the entry; the Stripe webhook records it too,
// so a tab lost mid-approval still ends entered.

const gbp = (pence: number) => `£${(pence / 100).toFixed(2)}`;

type CardQuote = { totals: EntryTotals; card: { brand: string | null; last4: string | null } | null };

export type EnterTournamentTarget = {
  id: string;
  title: string;
  pitchName: string;
  matchDate: string;
  startTime: string;
  pricePerTeamPence: number;
  maxTeams: number;
  joinedCount: number;
  // Team-hosted tournaments name the organising team; venue-hosted ones fall
  // back to the pitch.
  organiserName: string;
  inviteDiscountPence: number;
  // Uniter's own event.
  uniterHosted?: boolean;
};

export default function EnterTournamentPanel({
  tournament: t,
  myTeamId,
  myTeamName,
  onClose,
  onJoined,
}: {
  tournament: EnterTournamentTarget;
  myTeamId: string | null;
  myTeamName: string | null;
  onClose: () => void;
  onJoined: () => void;
}) {
  const { user } = useAuth();
  const [saving, setSaving] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The price on the team card, and what it was charged.
  const [quote, setQuote] = useState<CardQuote | null>(null);
  const [needsCard, setNeedsCard] = useState(false);
  const [paidPence, setPaidPence] = useState<number | null>(null);
  const [processing, setProcessing] = useState(false);

  const buyIn = Math.max(0, t.pricePerTeamPence - t.inviteDiscountPence);

  const handleJoin = async () => {
    if (!user || !myTeamId) { setError("You need to be a captain or co-captain to enter a tournament."); return; }
    setSaving(true);
    setError(null);

    // Price it on the team card first; nothing is charged.
    setNeedsCard(false);
    const answer = await quoteEntry({ openMatchId: t.id, teamId: myTeamId, teamName: myTeamName });
    setSaving(false);
    if (answer.kind === "quote") {
      // A free entry has nothing to confirm — just enter.
      if (answer.totals.totalPence <= 0) { await payByTeamCard(); return; }
      setQuote({ totals: answer.totals, card: answer.card });
    } else {
      handleCardAnswer(answer);
    }
  };

  // Every answer the card path can end on but "quote".
  const handleCardAnswer = (answer: EntryAnswer) => {
    if (answer.kind === "entered" || answer.kind === "processing") {
      setPaidPence(answer.kind === "entered" ? answer.totalPence : quote?.totals.totalPence ?? null);
      setProcessing(answer.kind === "processing");
      setQuote(null);
      setConfirmed(true);
    } else if (answer.kind === "needs_card") {
      setQuote(null);
      setNeedsCard(true);
      setError(answer.error);
    } else if (answer.kind === "refused") {
      setError(answer.error);
      if (answer.refunded) setQuote(null);
    }
  };

  // Charge the team card. Usually that is the end; if the bank wants the
  // leader to approve it, they do it here, then the entry is recorded.
  const payByTeamCard = async () => {
    if (!myTeamId) return;
    const target = { openMatchId: t.id, teamId: myTeamId, teamName: myTeamName };
    setSaving(true);
    setError(null);
    try {
      const answer = await payEntry(target);
      if (answer.kind !== "needs_action") { handleCardAnswer(answer); return; }

      // A venue's or a team's event is charged on the host's own account, so
      // Stripe.js has to be pointed there to finish it.
      const stripe = await (answer.stripeAccountId ? stripeForAccount(answer.stripeAccountId) : stripePromise);
      if (!stripe) { setError("Couldn't load the payment form. Try again."); return; }
      const result = await resumeIntent(stripe, answer.clientSecret);
      const status = result.paymentIntent?.status;
      if (status === "succeeded" || status === "processing") {
        handleCardAnswer(await finishEntry(target, answer.paymentIntentId, answer.stripeAccountId));
      } else if (result.timedOut) {
        setError("Still waiting for your bank. If you approved it, your team will be entered shortly — don't pay again.");
      } else {
        setError(result.error?.message ?? "Your bank didn't approve the payment. Nothing was charged.");
      }
    } finally {
      setSaving(false);
    }
  };

  if (confirmed) {
    return (
      <div className="fixed inset-0 z-[60] flex items-end md:items-center justify-center bg-scrim" onClick={onJoined}>
        <div className="w-full max-w-lg bg-surface rounded-t-2xl md:rounded-2xl p-6 text-center" onClick={(e) => e.stopPropagation()}>
          <div className="w-16 h-16 rounded-full bg-accent/20 border border-accent/30 flex items-center justify-center mx-auto mb-4">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#0E7A3C" strokeWidth="2.5" strokeLinecap="round"><polyline points="20 6 9 17 4 12"/></svg>
          </div>
          <p className="text-lg font-bold mb-1">You&apos;re in!</p>
          <p className="text-sm text-text-secondary mb-5">
            {myTeamName} has entered <span className="font-semibold text-text-primary">{t.title}</span>.{" "}
            {processing
              ? <>The payment is going through; the entry is confirmed the moment it lands.</>
              : paidPence && paidPence > 0
              ? <>{gbp(paidPence)} was paid with the team card. Ask your squad for their shares in Team finance → Settle match fees.</>
              : <>There was nothing to pay.</>}
          </p>
          <div className="flex flex-col gap-2">
            <a href={`/play/tournament/${t.id}`} className="w-full py-3 rounded-btn bg-accent text-white font-bold text-sm">View schedule &amp; referees</a>
            <button onClick={onJoined} className="w-full py-2.5 rounded-xl bg-surface border border-border text-sm font-semibold">Done</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-end md:items-center justify-center bg-scrim" onClick={onClose}>
      <div className="w-full max-w-lg bg-surface rounded-t-2xl md:rounded-2xl p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <p className="font-bold">Enter Tournament</p>
          <button onClick={onClose} className="w-8 h-8 rounded-full bg-surface-2 flex items-center justify-center">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#5A6478" strokeWidth="2.5" strokeLinecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
          </button>
        </div>

        <div className="bg-surface border border-border rounded-btn p-4 mb-4">
          <p className="text-sm font-bold">{t.title}</p>
          <p className="text-xs text-text-secondary mt-0.5">{t.pitchName} · {fmtKickoff(t.matchDate, t.startTime)}</p>
          <div className="flex items-center justify-between mt-3 pt-3 border-t border-border">
            <span className="text-xs text-text-secondary">Buy-in (per team)</span>
            <span className="text-sm font-bold">
              {t.inviteDiscountPence > 0 && <span className="text-[11px] text-text-secondary line-through mr-1.5">£{(t.pricePerTeamPence / 100).toFixed(2)}</span>}
              £{(buyIn / 100).toFixed(2)}
            </span>
          </div>
          {t.inviteDiscountPence > 0 && (
            <div className="flex items-center justify-between mt-1.5">
              <span className="text-xs text-accent-ink">Invitation discount</span>
              <span className="text-xs font-semibold text-accent-ink">−£{(t.inviteDiscountPence / 100).toFixed(2)}</span>
            </div>
          )}
          <div className="flex items-center justify-between mt-1.5">
            <span className="text-xs text-text-secondary">Teams entered</span>
            <span className="text-sm font-semibold">{t.joinedCount}/{t.maxTeams}</span>
          </div>
        </div>

        {quote ? (
          // The price on the team card, confirmed before charging.
          <div className="space-y-3">
            <div className="bg-panel border border-border rounded-btn px-4 py-3 text-xs space-y-1.5">
              <div className="flex justify-between text-text-secondary">
                <span>Buy-in</span><span className="font-semibold text-text-primary">{gbp(quote.totals.buyInPence)}</span>
              </div>
              {quote.totals.feePence > 0 && (
                <div className="flex justify-between text-text-secondary">
                  <span>Service fee</span><span className="font-semibold text-text-primary">{gbp(quote.totals.feePence)}</span>
                </div>
              )}
              <div className="flex justify-between pt-1.5 border-t border-border">
                <span className="font-bold text-text-primary">Total</span>
                <span className="font-bold text-text-primary">{gbp(quote.totals.totalPence)}</span>
              </div>
            </div>
            <p className="text-xs text-text-secondary">
              Charged to the team card, {cardLabel(quote.card)}, and paid to {t.organiserName}. Afterwards, ask your squad
              for their shares in Team finance → Settle match fees.
            </p>
            {error && <p className="text-xs text-red-600">{error}</p>}
            <button onClick={payByTeamCard} disabled={saving}
              className="w-full py-3 rounded-btn bg-accent text-white font-bold text-sm disabled:opacity-50">
              {saving ? "Paying…" : `Pay ${gbp(quote.totals.totalPence)} & Enter`}
            </button>
          </div>
        ) : (
        <>
        <p className="text-xs text-text-secondary mb-4">
          The buy-in is charged to your team card and paid to {t.organiserName} — the next step shows the
          total with the service fee before anything is charged.
        </p>

        {needsCard && error ? (
          <div className="bg-yellow-500/10 border border-yellow-500/30 rounded-xl px-3 py-2.5 mb-3 flex items-center gap-3">
            <p className="text-[11px] text-yellow-700 flex-1">{error}</p>
            <a href="/my-team/finance" className="shrink-0 px-3 py-2 rounded-btn bg-accent text-white font-bold text-xs">Team finance</a>
          </div>
        ) : error && (
          <p className="text-xs text-red-600 mb-3">{error}</p>
        )}

        <button onClick={handleJoin} disabled={saving || !myTeamId}
          className="w-full py-3 rounded-btn bg-accent text-white font-bold text-sm disabled:opacity-50">
          {saving ? "Entering…" : buyIn > 0 ? "Continue" : "Enter"}
        </button>
        {!myTeamId && <p className="text-[11px] text-text-secondary text-center mt-2">Only a team’s captain or co-captain can enter a tournament.</p>}
        </>
        )}
      </div>

    </div>
  );
}
