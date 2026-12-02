// Which build and which over-the-air update this phone is running, at the
// foot of Profile — so "is my phone on the latest update?" has an answer.
// The update's publish time is the one to compare with what was published
// (eas update:list); "built-in" means no update has been applied yet.

import { StyleSheet, Text } from 'react-native';
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';

import { isPreview } from '@/lib/app-env';
import { fonts } from '~/theme';
import { useTheme } from '~/use-theme';

function updateLabel(): string {
  if (Updates.isEmbeddedLaunch || !Updates.createdAt) return 'built-in';
  const d = Updates.createdAt;
  const when = d.toLocaleString('en-GB', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London',
  });
  return `update ${when} (${(Updates.updateId ?? '').slice(0, 8)})`;
}

export function BuildInfo() {
  const theme = useTheme();
  const version = Constants.expoConfig?.version ?? '?';
  return (
    <Text selectable style={[styles.text, { color: theme.textSecondary }]}>
      Uniter {version} · {updateLabel()}
      {isPreview() ? ' · preview' : ''}
    </Text>
  );
}

const styles = StyleSheet.create({
  text: { fontFamily: fonts.regular, fontSize: 11, textAlign: 'center', marginTop: 4 },
});
