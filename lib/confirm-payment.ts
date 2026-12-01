"use client";

import type {
  Stripe,
  StripeElements,
  PaymentIntent,
  SetupIntent,
  StripeError,
} from "@stripe/stripe-js";
import { supabase } from "@/lib/supabase";
import {
  clearPendingPayment,
  paymentReturnUrl,
  rememberPendingPayment,
  type PendingKind,
} from "@/lib/pending-payment";

// The one way this app confirms a card payment, and the one way it saves a
// card. Both go through the same machinery, because a SetupIntent authenticates
// through exactly the same 3D Secure flow a PaymentIntent does — the bank does
// not care whether money is actually moving — so it breaks in exactly the same
// ways, and is fixed by exactly the same race.
//
// stripe.confirmPayment() resolves from a polling loop that lives inside
// Stripe's 3D Secure iframe. On mobile that loop is not reliable, because
// "approve in your banking app" backgrounds the tab by definition, and a
// backgrounded tab has its timers throttled and its network suspended. The loop
// freezes at the exact moment the bank approves, and coming back to the tab
// does not dependably restart it.
//
// The tab is still alive, so nothing reloads and ResumePaymentBanner's on-mount
// recovery never runs either. The result is the worst failure this code has:
// the payer approved in Monzo, switched back, and watched a spinner forever on
// a payment that either already succeeded or is one API call from succeeding.
//
// So the promise is raced against the server. Whenever the tab returns to the
// foreground we ask Stripe what the intent's status actually is, rather than
// waiting for the client to notice:
//
//   succeeded / processing   the payment is done — resolve, whatever the
//                            frozen iframe thinks
//   requires_action          the challenge is still outstanding and the loop
//                            that was driving it froze. Re-drive it once with
//                            handleNextAction, which finds the bank's approval
//                            already waiting and finishes in one round trip.
//
// Failures are deliberately NOT watched for here — they come back through
// confirmPayment() normally. A fresh intent sits at requires_payment_method
// before the card is attached, and treating that as terminal would fail every
// payment the instant it started.

export type ConfirmResult = { paymentIntent?: PaymentIntent; error?: StripeError };
export type SetupResult = { setupIntent?: SetupIntent; error?: StripeError };

// What either kind of intent comes back as. Stripe fills in whichever field
// matches the client secret it was given.
type IntentResult = ConfirmResult & SetupResult;

const SETTLED = new Set(["succeeded", "processing"]);

// How often to ask the server while the payer is looking at the page. The
// visibility listener is what matters; this is the backstop for an iframe that
// stalls without the tab ever being hidden.
const POLL_MS = 4000;

// A SetupIntent's client secret is "seti_…", a PaymentIntent's "pi_…", so the
// secret itself says which retrieve call to make and no caller has to pass it.
export function isSetupSecret(clientSecret: string) {
  return clientSecret.startsWith("seti_");
}

function watchFromServer(
  stripe: Stripe,
  clientSecret: string,
  signal: { done: boolean },
  opts?: { redrive?: boolean },
): Promise<IntentResult> {
  // Re-driving is for the confirm path, where the frozen loop is the only
  // thing holding the challenge. resumeIntent() calls handleNextAction itself,
  // so a second one here would stack two challenges on the same intent.
  const redrive = opts?.redrive !== false;
  return new Promise((resolve) => {
    let busy = false;
    let wasHidden = false;
    let reDriven = false;
    let timer: ReturnType<typeof setInterval> | null = null;

    const cleanup = () => {
      if (timer) clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pageshow", onVisibility);
      window.removeEventListener("focus", onVisibility);
    };

    const finish = (r: IntentResult) => {
      if (signal.done) return;
      cleanup();
      resolve(r);
    };

    const check = async () => {
      if (signal.done || busy || document.visibilityState !== "visible") return;
      busy = true;
      try {
        const current: IntentResult = isSetupSecret(clientSecret)
          ? await stripe.retrieveSetupIntent(clientSecret)
          : await stripe.retrievePaymentIntent(clientSecret);
        const status = (current.paymentIntent ?? current.setupIntent)?.status;
        if (signal.done) return;

        if (status && SETTLED.has(status)) {
          finish(current);
          return;
        }

        // Only after the tab has actually been away — that is the signal that
        // the iframe's loop was frozen rather than simply still working. Once
        // only: handleNextAction mounts its own challenge, and firing it
        // repeatedly would stack them.
        if (redrive && status === "requires_action" && wasHidden && !reDriven) {
          reDriven = true;
          const after: IntentResult = await stripe.handleNextAction({ clientSecret });
          if (signal.done) return;
          if (after.error) { finish({ error: after.error }); return; }
          const settled = (after.paymentIntent ?? after.setupIntent)?.status;
          if (settled && SETTLED.has(settled)) finish(after);
        }
      } catch {
        // Offline, or Stripe briefly unhappy. The next tick tries again.
      } finally {
        busy = false;
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "hidden") { wasHidden = true; return; }
      void check();
    };

    timer = setInterval(() => void check(), POLL_MS);
    document.addEventListener("visibilitychange", onVisibility);
    // pageshow covers a bfcache restore, focus covers desktop alt-tab, where
    // visibilitychange does not always fire.
    window.addEventListener("pageshow", onVisibility);
    window.addEventListener("focus", onVisibility);
  });
}

// What the server currently thinks, for either kind of intent. The client
// secret says which call to make, so no caller has to track it.
export async function retrieveIntent(stripe: Stripe, clientSecret: string): Promise<IntentResult> {
  return isSetupSecret(clientSecret)
    ? await stripe.retrieveSetupIntent(clientSecret)
    : await stripe.retrievePaymentIntent(clientSecret);
}

export function statusOf(result: IntentResult | undefined): string | undefined {
  return (result?.paymentIntent ?? result?.setupIntent)?.status;
}

export function isSettled(status: string | undefined): boolean {
  return Boolean(status && SETTLED.has(status));
}

// Statuses where there is actually a challenge left to drive. Anything else —
// succeeded, processing, canceled, requires_payment_method — is a finished
// story, and handing it to handleNextAction only produces a spinner.
const RESUMABLE = new Set(["requires_action", "requires_confirmation"]);

// How long the payer is asked to wait before we stop pretending and say so.
// The entry is NOT dropped on a timeout: the intent may still complete at the
// bank, so the banner offers another look rather than a verdict.
export const RESUME_TIMEOUT_MS = 45_000;

export type ResumeResult = IntentResult & { timedOut?: boolean };

// Picking a payment back up after the app lost track of it.
//
// The old version was a bare handleNextAction(), which is how a payer who had
// ALREADY paid ended up on "Finishing your payment…" for ever: the intent was
// no longer resumable, so Stripe mounted a 3D Secure frame that polled a
// challenge nothing would ever answer, and the promise never settled. There was
// no timeout and no second opinion, so the spinner was the end of the road.
//
// Three things fix that. The server is asked FIRST — a payment that already
// succeeded is reported, never re-driven. A status with no challenge left in it
// is returned as-is rather than handed to Stripe. And the drive itself races
// the same server watcher the confirm path uses, plus a hard timeout, so this
// function always returns.
export async function resumeIntent(
  stripe: Stripe,
  clientSecret: string,
  timeoutMs: number = RESUME_TIMEOUT_MS,
): Promise<ResumeResult> {
  let current: IntentResult;
  try {
    current = await retrieveIntent(stripe, clientSecret);
  } catch (err) {
    return { error: { message: (err as Error)?.message || "Couldn't check that payment." } as StripeError };
  }
  if (current.error) return current;

  const status = statusOf(current);
  // Already done, already dead, or never authenticated — either way there is
  // nothing to drive, and the caller reports whatever the server said.
  if (!status || !RESUMABLE.has(status)) return current;

  const signal = { done: false };
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const timeout = new Promise<ResumeResult>((resolve) => {
      timer = setTimeout(() => resolve({ timedOut: true }), timeoutMs);
    });
    return await Promise.race([
      stripe.handleNextAction({ clientSecret }),
      watchFromServer(stripe, clientSecret, signal, { redrive: false }),
      timeout,
    ]);
  } catch (err) {
    // handleNextAction throws rather than returns on an integration error, and
    // an unhandled rejection here is exactly the stuck spinner this replaces.
    return { error: { message: (err as Error)?.message || "Couldn't finish that payment." } as StripeError };
  } finally {
    signal.done = true;
    if (timer) clearTimeout(timer);
  }
}

// Stripe's contract for `fields.billingDetails: "never"` (lib/stripe-client.ts):
// anything the Element is told not to collect has to be supplied at confirm
// time instead. Miss it and Stripe raises an IntegrationError — and that one
// THROWS out of the click handler rather than coming back as a result, so the
// caller's button sits on "Processing…" for ever.
//
// It is resolved here, once, rather than at the six call sites: every confirm in
// the app already goes through this file, so there is nowhere left for a caller
// to forget it. The payer is signed in, so the name and email come from their
// session and profile — which is the whole point of hiding those inputs.
async function resolveBillingDetails(): Promise<{ name: string; email?: string }> {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    const email = user?.email ?? undefined;
    let name = "";
    if (user?.id) {
      const { data } = await supabase
        .from("profiles").select("full_name").eq("id", user.id).maybeSingle();
      name = String(data?.full_name ?? "").trim();
    }
    // Stripe rejects an empty name, so fall back rather than send "".
    if (!name) name = email?.split("@")[0] || "Uniter player";
    return email ? { name, email } : { name };
  } catch {
    // Never block a payment on this lookup — a generic name still confirms.
    return { name: "Uniter player" };
  }
}

export async function confirmCardPayment({
  stripe, elements, clientSecret, kind, amountPence, label, remember = true,
}: {
  stripe: Stripe;
  elements: StripeElements;
  clientSecret: string;
  kind: PendingKind;
  amountPence: number;
  label: string;
  /** false for an intent on a connected account (a direct charge): the
   *  banner's Stripe instance is Uniter's and can't look it up. */
  remember?: boolean;
}): Promise<ConfirmResult> {
  // Remembered before confirming, not after: if the OS evicts the tab during
  // the banking-app switch, this is all that is left to recover from
  // (ResumePaymentBanner reads it on the next load).
  if (remember) rememberPendingPayment({ clientSecret, kind, amountPence, label });

  const billing_details = await resolveBillingDetails();

  const signal = { done: false };
  try {
    const result = await Promise.race([
      stripe.confirmPayment({
        elements,
        redirect: "if_required",
        confirmParams: {
          return_url: paymentReturnUrl(),
          payment_method_data: { billing_details },
        },
      }),
      watchFromServer(stripe, clientSecret, signal),
    ]);
    signal.done = true;

    const status = result.paymentIntent?.status;
    // Cleared on any conclusion. A payment left mid-challenge keeps its entry
    // so the banner can offer to finish it after a reload.
    if (remember && (result.error || (status && SETTLED.has(status)))) clearPendingPayment();
    return result;
  } catch (err) {
    // The same failure confirmCardSetup already guards against: confirmPayment
    // throws rather than returns on an integration error, and an exception out
    // of an onClick leaves the button on "Processing…" for ever, because the
    // setPaying(false) that would clear it never runs. Nothing was charged — the
    // throw happens before the card is submitted — so the pending entry goes too.
    signal.done = true;
    if (remember) clearPendingPayment();
    return { error: { message: (err as Error)?.message || "Payment failed." } as StripeError };
  } finally {
    signal.done = true;
  }
}

// Saving a card, through the same race.
//
// This is the profile's "Add a card". It has no amount and moves no money, but
// the bank runs the identical 3D Secure challenge, so the mobile failure is
// identical: approve in Monzo, come back, and the promise inside the frozen
// iframe never resolves. It was worse here than on a payment, because there was
// no return_url either — a bank that insists on a top-level redirect made
// confirmSetup *throw* an integration error out of the click handler rather
// than return one, which is the crash the payer saw on coming back.
//
// The pending entry is written for the same reason a payment's is: if the OS
// evicts the tab during the app switch, ResumePaymentBanner is the only thing
// left that knows a card was half-saved. Its kind is "card" and its amount is
// 0 — nothing was charged, and the banner says so in those words.
export async function confirmCardSetup({
  stripe, elements, clientSecret,
}: {
  stripe: Stripe;
  elements: StripeElements;
  clientSecret: string;
}): Promise<SetupResult> {
  rememberPendingPayment({ clientSecret, kind: "card", amountPence: 0, label: "Saving your card" });

  const billing_details = await resolveBillingDetails();

  const signal = { done: false };
  try {
    const result: IntentResult = await Promise.race([
      stripe.confirmSetup({
        elements,
        redirect: "if_required",
        confirmParams: {
          return_url: paymentReturnUrl(),
          payment_method_data: { billing_details },
        },
      }),
      watchFromServer(stripe, clientSecret, signal),
    ]);
    signal.done = true;

    const status = result.setupIntent?.status;
    if (result.error || (status && SETTLED.has(status))) clearPendingPayment();
    return { setupIntent: result.setupIntent, error: result.error };
  } catch (err) {
    // confirmSetup throws rather than returns on an integration error. Thrown
    // out of an onClick that becomes an unhandled rejection and the button
    // sticks on "Saving…" forever, so it is turned back into the error shape
    // the caller already knows how to show.
    signal.done = true;
    clearPendingPayment();
    return { error: { message: (err as Error)?.message || "Could not save that card." } as StripeError };
  } finally {
    signal.done = true;
  }
}
