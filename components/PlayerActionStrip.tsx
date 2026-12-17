"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import DuesTopUpModal, { useMyDues } from "@/components/DuesTopUpModal";
import AvailabilityModal, { useAvailabilityPoll } from "@/components/AvailabilityModal";
import { useEventAvailability } from "@/components/AvailabilityList";
import { fmtFee, useJoiningFee } from "@/lib/joining-fee";
import { LINKED_FINANCE } from "@/lib/finance-mode";
import { useOwed } from "@/lib/use-owed";
import CountBadge from "@/components/CountBadge";

// The money tile once the app is on linked finance (docs/PAYMENT_PIVOT.md):
// there is no credit to top up, so it says what the player owes in payment
// requests and takes them to Team Finance, where each one has its own Pay
// button. Same footprint as the Top Up tile it stands in for.
function FinanceTile({ teamId }: { teamId: string | null }) {
  const { feeOwedPence, duesOwedPence, otherOwedPence, myOpenRequests, loading } = useOwed(teamId);
  const owed = feeOwedPence + duesOwedPence + otherOwedPence;
  // The joining fee and match fees are what stop a vote (lib/availability-gate.ts).
  const blocking = feeOwedPence + duesOwedPence > 0;
  const body = (
    <>
      {/* The red count: requests this player still owes on. */}
      {myOpenRequests > 0 && <span className="absolute top-3 right-3"><CountBadge count={myOpenRequests} /></span>}
      <div className={`w-9 h-9 rounded-full flex items-center justify-center mb-2 ${owed > 0 ? "bg-red-500/20" : "bg-accent/10 border border-accent/30"}`}>
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke={owed > 0 ? "#F87171" : "#0E7A3C"} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2" y="6" width="20" height="14" rx="2"/><path d="M2 11h20M6 16h4"/>
        </svg>
      </div>
      <p className="text-sm font-bold leading-tight">Team finance</p>
      <p className={`text-[11px] mt-1 leading-tight ${owed > 0 ? "text-red-600 font-semibold" : "text-text-secondary"}`}>
        {loading ? "Checking…" : owed > 0 ? `You owe ${fmtFee(owed)}` : "Nothing to pay"}
      </p>
      {blocking && (
        <p className="text-[11px] mt-1 leading-tight text-text-secondary">Pay to vote available</p>
      )}
    </>
  );
  const shape = `relative rounded-2xl p-4 text-left border ${owed > 0 ? "bg-red-500/10 border-red-500/30" : "bg-surface-2 border-border"}`;
  // Greyed, not hidden, for a player with no team — the house convention.
  return teamId
    ? <a href="/my-team/finance" className={`block ${shape}`}>{body}</a>
    : <div className={`${shape} opacity-60`} aria-disabled="true">{body}</div>;
}

// The two things a captain actually asks of a squad player: answer the
// availability poll, and put money in. Both resolve in a popup — a player who
// taps here never leaves home and never loses their place in the feed.

export default function PlayerActionStrip({ teamId, userId }: { teamId: string | null; userId: string }) {
  const { request, myAnswer, loading, reload } = useAvailabilityPoll(teamId, userId);
  // Games the captain committed to without a poll — a match off the feed, a
  // tournament entry — still need an answer from this player, so the tile opens
  // even when there's no poll running.
  const { events, awaiting, loading: eventsLoading, reload: reloadEvents } = useEventAvailability(teamId, userId);
  const { owedPence, reload: reloadDues } = useMyDues(teamId, userId);
  const { owedPence: feeOwedPence, reload: reloadFee } = useJoiningFee(teamId, userId);
  const [balancePence, setBalancePence] = useState<number | null>(null);
  const [showAvailability, setShowAvailability] = useState(false);
  const [showTopUp, setShowTopUp] = useState(false);

  useEffect(() => {
    // Linked finance has no team credit to show — see FinanceTile below.
    if (!teamId || LINKED_FINANCE) return;
    supabase.from("team_credits").select("balance_pence").eq("team_id", teamId).maybeSingle()
      .then(({ data }) => setBalancePence(data?.balance_pence ?? 0));
  }, [teamId]);

  const hasSomething = !!request || events.length > 0;
  // The red count: the poll if unanswered, plus each game awaiting a reply.
  const answersDue = (request && myAnswer === null ? 1 : 0) + awaiting;
  const needsAnswer = answersDue > 0;

  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        {/* ── Availability ── */}
        <button
          type="button"
          onClick={() => hasSomething && setShowAvailability(true)}
          disabled={!hasSomething}
          className={`relative rounded-2xl p-4 text-left border transition-colors ${
            needsAnswer
              ? "bg-orange-500/10 border-orange-500/30"
              : "bg-surface-2 border-border"
          } ${!hasSomething ? "opacity-60 cursor-default" : ""}`}
        >
          {needsAnswer && <span className="absolute top-3 right-3"><CountBadge count={answersDue} /></span>}
          <div className={`w-9 h-9 rounded-full flex items-center justify-center mb-2 ${needsAnswer ? "bg-orange-500/20" : "bg-accent/10 border border-accent/30"}`}>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke={needsAnswer ? "#FB923C" : "#0E7A3C"} strokeWidth="2" strokeLinecap="round">
              <rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>
            </svg>
          </div>
          <p className="text-sm font-bold leading-tight">Submit Availability</p>
          {/* An unanswered fixture outranks the poll: it's a game that is
              definitely happening, and the captain is picking a squad from it. */}
          <p className="text-[11px] text-text-secondary mt-1 leading-tight">
            {loading || eventsLoading ? "Checking…"
              : awaiting > 0 ? `${awaiting} game${awaiting === 1 ? "" : "s"} need${awaiting === 1 ? "s" : ""} your reply`
              : !request ? (events.length > 0 ? "Replied to every game · tap to change" : "No open request")
              : myAnswer === null ? "Captain is waiting on you"
              : myAnswer.length === 0 ? "You said none work · tap to change"
              : `${myAnswer.length} date${myAnswer.length === 1 ? "" : "s"} sent · tap to change`}
          </p>
        </button>

        {/* ── Team finance (linked) / Top up (credit) ── */}
        {LINKED_FINANCE ? <FinanceTile teamId={teamId} /> : (
        <button
          type="button"
          onClick={() => teamId && setShowTopUp(true)}
          disabled={!teamId}
          className={`relative rounded-2xl p-4 text-left border disabled:opacity-60 ${
            owedPence + feeOwedPence > 0 ? "bg-red-500/10 border-red-500/30" : "bg-surface-2 border-border"
          }`}
        >
          {owedPence + feeOwedPence > 0 && <span className="absolute top-3 right-3 w-2 h-2 rounded-full bg-danger" />}
          <div className={`w-9 h-9 rounded-full flex items-center justify-center mb-2 ${owedPence + feeOwedPence > 0 ? "bg-red-500/20" : "bg-accent/10 border border-accent/30"}`}>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke={owedPence + feeOwedPence > 0 ? "#F87171" : "#0E7A3C"} strokeWidth="2" strokeLinecap="round">
              <circle cx="12" cy="12" r="10"/><path d="M12 8v8M8 12h8"/>
            </svg>
          </div>
          <p className="text-sm font-bold leading-tight">Top Up Team Credit</p>
          {/* Either debt stops the player voting available (lib/availability-gate.ts),
              so when both exist the line names both — saying only "joining fee
              due" sent someone to pay it and left them still unable to vote,
              with nothing on screen explaining why. */}
          {owedPence + feeOwedPence > 0 && (
            <p className="text-[11px] mt-1 leading-tight text-red-600 font-semibold">
              {feeOwedPence > 0 && owedPence > 0
                ? `${fmtFee(feeOwedPence)} fee + ${fmtFee(owedPence)} match fees due`
                : feeOwedPence > 0
                  ? `${fmtFee(feeOwedPence)} joining fee due`
                  : `You owe ${fmtFee(owedPence)}`}
            </p>
          )}
          {/* The balance stays on the button even when something is owed — what
              the squad has in the pot is what a player comes here to check, and
              hiding it behind a debt made it invisible to exactly the people who
              need to know the pot is short. */}
          <p className="text-[11px] mt-1 leading-tight text-text-secondary">
            {balancePence === null ? "Loading…" : `Team balance £${(balancePence / 100).toFixed(2)}`}
          </p>
        </button>
        )}
      </div>

      {showAvailability && hasSomething && (
        <AvailabilityModal
          request={request}
          myAnswer={myAnswer}
          userId={userId}
          teamId={teamId}
          events={events}
          onEventChanged={reloadEvents}
          onClose={() => { setShowAvailability(false); reload(); reloadEvents(); }}
          onSubmitted={() => reload()}
        />
      )}

      {showTopUp && teamId && (
        <DuesTopUpModal
          teamId={teamId}
          userId={userId}
          onBalanceChange={setBalancePence}
          onClose={() => { setShowTopUp(false); reloadDues(); reloadFee(); }}
        />
      )}
    </>
  );
}
