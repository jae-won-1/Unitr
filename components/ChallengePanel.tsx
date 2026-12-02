"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/lib/supabase";
import { loadLedTeam } from "@/lib/team-leadership";
import { stripeForAccount } from "@/lib/stripe-client";
import { resumeIntent } from "@/lib/confirm-payment";
import { cardLabel } from "@/lib/team-finance";
import {
  finishFriendly, payFriendly, quoteFriendly, type FriendlyAnswer, type FriendlyTarget, type FriendlyTotals,
} from "@/lib/friendly";

// The challenger's side of a match post: pick one of the poster's pitch
// options, see your half on the team card, pay, and the match is confirmed —
// each team pays its half of the pitch with its own TEAM CARD, straight to the
// venue (or, for a post whose pitch is already paid for, to the posting team).
// No team credit (user, 2 Dec). The rules are lib/friendly-server.ts.
//
// Lives here rather than in the Play page so the captain's home feed can open
// the same flow without a second implementation.

// These types moved to lib/game-feed.ts, which is where the queries that
// produce them now live, so the mobile app can share both. Re-exported here
// because a dozen call sites import them from this component.
export type { MatchPost, PitchOption } from "@/lib/game-feed";
import type { MatchPost, PitchOption } from "@/lib/game-feed";

// ── Challenge Panel ───────────────────────────────────────────
export default function ChallengePanel({
  post,
  onClose,
  onMatched,
}: {
  post: MatchPost;
  onClose: () => void;
  onMatched: (postId: string) => void;
}) {
  const { user } = useAuth();
  const [selectedPitch, setSelectedPitch] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [matchId, setMatchId] = useState<string | null>(null);
  const [alreadyTaken, setAlreadyTaken] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pitchAvail, setPitchAvail] = useState<Record<string, boolean>>({});
  const [checkingAvail, setCheckingAvail] = useState(true);
  const [slotTakenError, setSlotTakenError] = useState<string | null>(null);
  // The challenger's half on the team card, shown before anything is charged.
  const [quote, setQuote] = useState<{ target: FriendlyTarget; totals: FriendlyTotals; card: { brand: string | null; last4: string | null } } | null>(null);
  const [needsCard, setNeedsCard] = useState(false);
  const [paidPence, setPaidPence] = useState<number | null>(null);
  const [processing, setProcessing] = useState(false);

  // Check which pitch options are still available for this date/time
  useEffect(() => {
    async function checkAvailability() {
      // A secured post already owns its pitch booking for this exact slot — that
      // booking IS the reserved pitch both teams will play on, not a conflict.
      // Treat it as available so the challenger can join.
      if (post.pitchSecured) {
        setPitchAvail(Object.fromEntries(post.pitchOptions.map((p) => [p.id, true])));
        setCheckingAvail(false);
        return;
      }
      const result: Record<string, boolean> = {};
      await Promise.all(
        post.pitchOptions.map(async (pitch) => {
          const { data } = await supabase
            .from("pitch_bookings")
            .select("id")
            .eq("pitch_id", pitch.id)
            .eq("match_date", post.match_date)
            .eq("start_time", pitch.time ?? post.match_time)
            .neq("status", "cancelled")
            .maybeSingle();
          result[pitch.id] = !data;
        })
      );
      setPitchAvail(result);
      setCheckingAvail(false);
    }
    checkAvailability();
  }, [post]);

  const allPitchesTaken = !checkingAvail && post.pitchOptions.length > 0 &&
    post.pitchOptions.every((p) => pitchAvail[p.id] === false);

  // Every answer the accept route can end on but "quote".
  const handleAnswer = (answer: FriendlyAnswer) => {
    if (answer.kind === "matched" || answer.kind === "processing") {
      if (answer.kind === "matched") setMatchId(answer.matchId);
      setProcessing(answer.kind === "processing");
      setPaidPence(quote?.totals.totalPence ?? null);
      setQuote(null);
      setConfirmed(true);
      onMatched(post.id);
      return;
    }
    if (answer.kind === "needs_card") {
      setQuote(null);
      setNeedsCard(true);
      setSlotTakenError(answer.error);
      return;
    }
    if (answer.kind === "refused") {
      setQuote(null);
      if (answer.code === "TAKEN") { setAlreadyTaken(true); return; }
      if (answer.code === "SLOT_TAKEN" && selectedPitch) {
        setPitchAvail((prev) => ({ ...prev, [selectedPitch]: false }));
        setSelectedPitch(null);
      }
      setSlotTakenError(answer.error);
    }
  };

  // Step 1: this team's half on the team card. Nothing is charged.
  const handleConfirm = async () => {
    if (!selectedPitch || !user) return;
    setSaving(true);
    setSlotTakenError(null);
    setNeedsCard(false);

    // Captain or co-captain — either can accept a game for the team.
    const team = await loadLedTeam<{ id: string; name: string; captain_id: string }>(
      user.id, "id, name, captain_id",
    );
    if (!team) { setSaving(false); setSlotTakenError("Only a team's captain or co-captain can accept a match."); return; }

    const target: FriendlyTarget = { postId: post.id, pitchOptionId: selectedPitch, teamId: team.id };
    const answer = await quoteFriendly(target);
    setSaving(false);
    if (answer.kind === "quote") setQuote({ target, totals: answer.totals, card: answer.card });
    else handleAnswer(answer);
  };

  // Step 2: charge the team card. If the bank wants an approval it is given
  // here — on the account the money goes to — and a last call records the match.
  const pay = async () => {
    if (!quote) return;
    setSaving(true);
    setSlotTakenError(null);
    try {
      const answer = await payFriendly(quote.target);
      if (answer.kind !== "needs_action") { handleAnswer(answer); return; }
      const stripe = await stripeForAccount(answer.stripeAccountId);
      if (!stripe) { setSlotTakenError("Couldn't load the payment form. Try again."); return; }
      const result = await resumeIntent(stripe, answer.clientSecret);
      const status = result.paymentIntent?.status;
      if (status === "succeeded" || status === "processing") {
        handleAnswer(await finishFriendly(quote.target, answer.paymentIntentId, answer.stripeAccountId));
      } else if (result.timedOut) {
        setSlotTakenError("Still waiting for your bank. If you approved it, the match will be confirmed shortly — don't pay again.");
      } else {
        setSlotTakenError(result.error?.message ?? "Your bank didn't approve the payment. Nothing was charged.");
      }
    } finally {
      setSaving(false);
    }
  };

  const confirmedPitch = post.pitchOptions.find((p) => p.id === selectedPitch);

  if (allPitchesTaken) {
    return (
      <div className="fixed inset-0 z-50 flex items-end justify-center bg-scrim">
        <div className="w-full max-w-lg bg-surface rounded-t-2xl p-6 text-center">
          <div className="w-16 h-16 rounded-full bg-yellow-500/20 border border-yellow-500/30 flex items-center justify-center mx-auto mb-4">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#FBBF24" strokeWidth="2.5" strokeLinecap="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
          </div>
          <p className="text-lg font-bold mb-1">No Pitches Available</p>
          <p className="text-sm text-text-secondary mb-5">All pitch options for this match have been booked. The posting team needs to update their pitch selection before this match can be challenged.</p>
          <button onClick={onClose} className="w-full py-3 rounded-xl bg-surface-2 border border-border text-text-primary font-bold text-sm">Back to Matches</button>
        </div>
      </div>
    );
  }

  if (alreadyTaken) {
    return (
      <div className="fixed inset-0 z-50 flex items-end justify-center bg-scrim">
        <div className="w-full max-w-lg bg-surface rounded-t-2xl p-6 text-center">
          <div className="w-16 h-16 rounded-full bg-red-500/20 border border-red-500/30 flex items-center justify-center mx-auto mb-4">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#f87171" strokeWidth="2.5" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
          </div>
          <p className="text-lg font-bold mb-1">Already Taken</p>
          <p className="text-sm text-text-secondary mb-5">Another team challenged this post just before you. Check back for other open matches.</p>
          <button onClick={onClose} className="w-full py-3 rounded-xl bg-surface-2 border border-border text-text-primary font-bold text-sm">Back to Matches</button>
        </div>
      </div>
    );
  }

  if (confirmed) {
    return (
      <div className="fixed inset-0 z-50 flex items-end justify-center bg-scrim">
        <div className="w-full max-w-lg bg-surface rounded-t-2xl p-6 text-center">
          <div className="w-16 h-16 rounded-full bg-accent/20 border border-accent/30 flex items-center justify-center mx-auto mb-4">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#0E7A3C" strokeWidth="2.5" strokeLinecap="round"><polyline points="20 6 9 17 4 12"/></svg>
          </div>
          <p className="text-lg font-bold mb-1">Match Confirmed!</p>
          <p className="text-sm text-text-secondary mb-1">
            You&apos;re playing <span className="text-text-primary font-semibold">{post.team}</span>
          </p>
          <p className="text-xs text-text-secondary mb-1">{post.date}</p>
          <p className="text-xs text-text-secondary mb-4">
            Venue: <span className="text-text-primary font-medium">{confirmedPitch?.name}</span>
          </p>
          <div className="bg-surface border border-border rounded-btn p-3 mb-5 text-left">
            <p className="text-xs text-text-secondary">
              {processing
                ? <>Your payment is going through; the match is confirmed the moment it lands.</>
                : <>{paidPence ? `£${(paidPence / 100).toFixed(2)}` : "Your half"} was paid with the team card.
                    Ask your squad for their shares in Team finance → Settle match fees.</>}
            </p>
          </div>
          {matchId && (
            <a href={`/my-team/match/${matchId}`}
              className="w-full py-3 rounded-xl bg-surface-2 border border-border text-sm font-semibold text-center block mb-2">
              View Match Details
            </a>
          )}
          <button onClick={onClose} className="w-full py-3 rounded-btn bg-accent text-white font-bold text-sm">Done</button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-scrim" onClick={onClose}>
      <div className="w-full max-w-lg bg-surface rounded-t-2xl flex flex-col max-h-[85dvh]" onClick={(e) => e.stopPropagation()}>
        <div className="flex justify-center pt-3 pb-1 flex-shrink-0">
          <div className="w-10 h-1 rounded-full bg-border" />
        </div>

        <div className="px-5 pt-1 pb-4 overflow-y-auto flex-1">
          <div className="flex items-center justify-between mb-4">
            <div>
              <p className="font-bold">Challenge {post.team}</p>
              <p className="text-xs text-text-secondary">{post.date}</p>
            </div>
            <button onClick={onClose} className="w-8 h-8 rounded-full bg-surface-2 flex items-center justify-center">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#5A6478" strokeWidth="2.5" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
            </button>
          </div>

          <p className="text-sm font-semibold mb-2">Select a pitch</p>
          <p className="text-xs text-text-secondary mb-3">
            Choose from the posting team&apos;s preferred pitches for {post.date}.
          </p>

          {slotTakenError && (needsCard ? (
            <div className="bg-yellow-500/10 border border-yellow-500/30 rounded-xl px-3 py-2.5 mb-3 flex items-center gap-3">
              <p className="text-[11px] text-yellow-700 flex-1">{slotTakenError}</p>
              <a href="/my-team/finance" className="shrink-0 px-3 py-2 rounded-btn bg-accent text-white font-bold text-xs">Team finance</a>
            </div>
          ) : (
            <div className="bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2.5 mb-3">
              <p className="text-xs text-red-600">{slotTakenError}</p>
            </div>
          ))}

          {checkingAvail ? (
            <div className="flex items-center justify-center gap-2 py-6 mb-4 bg-surface border border-border rounded-btn">
              <div className="w-4 h-4 rounded-full border-2 border-accent border-t-transparent animate-spin" />
              <span className="text-xs text-text-secondary">Checking availability…</span>
            </div>
          ) : (
            <div className="space-y-2 mb-4">
              {post.pitchOptions.map((pitch, i) => {
                const isBooked = pitchAvail[pitch.id] === false;
                return (
                  <button key={pitch.id}
                    disabled={isBooked}
                    onClick={() => { if (!isBooked) { setSelectedPitch(pitch.id); setSlotTakenError(null); setQuote(null); } }}
                    className={`w-full flex items-center gap-3 p-3 rounded-xl border text-left transition-all ${
                      isBooked ? "bg-surface-2 border-border opacity-50 cursor-not-allowed" :
                      selectedPitch === pitch.id ? "bg-accent/10 border-accent/60" : "bg-surface-2 border-border"
                    }`}>
                    <div className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 text-xs font-bold ${
                      isBooked ? "bg-background text-text-secondary" :
                      selectedPitch === pitch.id ? "bg-accent text-white" : "bg-background text-text-secondary"
                    }`}>
                      {i + 1}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className={`text-sm font-semibold truncate ${isBooked ? "line-through text-text-secondary" : ""}`}>{pitch.name}</p>
                      <p className="text-xs text-text-secondary">KO {pitch.time ?? post.match_time} · {pitch.format} · £{pitch.price}/hr</p>
                    </div>
                    {isBooked
                      ? <span className="text-[10px] font-semibold text-red-600 bg-red-500/10 border border-red-500/20 px-2 py-0.5 rounded-full flex-shrink-0">Taken</span>
                      : i === 0
                      ? <span className="text-[10px] font-semibold text-accent-ink bg-accent/10 px-2 py-0.5 rounded-full flex-shrink-0">Preferred</span>
                      : <span className="text-[10px] text-text-secondary flex-shrink-0">Backup {i}</span>}
                  </button>
                );
              })}
            </div>
          )}

          {selectedPitch && (quote ? (
            <div className="bg-surface border border-border rounded-btn p-3 text-xs text-text-secondary space-y-1.5">
              <p className="font-semibold text-text-primary">Payment</p>
              <div className="flex justify-between"><span>Your half of the pitch</span><span className="font-semibold text-text-primary">£{(quote.totals.halfPence / 100).toFixed(2)}</span></div>
              {quote.totals.serviceFeePence > 0 && (
                <div className="flex justify-between"><span>Service fee</span><span className="font-semibold text-text-primary">£{(quote.totals.serviceFeePence / 100).toFixed(2)}</span></div>
              )}
              <div className="flex justify-between pt-1.5 border-t border-border"><span className="font-bold text-text-primary">Total</span><span className="font-bold text-text-primary">£{(quote.totals.totalPence / 100).toFixed(2)}</span></div>
              <p className="pt-1">
                Charged to the team card, {cardLabel(quote.card)}
                {quote.totals.secured
                  ? <>, and paid to {post.team} — they have already booked and paid for the pitch.</>
                  : <>, and paid to the venue. {post.team} pay the other half with their team card.</>}
              </p>
            </div>
          ) : (
            <div className="bg-surface border border-border rounded-btn p-3 text-xs text-text-secondary">
              <p className="font-semibold text-text-primary mb-1">Payment</p>
              <p>
                {post.pitchSecured
                  ? <>{post.team} have already booked and paid for this pitch. Your team pays them back its half with your team card.</>
                  : <>Each team pays its half of the pitch with its team card, straight to the venue.</>}
                {" "}The next step shows your total before anything is charged.
              </p>
            </div>
          ))}
        </div>

        <div className="px-5 pb-6 pt-3 flex-shrink-0 border-t border-border bg-surface">
          <button
            disabled={!selectedPitch || saving || checkingAvail}
            onClick={quote ? pay : handleConfirm}
            className="w-full py-3 rounded-btn bg-accent text-white font-bold text-sm disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2"
          >
            {saving ? (
              <><svg className="animate-spin" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>Confirming…</>
            ) : quote ? `Pay £${(quote.totals.totalPence / 100).toFixed(2)} & confirm` : "Continue"}
          </button>
        </div>
      </div>
    </div>
  );
}

