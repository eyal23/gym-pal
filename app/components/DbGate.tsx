// Opens the phone's local database. On the web, only one tab can hold the database file. A newly
// opened tab asks older ones to step aside (web/register-sw.js), and it can take a moment for
// them to let go, so a failed open is retried for a few seconds before showing a message.
// Without this the new tab crashed with "The object is in an invalid state" (Safari).
import { SQLiteProvider } from 'expo-sqlite';
import { type ReactNode, useCallback, useState } from 'react';
import { Text, View } from 'react-native';

import { Button } from '@/components/ui';
import { initDb } from '@/lib/db';
import { C, S, T } from '@/lib/theme';

const MAX_TRIES = 20; // about 6 seconds

export function DbGate({ name, children }: { name: string; children: ReactNode }) {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);

  const onError = useCallback(
    () =>
      // Called during render; react after it.
      setTimeout(() => {
        if (attempt < MAX_TRIES) setAttempt((a) => a + 1);
        else setFailed(true);
      }, 300),
    [attempt]
  );

  if (failed) {
    return (
      <View style={{ flex: 1, backgroundColor: C.bg, justifyContent: 'center', padding: S.xl, gap: S.lg }}>
        <Text style={T.title}>Couldn't open your data</Text>
        <Text style={T.dim}>Gym Pal may be open in another tab. Close the other tab, then try again.</Text>
        <Button
          title="Try again"
          onPress={() => {
            setFailed(false);
            setAttempt((a) => a + 1);
          }}
        />
      </View>
    );
  }

  return (
    <SQLiteProvider key={attempt} databaseName={name} onInit={initDb} onError={onError}>
      {children}
    </SQLiteProvider>
  );
}
