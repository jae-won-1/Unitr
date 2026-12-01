// Small pieces every PaymentSheet surface in the app shares.

import { useCallback, useEffect, useState } from 'react';
import { initStripe } from '@stripe/stripe-react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Linking from 'expo-linking';

import { loadOwnCard } from '@/lib/own-card';
import { saveCardFromIntent } from '@/lib/save-card';
import { STRIPE_TEST_MODE } from '@/lib/stripe-mode';

export const STRIPE_PUBLISHABLE_KEY = process.env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? '';

// Where a 3D Secure challenge or bank redirect sends the payer back to. In a
// development or store build that is app.config.js's "uniter" scheme, but Expo Go
// can't register a custom scheme — its links are exp://… — so a hardcoded
// "uniter" would strand a payer outside the app after authenticating.
// Stripe's own Expo guidance: in Expo Go, pass the /--/ route of Expo Go's URL.
export const stripeUrlScheme =
  Constants.executionEnvironment === ExecutionEnvironment.StoreClient
    ? Linking.createURL('/--/')
    : Linking.createURL('');

// A payment request is a DIRECT charge on the team's own Stripe account
// (lib/connect-account.ts), so the SDK has to be pointed at that account
// while the PaymentSheet is set up and shown — otherwise it can't find the
// intent. Pointed back at Uniter afterwards, whatever happened, so every
// other payment in the app keeps working.
export async function onStripeAccount<T>(stripeAccountId: string, run: () => Promise<T>): Promise<T> {
  await initStripe({ publishableKey: STRIPE_PUBLISHABLE_KEY, urlScheme: stripeUrlScheme, stripeAccountId });
  try {
    return await run();
  } finally {
    await initStripe({ publishableKey: STRIPE_PUBLISHABLE_KEY, urlScheme: stripeUrlScheme });
  }
}

// A PaymentIntent's client secret is always "{intent_id}_secret_{random}".
// PaymentSheet confirms the intent but hands back no id on success — only an
// { error } — so the id a follow-up route needs (/api/ringer/join, saving the
// card) is read back out of the secret. Stripe documents this shape; it is not
// this app inferring it.
export function paymentIntentIdFrom(clientSecret: string): string {
  return clientSecret.split('_secret_')[0];
}

// "Save this card for future payments" — the mobile half of the web's
// useSaveCardTickbox (components/SaveCardPrompt.tsx), same rules:
//
//   • off by default — it is consent to store a card, so it has to be the
//     payer's own act;
//   • offered only to someone with no card on file yet;
//   • committed after the charge succeeds, by copying the card off the intent
//     that just paid (lib/save-card.ts → saveCardFromIntent), so there is no
//     second authentication;
//   • never throws — the payment is already done, and a failure to save must
//     not look like a failed payment.
//
// Every intent route already creates the payment with a customer and
// setup_future_usage: "off_session", which is what makes the copy possible.
export function useSaveCardChoice(userId: string | undefined) {
  const [hasSavedCard, setHasSavedCard] = useState<boolean | undefined>(undefined);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    if (!userId) {
      setHasSavedCard(undefined);
      return;
    }
    let live = true;
    void loadOwnCard(userId).then((own) => {
      if (live) setHasSavedCard(Boolean(own?.customerId && own?.paymentMethodId));
    });
    return () => {
      live = false;
    };
  }, [userId]);

  const commit = useCallback(
    async (paymentIntentId: string): Promise<boolean> => {
      if (!checked || !userId || hasSavedCard === true) return false;
      const ok = await saveCardFromIntent(userId, paymentIntentId);
      if (ok) setHasSavedCard(true);
      return ok;
    },
    [checked, userId, hasSavedCard],
  );

  // Shown while the lookup is in flight too — a first-time payer is the common
  // case, and hiding the option until the answer lands is how it gets missed.
  // Never in Stripe test mode: the card could only be saved over the player's
  // live one, which lib/save-card.ts refuses (lib/stripe-mode.ts).
  const offer = !!userId && hasSavedCard !== true && !STRIPE_TEST_MODE;

  return { offer, checked, setChecked, commit };
}
