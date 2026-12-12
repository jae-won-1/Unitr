// Sign in with Google, on the phone — the native counterpart of lib/google-auth.ts.
//
// The web leaves the page for Google and lets supabase-js read the session off
// the URL it comes back to. A phone has no page to leave, so the round trip
// runs in the system's sign-in browser instead (ASWebAuthenticationSession on
// iOS, a Chrome Custom Tab on Android — Google refuses sign-in inside an
// embedded web view, and both of these are allowed):
//
//   1. supabase-js builds the Google URL but doesn't navigate
//      (skipBrowserRedirect) — there's no window to navigate.
//   2. openAuthSessionAsync opens it and waits for the browser to reach
//      RETURN_URL (uniter://auth/callback), then closes itself.
//   3. The client is on supabase-js's default implicit flow, so the session
//      is in that URL's fragment: we hand the two tokens to setSession and
//      AuthContext takes it from there. The root Gate then routes the account
//      exactly as it routes a password sign-in — no profile → /welcome.
//
// Nothing here is native code: expo-web-browser and expo-linking are in every
// build since 0.1.0, so this ships by OTA.
//
// DASHBOARD WORK, or the round trip ends on the website: RETURN_URL has to be
// on the Supabase project's redirect allow-list (Authentication → URL
// Configuration → Redirect URLs: uniter://auth/callback, and exp://** for
// Expo Go in development). An address that isn't listed is silently swapped
// for the Site URL, and the sign-in browser opens the web app instead of
// coming back. docs/GOOGLE_SIGN_IN.md → "The phone app".

import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';

import { supabase } from '@/lib/supabase';

// Lets an Android Custom Tab that was left open by a killed app finish
// cleanly; a no-op elsewhere. Expo's documented companion to openAuthSessionAsync.
WebBrowser.maybeCompleteAuthSession();

/** Where Google (via Supabase) sends the sign-in browser back to. In a store
 *  or development build this is uniter://auth/callback; in Expo Go, which can't
 *  register a scheme, an exp://…/--/auth/callback address. Either way it is a
 *  real route (app/auth/callback.tsx), so if the OS delivers the link to the
 *  router as well, it lands somewhere rather than on "Unmatched route". */
export function googleReturnUrl(): string {
  return Linking.createURL('auth/callback');
}

/** The browser was closed before Google finished — not an error to show. */
export const CANCELLED = 'cancelled';

// A return URL is processed once. The callback route and the awaited auth
// session can both see the same URL on Android, and the second setSession
// would be redundant at best.
const handled = new Set<string>();

/**
 * Reads a return URL and, if it carries a session, signs the app in with it.
 * Returns null on success, or a message. Shared by the awaited flow below and
 * the callback route, whichever sees the URL first.
 */
export async function completeGoogleReturn(url: string): Promise<string | null> {
  if (handled.has(url)) return null;
  handled.add(url);

  // Implicit flow: #access_token=…&refresh_token=…; an error comes back as
  // ?error=…&error_description=… or in the fragment, depending on where it
  // failed — read both.
  const params = new URLSearchParams();
  const [beforeHash, hash = ''] = url.split('#');
  const query = beforeHash.split('?')[1] ?? '';
  for (const part of [query, hash]) {
    new URLSearchParams(part).forEach((v, k) => params.set(k, v));
  }

  const failure = params.get('error_description') ?? params.get('error');
  if (failure) return friendly(failure.replace(/\+/g, ' '));

  const access_token = params.get('access_token');
  const refresh_token = params.get('refresh_token');
  if (!access_token || !refresh_token) {
    return "Google didn't send a sign-in back. Try again.";
  }

  const { error } = await supabase.auth.setSession({ access_token, refresh_token });
  return error ? friendly(error.message) : null;
}

/**
 * Signs in (or creates the account) with Google. Resolves null once signed in,
 * CANCELLED if the person closed the browser, or a message to show.
 */
export async function signInWithGoogle(): Promise<string | null> {
  const returnUrl = googleReturnUrl();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: returnUrl, skipBrowserRedirect: true },
  });
  if (error) return friendly(error.message);
  if (!data?.url) return "Couldn't reach Google. Try again.";
  return runAuthSession(data.url, returnUrl);
}

// ── Connecting Google to an account that already exists ─────────────────
// As on the web (lib/google-auth.ts): linkIdentity attaches Google to whoever
// is signed in, so an account registered with a made-up or non-Google address
// can be reached with the Google button afterwards.

/** True when this account can already be reached with Continue with Google. */
export async function hasGoogleIdentity(): Promise<boolean | undefined> {
  const { data, error } = await supabase.auth.getUserIdentities();
  if (error) return undefined;
  return (data?.identities ?? []).some((i) => i.provider === 'google');
}

/** Attach Google to the signed-in account. Same results as signInWithGoogle. */
export async function connectGoogle(): Promise<string | null> {
  const returnUrl = googleReturnUrl();
  const { data, error } = await supabase.auth.linkIdentity({
    provider: 'google',
    options: { redirectTo: returnUrl, skipBrowserRedirect: true },
  });
  if (error) return friendly(error.message);
  if (!data?.url) return "Couldn't reach Google. Try again.";
  return runAuthSession(data.url, returnUrl);
}

/** Detach Google. Supabase refuses to remove the last identity, so a
 *  Google-only account keeps its way in. */
export async function disconnectGoogle(): Promise<string | null> {
  const { data, error: listError } = await supabase.auth.getUserIdentities();
  if (listError) return listError.message;
  const identities = data?.identities ?? [];
  const google = identities.find((i) => i.provider === 'google');
  if (!google) return null;
  if (identities.length < 2) return 'Google is the only way into this account. Set a password first.';
  const { error } = await supabase.auth.unlinkIdentity(google);
  return error?.message ?? null;
}

async function runAuthSession(authUrl: string, returnUrl: string): Promise<string | null> {
  let result: WebBrowser.WebBrowserAuthSessionResult;
  try {
    result = await WebBrowser.openAuthSessionAsync(authUrl, returnUrl);
  } catch {
    return "Couldn't open the sign-in page. Try again.";
  }
  if (result.type !== 'success') return CANCELLED;
  return completeGoogleReturn(result.url);
}

// The same plain sentences the web uses for the two answers worth naming.
function friendly(message: string): string {
  if (/manual linking/i.test(message)) {
    return "Connecting Google isn't switched on yet. Sign in with your email and password for now.";
  }
  if (/already/i.test(message) && /identity|linked|exists/i.test(message)) {
    return 'That Google account is already connected to another Uniter account.';
  }
  return message;
}
