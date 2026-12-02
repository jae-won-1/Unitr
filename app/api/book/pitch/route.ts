import { NextRequest, NextResponse } from "next/server";
import { adminSupabase } from "@/lib/supabase-admin";
import { stripe } from "@/lib/stripe";
import { getCaller, isTeamLeader, forbidden, unauthorized } from "@/lib/api-auth";
import { paymentRateLimit } from "@/lib/rate-limit";
import { venueAccountForPitch } from "@/lib/venue-account";
import { loadTeamCard, TeamCardTableMissing } from "@/lib/team-card-server";
import { feeOn } from "@/lib/uniter-fee";
import { isKickoffPast } from "@/lib/match-dates";
import { pitchFormatFor } from "@/lib/formations";
import { dayNameOf, loadPitchDay } from "@/lib/pitch-day";

// Book a pitch outright — one hour, no opponent. Book a Pitch on the web
// (BookPitchPanel) and on the phone both come here.
//
// This used to happen in the browser: the page inserted the pitch_bookings row
// itself, price included, then asked /api/book/pay-credit to debit "what the
// booking costs" — a figure the same browser had just written. Card payments
// charged an amount the page chose and then marked the booking paid. So a
// booking could be made at any price, including none. Now the request names
// only the pitch, the date, the hour and how to pay; the price is read from
// `pitches`, the slot is checked free with the same rule the grid draws
// (lib/pitch-day.ts), and the booking row is written here, after the money.
//
// Four methods — all card, none team credit (user, 2 Dec):
//   team_card  — a captain or co-captain pays with the team card saved in
//                Team finance (lib/team-card-server.ts);
//   saved_card — the caller's own card on file is charged off-session;
//   intent     — mint a PaymentIntent for the card form / PaymentSheet to
//                confirm (nothing is booked yet);
//   card       — that intent has been confirmed; verify it and book.
//
// `autoPost` (with a teamId) turns the new booking straight into a secured
// match post, as "Lock in a pitch first" on Post a Match expects. `hours` +
// `tournamentTitle` (team card only) book a tournament's multi-hour block.
//
// Errors carry a `code`: SLOT_TAKEN, VENUE_NOT_READY, NO_TEAM_CARD,
// REQUIRES_ACTION (the card needs the payer — use the card form).
//
// WHERE THE MONEY GOES (user, 2 Dec). A booking paid by card is a DIRECT
// charge on the venue's own Stripe account (lib/venue-account.ts): it is the
// venue's money the moment it is paid, Stripe pays it out to the venue's bank
// and takes its processing fee from the venue, and Uniter never holds it.
// Uniter's own fee, if any, is the application fee. So a venue must have
// linked a payout account before it can take a booking by card. The card form
// has to confirm on that account — the intent's reply names it
// (`stripeAccountId`), and "card" sends it back. A saved card lives on
// Uniter's account, and so is the team card: each is copied onto the venue's
// for the charge. A team-card booking is also a spend in Team finance.

type Method = "team_card" | "saved_card" | "intent" | "card";

const fail = (status: number, code: string, error: string, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ code, error, ...extra }, { status });

type Team = { id: string; name: string; location: string | null; format: string | null; captain_id: string };
type Pitch = { id: string; name: string; address: string | null; price_per_hour: number; formats: string[] | null };

// Every hour of the block has to be free (a tournament books several).
async function slotIsFree(pitchId: string, date: string, time: string, hours = 1): Promise<boolean> {
  const day = await loadPitchDay(adminSupabase, [pitchId], date);
  const start = Number(time.slice(0, 2));
  for (let h = start; h < start + hours; h++) {
    const t = `${String(h).padStart(2, "0")}:00`;
    if (!(day[pitchId] ?? []).some((s) => s.time === t && s.status === "available")) return false;
  }
  return true;
}

export async function POST(req: NextRequest) {
  try {
    const caller = await getCaller(req);
    if (!caller) return unauthorized();
    const callerId = caller.id;

    const body = await req.json();
    const method = body.method as Method;
    const pitchId = String(body.pitchId ?? "");
    const date = String(body.date ?? "");
    const time = String(body.time ?? "");
    const teamId = body.teamId ? String(body.teamId) : null;
    const autoPost = Boolean(body.autoPost);
    // A tournament's block: several hours, on the team card, under the
    // tournament's name (/play/create-tournament). Everything else is one hour.
    const hours = body.hours === undefined ? 1 : Number(body.hours);
    const tournamentTitle = typeof body.tournamentTitle === "string" ? body.tournamentTitle.trim().slice(0, 120) : "";

    if (!["team_card", "saved_card", "intent", "card"].includes(method)) {
      // "credit" included: team credit no longer pays for pitches.
      return NextResponse.json({ error: "Pay by card — team credit can't be used for bookings any more." }, { status: 400 });
    }
    // Every method but "card", which finishes a payment already made —
    // refusing it would keep the money and drop the booking.
    if (method !== "card") {
      const limited = await paymentRateLimit(callerId);
      if (limited) return limited;
    }
    if (!pitchId || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:00$/.test(time)) {
      return NextResponse.json({ error: "Pick a pitch, a date and an hour." }, { status: 400 });
    }
    if (isKickoffPast(date, time)) {
      return NextResponse.json({ error: "That hour has already started." }, { status: 400 });
    }
    // Spending the team's money, or posting for it, is its leaders' call.
    if (teamId && !(await isTeamLeader(callerId, teamId))) {
      return forbidden("Only the captain or a co-captain can book for the team.");
    }
    if (!Number.isInteger(hours) || hours < 1 || hours > 12 || Number(time.slice(0, 2)) + hours > 23) {
      return NextResponse.json({ error: "That block doesn't fit in the day." }, { status: 400 });
    }
    if (hours > 1 && (method !== "team_card" || autoPost)) {
      return NextResponse.json({ error: "A multi-hour block is paid with the team card." }, { status: 400 });
    }
    if ((method === "team_card" || autoPost) && !teamId) {
      return NextResponse.json({ error: "Only a team's captain can pay with the team card or post a match." }, { status: 400 });
    }

    // Real venue-registered pitches only — a pitch no venue owns has nobody to
    // honour the booking.
    const { data: pitchRow } = await adminSupabase
      .from("pitches").select("id, name, address, price_per_hour, formats, venue_owner_id, is_verified")
      .eq("id", pitchId).maybeSingle();
    // Verified pitches only: anyone can register a pitch, and a booking pays
    // Uniter on the strength of it, so Uniter vouches for a venue first.
    if (!pitchRow || !pitchRow.venue_owner_id || !pitchRow.is_verified) {
      return NextResponse.json({ error: "That pitch isn't bookable." }, { status: 404 });
    }
    const pitch = pitchRow as Pitch;
    const pitchFeePence = Math.round(Number(pitch.price_per_hour) * 100) * hours;
    const uniterFeePence = feeOn(pitchFeePence);
    const totalPence = pitchFeePence + uniterFeePence;
    if (!(pitchFeePence > 0)) {
      return NextResponse.json({ error: "That pitch has no price set." }, { status: 409 });
    }

    // The venue's account, which every payment is made on.
    const { account } = await venueAccountForPitch(pitchId);
    let venueAccountId: string;
    if (method === "card") {
      // Finishing a payment already made: it must be on this venue's account.
      venueAccountId = String(body.stripeAccountId ?? "");
      if (!account || account.stripeAccountId !== venueAccountId) {
        return forbidden("That payment wasn't made to this venue.");
      }
    } else {
      if (!account?.chargesReady) {
        return fail(409, "VENUE_NOT_READY", "This venue hasn't set up card payments yet, so it can't be booked.");
      }
      venueAccountId = account.stripeAccountId;
    }
    const onVenue = { stripeAccount: venueAccountId };
    // A refund Uniter makes hands back its fee as well as the venue's share.
    const refundFee = uniterFeePence > 0 ? { refund_application_fee: true } : {};
    // Uniter's fee, taken out of the charge as the application fee.
    const applicationFee = uniterFeePence > 0 ? { application_fee_amount: uniterFeePence } : {};

    const description = tournamentTitle
      ? `Pitch booking — ${pitch.name}, ${date} ${time} (${hours}h, ${tournamentTitle})`
      : `Pitch booking — ${pitch.name}, ${date} ${time}`;
    const metadata: Record<string, string | number> = {
      type: "pitch_booking", playerId: callerId, pitchId, date, time, hours: String(hours),
      pitchShare: pitchFeePence, uniterFee: uniterFeePence, ...(teamId ? { teamId } : {}),
    };

    // ── card: the intent this route minted has been confirmed ──
    // Idempotent on the intent: a retry after a dropped response finds the
    // booking it already made rather than making a second one.
    let intentId: string | null = null;
    if (method === "card") {
      intentId = String(body.paymentIntentId ?? "");
      if (!intentId.startsWith("pi_")) return NextResponse.json({ error: "Missing payment" }, { status: 400 });
      const { data: already } = await adminSupabase
        .from("pitch_bookings").select("id, post_id").eq("stripe_payment_intent_id", intentId).maybeSingle();
      if (already) return NextResponse.json({ ok: true, bookingId: already.id, posted: Boolean(already.post_id) });

      const pi = await stripe.paymentIntents.retrieve(intentId, {}, onVenue);
      const m = pi.metadata ?? {};
      if (m.type !== "pitch_booking" || m.playerId !== callerId || m.pitchId !== pitchId || m.date !== date || m.time !== time
        || (m.hours ?? "1") !== String(hours)) {
        return forbidden("That payment wasn't for this booking.");
      }
      if (pi.status !== "succeeded" && pi.status !== "processing") {
        return NextResponse.json({ error: "The payment hasn't gone through." }, { status: 402 });
      }
      if (pi.amount < totalPence) {
        return NextResponse.json({ error: "That payment doesn't cover this booking." }, { status: 402 });
      }
      if (!(await slotIsFree(pitchId, date, time, hours))) {
        // Paid for an hour someone else took while the card form was open:
        // hand the money straight back.
        await stripe.refunds.create({ payment_intent: intentId, ...refundFee }, onVenue).catch((e) =>
          console.error(`book/pitch: refund failed for ${intentId}:`, e));
        return fail(409, "SLOT_TAKEN", "Someone booked that hour while you were paying. Your payment has been refunded.", { refunded: true });
      }
    } else if (!(await slotIsFree(pitchId, date, time, hours))) {
      return fail(409, "SLOT_TAKEN", "That hour has just been booked. Pick another.");
    }

    // ── intent: open a card payment for the right amount; book nothing ──
    if (method === "intent") {
      // No customer and no "save this card": the payer's customer lives on
      // Uniter's account, not the venue's.
      const pi = await stripe.paymentIntents.create({
        amount: totalPence,
        currency: "gbp",
        automatic_payment_methods: { enabled: true, allow_redirects: "never" },
        ...applicationFee,
        metadata,
        description,
        ...(caller.email ? { receipt_email: caller.email } : {}),
      }, onVenue);
      return NextResponse.json({ clientSecret: pi.client_secret, amountPence: totalPence, stripeAccountId: venueAccountId });
    }

    // ── team_card: the card a leader saved in Team finance ──
    // Copied onto the venue's account and confirmed here with the leader
    // present. If the bank wants an approval the payment is dropped and the
    // leader is pointed at the card form, which can take one.
    if (method === "team_card") {
      let card;
      try {
        card = await loadTeamCard(teamId!);
      } catch (e) {
        if (e instanceof TeamCardTableMissing) {
          return fail(503, "NO_TEAM_CARD", "The team card isn't set up on this database yet — run supabase_team_card.sql.");
        }
        throw e;
      }
      if (!card?.stripe_payment_method_id) {
        return fail(409, "NO_TEAM_CARD", "Your team hasn't saved a team card yet. Add one in Team finance, or pay by card.");
      }
      try {
        const copy = await stripe.paymentMethods.create({
          customer: card.stripe_customer_id,
          payment_method: card.stripe_payment_method_id,
        }, onVenue);
        const pi = await stripe.paymentIntents.create({
          amount: totalPence,
          currency: "gbp",
          payment_method: copy.id,
          payment_method_types: ["card"],
          confirm: true,
          ...applicationFee,
          metadata: { ...metadata, paidWith: "team_card" },
          description,
        }, onVenue);
        if (pi.status !== "succeeded") {
          await stripe.paymentIntents.cancel(pi.id, {}, onVenue).catch(() => {});
          return fail(402, "REQUIRES_ACTION", "The team card's bank wants to approve this payment — pay by card instead.");
        }
        intentId = pi.id;
      } catch (err) {
        const e = err as { code?: string; message?: string };
        if (e.code === "authentication_required") {
          return fail(402, "REQUIRES_ACTION", "The team card's bank wants to approve this payment — pay by card instead.");
        }
        return NextResponse.json({ error: e.message ?? "The team card was declined." }, { status: 402 });
      }
    }

    // ── saved_card: charge the card on file, off-session ──
    if (method === "saved_card") {
      const { data: profile } = await adminSupabase
        .from("profiles").select("stripe_customer_id, stripe_payment_method_id").eq("id", callerId).maybeSingle();
      if (!profile?.stripe_customer_id || !profile?.stripe_payment_method_id) {
        return NextResponse.json({ error: "No saved card." }, { status: 400 });
      }
      try {
        // The card is on the payer's customer on Uniter's account; a direct
        // charge needs a copy of it on the venue's account.
        const copy = await stripe.paymentMethods.create({
          customer: profile.stripe_customer_id,
          payment_method: profile.stripe_payment_method_id,
        }, onVenue);
        const pi = await stripe.paymentIntents.create({
          amount: totalPence,
          currency: "gbp",
          payment_method: copy.id,
          payment_method_types: ["card"],
          off_session: true,
          confirm: true,
          ...applicationFee,
          metadata,
          description,
        }, onVenue);
        if (pi.status !== "succeeded") {
          return fail(402, "REQUIRES_ACTION", "Your bank wants to confirm this payment — enter the card instead.");
        }
        intentId = pi.id;
      } catch (err) {
        const e = err as { code?: string; message?: string };
        if (e.code === "authentication_required") {
          return fail(402, "REQUIRES_ACTION", "Your bank wants to confirm this payment — enter the card instead.");
        }
        return NextResponse.json({ error: e.message ?? "Your saved card was declined." }, { status: 402 });
      }
    }

    // ── The booking row ──
    let bookerName = "Session booking";
    let team: Team | null = null;
    if (teamId) {
      const { data } = await adminSupabase
        .from("teams").select("id, name, location, format, captain_id").eq("id", teamId).maybeSingle();
      team = (data as Team | null) ?? null;
      if (team?.name) bookerName = team.name;
    } else {
      const { data } = await adminSupabase.from("profiles").select("full_name").eq("id", callerId).maybeSingle();
      if (data?.full_name) bookerName = data.full_name as string;
    }

    const { data: booking, error: bookingErr } = await adminSupabase.from("pitch_bookings").insert({
      pitch_id: pitchId,
      booked_by: callerId,
      match_date: date,
      start_time: time,
      end_time: `${String(Number(time.slice(0, 2)) + hours).padStart(2, "0")}:00`,
      booker_name: tournamentTitle ? `Tournament: ${tournamentTitle}` : bookerName,
      booking_type: tournamentTitle ? "open_match" : "platform",
      total_price_pence: pitchFeePence,
      player_count: 0,
      per_player_pence: 0,
      unitr_fee_pence: uniterFeePence,
      status: "confirmed",
      payment_status: "paid",
      stripe_payment_intent_id: intentId,
    }).select("id").single();

    if (bookingErr || !booking) {
      console.error("book/pitch: booking insert failed:", bookingErr?.message);
      if (intentId) {
        await stripe.refunds.create({ payment_intent: intentId, ...refundFee }, onVenue).catch((e) =>
          console.error(`book/pitch: refund failed for ${intentId}:`, e));
        return NextResponse.json({ error: "Couldn't complete the booking. Your payment has been refunded." }, { status: 500 });
      }
      return NextResponse.json({ error: "Couldn't complete the booking. Nothing was charged." }, { status: 500 });
    }

    // The per-payment row finance and reporting read.
    await adminSupabase.from("player_payments").insert({
      booking_id: booking.id,
      player_id: callerId,
      amount_pence: pitchFeePence,
      unitr_fee_pence: uniterFeePence,
      total_pence: totalPence,
      status: "paid",
      purpose: "individual",
      stripe_payment_intent_id: intentId,
    });

    // Paid straight to the venue. Recorded where the venue's Reports read its
    // takings, with no transfer behind it.
    await adminSupabase.from("venue_transfers").insert({
      pitch_id: pitchId, booking_id: booking.id, team_id: teamId,
      stripe_account_id: venueAccountId, stripe_transfer_id: null,
      amount_pence: pitchFeePence, status: "paid",
    }).then(({ error }) => {
      if (error) console.error("book/pitch: couldn't record venue takings:", error.message);
    });

    // The team card's spend, in Team finance's tracked balance.
    if (method === "team_card" && teamId) {
      await adminSupabase.from("team_finance_entries").insert({
        team_id: teamId,
        kind: "spend",
        amount_pence: -totalPence,
        note: tournamentTitle ? `Pitch — ${tournamentTitle}` : `Pitch — ${pitch.name}, ${date} ${time}`,
        created_by: callerId,
        stripe_payment_intent_id: intentId,
      }).then(({ error }) => {
        if (error) console.error("book/pitch: spend row failed:", error.message);
      });
    }

    // "Lock in a pitch first": the booking becomes a secured match post any
    // team can take straight away, filed under the team's captain.
    let posted = false;
    if (autoPost && team) {
      const { data: post } = await adminSupabase.from("match_posts").insert({
        team_id: team.id,
        captain_id: team.captain_id ?? callerId,
        team_name: team.name,
        team_location: team.location ?? "",
        match_date: date,
        match_time: time,
        day_name: dayNameOf(date),
        pitch_options: [{
          id: pitch.id,
          name: pitch.name,
          address: pitch.address,
          price: pitch.price_per_hour,
          format: pitchFormatFor(pitch.formats ?? [], team.format),
          distance: "",
          time,
        }],
        description: null,
        status: "open",
        payment_mode: "secured",
        hold_pence: 0,
        pitch_secured: true,
        secured_booking_id: booking.id,
      }).select("id").single();
      if (post) {
        await adminSupabase.from("pitch_bookings").update({ post_id: post.id }).eq("id", booking.id);
        posted = true;
      }
    }

    return NextResponse.json({ ok: true, bookingId: booking.id, posted, paymentIntentId: intentId });
  } catch (err) {
    console.error("book/pitch error:", err);
    return NextResponse.json({ error: "Couldn't complete the booking." }, { status: 500 });
  }
}
