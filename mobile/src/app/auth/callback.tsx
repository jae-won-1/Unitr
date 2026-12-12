// Where Google's sign-in browser returns to (uniter://auth/callback).
//
// Usually the browser session in src/google-auth.ts catches this URL itself
// and nothing navigates here. But Android may also hand the deep link to the
// router, and then this route has to exist — otherwise the app shows
// "Unmatched route" on top of a successful sign-in. It finishes the sign-in
// from the URL if the session hasn't already (completeGoogleReturn runs once
// per URL), then goes home; the root Gate routes from there (no profile →
// /welcome, otherwise Home).

import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { router } from 'expo-router';
import * as Linking from 'expo-linking';

import { completeGoogleReturn } from '~/google-auth';
import { colors } from '~/theme';

export default function AuthCallback() {
  const url = Linking.useLinkingURL();

  useEffect(() => {
    let live = true;
    void (async () => {
      if (url && /access_token|error/.test(url)) await completeGoogleReturn(url);
      if (live) router.replace('/');
    })();
    return () => {
      live = false;
    };
  }, [url]);

  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.light.background }}>
      <ActivityIndicator color={colors.light.accent} />
    </View>
  );
}
