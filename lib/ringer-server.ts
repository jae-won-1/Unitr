import type Stripe from "stripe";
import { stripe } from "@/lib/stripe";
import { adminSupabase } from "@/lib/supabase-admin";
import { isKickoffPast } from "@/lib/match-dates";
import { playerCategoryRefusal } from "@/lib/gender-entry";
import { loadFinanceAccount } from "@/lib/team-finance-server";
import { canTakeCards } from "@/lib/connect-account";

// Ringers for a team's entry in an event (supabase_event_ringers.sql).
//
// A captain whose team is entered in an event posts a ringer request — spots,
// positions, a price they choose — publicly in Find Games, invite-only, or
// both with named invitations. A ringer pays that price by card as a DIRECT
// charge on the team's own linked Stripe account (like a payment request): the
// team is the seller, Uniter holds nothing and takes no application fee. The
// payer covers the processing fee on top (lib/payment-fee.ts).
//
// Joining is recorded by finalizeEventRinger, run by /api/ringer/join when the
// app comes back and by the Stripe webhook for the app that doesn't — it is
// idempotent on the intent id (ringer_signups' unique index), and refunds the
// card if the spot can no longer be had.
//
// Friendly ringers (match_id) are unchanged: a flat fee to Uniter, in
// app/api/ringer/*.

export const RINGER_MAX_PRICE_PENCE = 5000;
export const RINGER_MAX_SPOTS = 10;

export type EventRingerRequest = {
  id: string;
  open_match_id: string;
  team_id: string;
  spots: number;
  price_pence: number;
  status: string;
  invite_only: boolean;
  positions: string[] | null;
};

export type RingerEvent = {
  id: string;
  title: string;
  match_date: string;
  start_time: string;
  status: string;
};

export async function loadEventRingerRequest(requestId: string): Promise<EventRingerRequest | null> {
  const { data } = await adminSupabase.from("ringer_requests")
    .select("id, open_match_id, team_id, spots, price_pence, status, invite_only, positions")
    .eq("id", requestId).maybeSingle();
  if (!data || !data.open_match_id) return null;
  return data as EventRingerRequest;
}

export async function loadRingerEvent(openMatchId: string): Promise<RingerEvent | null> {
  const { data } = await adminSupabase.from("open_matches")
    .select("id, title, match_date, start_time, status").eq("id", openMatchId).maybeSingle();
  return (data as RingerEvent | null) ?? null;
}

/** Why this player can't take a spot on this request now, or null. */
export async function eventRingerRefusal(
  request: EventRingerRequest, playerId: string, opts: { ignoreSignupId?: string } = {},
): Promise<string | null> {
  if (request.status !== "open") return "This ringer spot is no longer available.";
  const event = await loadRingerEvent(request.open_match_id);
  if (!event || event.status === "cancelled") return "That event has been cancelled.";
  if (isKickoffPast(event.match_date, event.start_time)) return "That event has already kicked off.";

  const [{ data: entry }, { data: entries }, { data: membership }, { data: team }, { data: signups }] = await Promise.all([
    adminSupabase.from("open_match_teams").select("team_id")
      .eq("open_match_id", request.open_match_id).eq("team_id", request.team_id).maybeSingle(),
    adminSupabase.from("open_match_teams").select("team_id").eq("open_match_id", request.open_match_id),
    adminSupabase.from("team_members").select("team_id").eq("player_id", playerId).eq("status", "approved"),
    adminSupabase.from("teams").select("captain_id").eq("id", request.team_id).maybeSingle(),
    adminSupabase.from("ringer_signups").select("id, player_id").eq("request_id", request.id),
  ]);
  if (!entry) return "That team is no longer entered in the event.";

  // Someone already playing in this event — for this team or another — can't
  // also be a guest in it.
  const enteredTeams = new Set((entries ?? []).map((e) => e.team_id as string));
  const myTeams = new Set((membership ?? []).map((m) => m.team_id as string));
  const { data: captains } = await adminSupabase.from("teams").select("id").eq("captain_id", playerId);
  for (const c of captains ?? []) myTeams.add(c.id as string);
  if (team?.captain_id === playerId || myTeams.has(request.team_id)) return "You're already in this team's squad.";
  for (const t of myTeams) if (enteredTeams.has(t)) return "Your own team is entered in this event.";

  const taken = (signups ?? []).filter((s) => s.id !== opts.ignoreSignupId);
  if (taken.some((s) => s.player_id === playerId)) return "You've already joined as a ringer.";
  if (taken.length >= request.spots) return "This ringer spot has just been filled.";

  if (request.invite_only) {
    const { data: invite } = await adminSupabase.from("ringer_invitations").select("status")
      .eq("request_id", request.id).eq("player_id", playerId).maybeSingle();
    if (!invite || invite.status === "cancelled") return "This ringer spot is by invitation only.";
  }
  return playerCategoryRefusal(playerId, request.id);
}

/** The team's Stripe account, if it can take card payments now. */
export async function teamPayeeAccount(teamId: string): Promise<string | null> {
  const account = await loadFinanceAccount(teamId);
  if (!account) return null;
  const acct = await stripe.accounts.retrieve(account.stripe_account_id);
  return canTakeCards(acct) ? account.stripe_account_id : null;
}

export type RingerOutcome =
  | { status: "joined" | "already" }
  | { status: "refunded"; message: string };

/**
 * Put a ringer into the team's squad for the event. `pi` is the succeeded
 * intent (null for a free spot, where `free` names the request and player).
 */
export async function finalizeEventRinger(
  pi: Stripe.PaymentIntent | null,
  stripeAccount: string | null,
  free?: { requestId: string; playerId: string },
): Promise<RingerOutcome> {
  const requestId = pi ? pi.metadata?.requestId : free?.requestId;
  const playerId = pi ? pi.metadata?.playerId : free?.playerId;
  if (!requestId || !playerId) throw new Error("event ringer: missing request or player");

  if (pi) {
    const { data: done } = await adminSupabase.from("ringer_signups").select("id")
      .eq("stripe_payment_intent_id", pi.id).maybeSingle();
    if (done) return { status: "already" };
  }

  const request = await loadEventRingerRequest(requestId);
  const refusal = request ? await eventRingerRefusal(request, playerId) : "That ringer request no longer exists.";
  if (refusal || !request) {
    if (!pi) return { status: "refunded", message: refusal ?? "Couldn't join." };
    await stripe.refunds.create(
      { payment_intent: pi.id, metadata: { type: "event_ringer_refund", requestId } },
      { idempotencyKey: `ringer-refund-${pi.id}`, ...(stripeAccount ? { stripeAccount } : {}) },
    );
    return { status: "refunded", message: `${refusal} Your card has been refunded.` };
  }

  const pricePence = pi ? Number(pi.metadata?.pricePence) || 0 : 0;
  const { error: signupErr } = await adminSupabase.from("ringer_signups").insert({
    request_id: request.id,
    match_id: null,
    open_match_id: request.open_match_id,
    team_id: request.team_id,
    player_id: playerId,
    amount_pence: pricePence,
    stripe_payment_intent_id: pi?.id ?? null,
    status: "paid",
  });
  if (signupErr) {
    // 23505: the route and the webhook raced on the same intent.
    if (signupErr.code === "23505") return { status: "already" };
    throw new Error(`event ringer: signup insert failed: ${signupErr.message}`);
  }

  // In the squad for the event: an Available answer, flagged as a ringer so
  // Settle match fees leaves them out — they've paid already.
  const { data: existing } = await adminSupabase.from("match_confirmations").select("id")
    .eq("open_match_id", request.open_match_id).eq("player_id", playerId).maybeSingle();
  const conf = { team_id: request.team_id, status: "confirmed", is_ringer: true };
  const { error: confErr } = existing
    ? await adminSupabase.from("match_confirmations").update(conf).eq("id", existing.id)
    : await adminSupabase.from("match_confirmations").insert({
        ...conf, open_match_id: request.open_match_id, player_id: playerId,
      });
  if (confErr) console.error(`event ringer: squad row failed for ${request.id}/${playerId}:`, confErr.message);

  const [{ data: profile }, event] = await Promise.all([
    adminSupabase.from("profiles").select("full_name").eq("id", playerId).maybeSingle(),
    loadRingerEvent(request.open_match_id),
  ]);
  const name = (profile?.full_name as string | undefined) ?? "A ringer";

  // The money, in the team's tracked balance (Team finance).
  if (pi && pricePence > 0) {
    const { error: entryErr } = await adminSupabase.from("team_finance_entries").insert({
      team_id: request.team_id,
      kind: "ringer",
      amount_pence: pricePence,
      note: `Ringer — ${name}${event ? ` · ${event.title}` : ""}`,
      created_by: playerId,
      open_match_id: request.open_match_id,
      stripe_payment_intent_id: pi.id,
    });
    if (entryErr) console.error(`event ringer: finance row failed for ${pi.id}:`, entryErr.message);
  }

  await adminSupabase.from("ringer_invitations").update({ status: "accepted" })
    .eq("request_id", request.id).eq("player_id", playerId);

  const { count } = await adminSupabase.from("ringer_signups")
    .select("id", { count: "exact", head: true }).eq("request_id", request.id);
  if ((count ?? 0) >= request.spots) {
    await adminSupabase.from("ringer_requests").update({ status: "filled" }).eq("id", request.id);
  }

  // Tell the team's leaders.
  const { data: leaders } = await adminSupabase.from("teams").select("captain_id").eq("id", request.team_id).maybeSingle();
  const { data: cos } = await adminSupabase.from("team_members").select("player_id")
    .eq("team_id", request.team_id).eq("status", "approved").eq("is_co_captain", true);
  const ids = [leaders?.captain_id as string | undefined, ...(cos ?? []).map((c) => c.player_id as string)].filter(Boolean) as string[];
  if (ids.length) {
    await adminSupabase.from("notifications").insert(ids.map((uid) => ({
      user_id: uid,
      type: "ringer_joined",
      title: "A ringer has joined",
      body: `${name} is playing for you${event ? ` at ${event.title}` : ""}${pricePence > 0 ? ` — £${(pricePence / 100).toFixed(2)} paid to the team` : ""}.`,
      link: `/play/tournament/${request.open_match_id}`,
    })));
  }
  return { status: "joined" };
}

/**
 * Give every paid ringer of an event their money back, for a take-down. Each
 * paid on the team's own Stripe account, so the refund is made there and comes
 * off the team's tracked balance as a negative `ringer` row. Free ringers have
 * nothing to refund. Open requests are cancelled.
 *
 * Safe to run again: a refunded signup is marked `refunded` and skipped, Stripe
 * refuses a second refund of the same payment, and the balance row is written
 * once per intent. Returns what was refunded and any that failed.
 */
export async function refundEventRingers(
  openMatchId: string, actorId: string,
): Promise<{ refundedPence: number; refunded: number; failed: number }> {
  await adminSupabase.from("ringer_requests").update({ status: "cancelled" })
    .eq("open_match_id", openMatchId).in("status", ["open", "filled"]);
  const { data: requests } = await adminSupabase.from("ringer_requests").select("id")
    .eq("open_match_id", openMatchId);
  const requestIds = (requests ?? []).map((r) => r.id as string);
  if (requestIds.length) {
    await adminSupabase.from("ringer_invitations").update({ status: "cancelled" })
      .eq("status", "pending").in("request_id", requestIds);
  }

  const { data: signups, error } = await adminSupabase.from("ringer_signups")
    .select("id, team_id, player_id, amount_pence, stripe_payment_intent_id")
    .eq("open_match_id", openMatchId).eq("status", "paid")
    .not("stripe_payment_intent_id", "is", null);
  if (error) throw new Error(`ringer refund lookup failed: ${error.message}`);

  const event = await loadRingerEvent(openMatchId);
  const accounts = new Map<string, string | null>();
  let refundedPence = 0, refunded = 0, failed = 0;

  for (const s of signups ?? []) {
    const intentId = s.stripe_payment_intent_id as string;
    const teamId = s.team_id as string;
    const pence = Number(s.amount_pence) || 0;
    try {
      if (!accounts.has(teamId)) accounts.set(teamId, (await loadFinanceAccount(teamId))?.stripe_account_id ?? null);
      const stripeAccount = accounts.get(teamId);
      try {
        await stripe.refunds.create(
          { payment_intent: intentId, metadata: { type: "event_ringer_cancel_refund", openMatchId, actorId } },
          { idempotencyKey: `ringer-cancel-refund-${intentId}`, ...(stripeAccount ? { stripeAccount } : {}) },
        );
      } catch (err) {
        // Refunded already (by hand in Stripe, or an earlier run past the
        // idempotency window): the money is back, so carry on and record it.
        if ((err as { code?: string }).code !== "charge_already_refunded") throw err;
      }

      const { data: back } = await adminSupabase.from("team_finance_entries").select("id")
        .eq("team_id", teamId).eq("kind", "ringer").eq("stripe_payment_intent_id", intentId)
        .lt("amount_pence", 0).maybeSingle();
      if (!back && pence > 0) {
        const { error: rowErr } = await adminSupabase.from("team_finance_entries").insert({
          team_id: teamId,
          kind: "ringer",
          amount_pence: -pence,
          note: `Ringer refund — event cancelled${event ? ` · ${event.title}` : ""}`,
          created_by: actorId,
          open_match_id: openMatchId,
          stripe_payment_intent_id: intentId,
        });
        if (rowErr) console.error(`ringer refund: finance row failed for ${intentId}:`, rowErr.message);
      }

      await adminSupabase.from("ringer_signups").update({ status: "refunded" }).eq("id", s.id);
      await adminSupabase.from("notifications").insert({
        user_id: s.player_id,
        type: "ringer_refunded",
        title: `${event?.title ?? "An event"} was cancelled`,
        body: `You were down to play as a ringer. Your £${(pence / 100).toFixed(2)} has been refunded to the card that paid.`,
        link: "/calendar",
      });
      refundedPence += pence;
      refunded += 1;
    } catch (err) {
      failed += 1;
      console.error(`ringer refund failed for ${intentId}:`, (err as Error).message);
    }
  }
  return { refundedPence, refunded, failed };
}
