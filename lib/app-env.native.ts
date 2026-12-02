// Which server and which Stripe keys the phone uses — live, or preview.
//
// PREVIEW MODE (CLAUDE.md): the same app pointed at a second copy of the
// server that runs Stripe's TEST keys against the live database, so payments
// can be tried with card 4242 4242 4242 4242 and no real money. It is a switch
// on Profile, offered only to the testers that server lets in
// (/api/preview/access). The choice is kept on the phone and read once, before
// anything renders (app/_layout.tsx); switching restarts the app, so no screen
// ever holds an answer from the other mode.
//
// The bundle carries both sets: EXPO_PUBLIC_API_BASE_URL and
// EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY (live), and EXPO_PUBLIC_PREVIEW_API_BASE_URL
// and EXPO_PUBLIC_STRIPE_TEST_PUBLISHABLE_KEY (preview). Without the preview
// pair the switch isn't offered. Publishable keys and URLs are not secrets.

import AsyncStorage from "@react-native-async-storage/async-storage";

const STORAGE_KEY = "uniter.previewMode";

const LIVE = {
  api: process.env.EXPO_PUBLIC_API_BASE_URL ?? "",
  pk: process.env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "",
};
const PREVIEW = {
  api: process.env.EXPO_PUBLIC_PREVIEW_API_BASE_URL ?? "",
  pk: process.env.EXPO_PUBLIC_STRIPE_TEST_PUBLISHABLE_KEY ?? "",
};

export const PREVIEW_AVAILABLE = /^https:\/\//.test(PREVIEW.api) && PREVIEW.pk.startsWith("pk_test_");

let previewOn = false;

export function isPreview(): boolean {
  return previewOn;
}

export function apiBaseUrl(): string {
  return previewOn ? PREVIEW.api : LIVE.api;
}

/** Where to ask whether this person may use preview mode, before switching. */
export function previewApiBaseUrl(): string {
  return PREVIEW.api;
}

export function stripePublishableKey(): string {
  return previewOn ? PREVIEW.pk : LIVE.pk;
}

/** Read the saved choice. Awaited once, before the app renders. */
export async function loadAppEnv(): Promise<boolean> {
  try {
    previewOn = PREVIEW_AVAILABLE && (await AsyncStorage.getItem(STORAGE_KEY)) === "1";
  } catch {
    previewOn = false;
  }
  return previewOn;
}

/** Save the choice; it takes effect when the app restarts. */
export async function savePreviewMode(on: boolean): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEY, on ? "1" : "0");
}
