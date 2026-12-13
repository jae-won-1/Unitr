// The phone's back buttons: back to the screen underneath, as router.back()
// does — or, when there is none (the app was opened by a link straight onto
// this screen), to `fallback` instead of nowhere. The web's equivalent is
// lib/back-navigation.ts. Tabs need no help here: the screen underneath stays
// mounted, so it is still on the tab you left.

import { router, type Href } from 'expo-router';

export function goBack(fallback: Href = '/') {
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
}
