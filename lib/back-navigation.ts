// Where a screen's back arrow goes: the screen the user was actually on.
//
// Back arrows used to link to a fixed page — Transfer Market's went to
// /my-team, which opens on Manage Match whichever tab you had come from. A
// plain router.back() has the opposite flaw: opened fresh from a notification
// or a shared link there is no previous screen in the app, and it leaves Uniter
// (or does nothing). So the rule is: go back if the last screen was one of
// ours, otherwise go to the fallback the arrow names.
//
// "Was the last screen ours" is a small stack of pathnames in sessionStorage,
// kept by BackNavigationTracker (mounted once in app/layout.tsx). It survives
// full page loads (<a href> navigations) because sessionStorage does, and it
// is per tab. Arriving at the path just below the top is read as a back step
// and pops, so the browser's own Back button keeps it honest too. Tabs live
// in the query string (lib/url-tab.ts) and are written with replaceState, so
// they never add entries here — going back restores the page *and* its tab.

import type { MouseEvent } from "react";

const KEY = "uniter_nav_stack";
const MAX = 50;

function read(): string[] {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function write(stack: string[]) {
  try { window.sessionStorage.setItem(KEY, JSON.stringify(stack.slice(-MAX))); } catch { /* private mode */ }
}

/** Record that `pathname` is now on screen. Called by BackNavigationTracker only. */
export function recordPage(pathname: string) {
  const stack = read();
  if (stack[stack.length - 1] === pathname) return;            // refresh / remount
  if (stack[stack.length - 2] === pathname) stack.pop();        // a step back
  else stack.push(pathname);
  write(stack);
}

/** Is there a screen of ours to go back to? */
export function canGoBack(): boolean {
  if (typeof window === "undefined") return false;
  return read().length >= 2 && window.history.length > 1;
}

/** For buttons: back if possible, otherwise to `fallback`. */
export function goBack(router: { back: () => void; push: (href: string) => void }, fallback: string) {
  if (canGoBack()) router.back();
  else router.push(fallback);
}

/**
 * For back arrows written as links: `<a href={fallback} onClick={backLinkClick}>`.
 * Goes back when there is somewhere to go; otherwise the link's own href is
 * the fallback. Ctrl/Cmd-click (new tab) is left alone.
 */
export function backLinkClick(e: MouseEvent<HTMLAnchorElement>) {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (!canGoBack()) return;
  e.preventDefault();
  window.history.back();
}
