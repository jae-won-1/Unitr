// Which server and which Stripe keys this client uses — live, or preview.
//
// On the WEB there is nothing to choose: the preview site is a separate
// deployment on its own address, running on test keys (CLAUDE.md, Preview
// mode), so a page is in preview exactly when its own key is a test one. The
// phone has one app for both and a switch on Profile — see app-env.native.ts.
// The two files export the same names; Metro picks the .native one.

import { STRIPE_TEST_MODE } from "@/lib/stripe-mode";

/** The phone offers the preview switch only when its bundle knows the preview server. */
export const PREVIEW_AVAILABLE = false;

export function isPreview(): boolean {
  return STRIPE_TEST_MODE;
}

/** Origin the API routes are on: the page's own, on the web. */
export function apiBaseUrl(): string {
  return "";
}

export function previewApiBaseUrl(): string {
  return "";
}

export function stripePublishableKey(): string {
  return process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "";
}

export async function loadAppEnv(): Promise<boolean> {
  return isPreview();
}

export async function savePreviewMode(on: boolean): Promise<void> {
  void on;
}
