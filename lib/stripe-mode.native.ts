// The React Native build of stripe-mode.ts. Expo only inlines variables
// prefixed EXPO_PUBLIC_, so the NEXT_PUBLIC_ name is undefined here.
//
// The phone can be switched into preview mode (lib/app-env.native.ts), which
// swaps in Stripe's test key. That choice is read after this module loads, so
// a constant would be stale: ask stripeTestMode() when it matters.
import { stripePublishableKey } from "@/lib/app-env";

export function stripeTestMode(): boolean {
  return stripePublishableKey().startsWith("pk_test_");
}

/** Read at import, before preview mode is known — use stripeTestMode() instead. */
export const STRIPE_TEST_MODE = (process.env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "").startsWith("pk_test_");
