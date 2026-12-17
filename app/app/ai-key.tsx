// Bring-your-own free Gemini key: a short guide, a paste box that checks the key, and key status.
import * as WebBrowser from 'expo-web-browser';
import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { Button, Card, ClaudeBadge, Confirm, Field, Row } from '@/components/ui';
import { AiError, deleteAiKey, KEYS_URL, saveAiKey, setKeyStatus, useAiKey } from '@/lib/ai';
import { C, R, S, T, sheet } from '@/lib/theme';

const STEPS = [
  { title: 'Open Google AI Studio', body: 'Sign in with any Google account. It is free and needs no card.' },
  { title: 'Create a key', body: 'Tap "Create API key". If it asks, let it make a new project. The key starts with AIza.' },
  { title: 'Copy it', body: 'Tap the copy button next to the key.' },
  { title: 'Paste it below', body: 'Gym Pal checks it with Google and stores it encrypted on the server. It never stays on this phone.' },
];

export default function AiKeyScreen() {
  const { last4, loading, offline } = useAiKey();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const r = await saveAiKey(key.trim());
      setKeyStatus(r.last4);
      setKey('');
      setSaved(true);
      setReplacing(false);
    } catch (e) {
      setError(e instanceof AiError ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const showForm = !last4 || replacing;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: S.lg, gap: S.lg, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
      <View style={{ gap: S.sm }}>
        <ClaudeBadge label="Free with Gemini" />
        <Text style={T.title}>Connect Gemini</Text>
        <Text style={T.dim}>
          "Generate workout" uses Google's Gemini with your own free key. Takes about a minute to set up, no payment needed.
        </Text>
      </View>

      {last4 ? (
        <Card style={saved ? { borderColor: C.volt, borderWidth: 1 } : undefined}>
          <Row>
            <Icon name="check" size={18} color={C.volt} />
            <View style={{ flex: 1 }}>
              <Text style={T.body}>{saved ? 'Key checked and saved' : 'Gemini is connected'}</Text>
              <Text style={[T.small, T.num]}>Key ending in …{last4}</Text>
            </View>
          </Row>
          {saved ? <Button title="Generate a workout" kind="claude" icon="sparkles" onPress={() => router.replace('/generate')} /> : null}
          {!replacing ? (
            <Row>
              <Button title="Replace key" kind="secondary" small onPress={() => (setReplacing(true), setSaved(false))} style={{ flex: 1 }} />
              <Button title="Remove" kind="ghost" small onPress={() => setConfirmRemove(true)} style={{ flex: 1 }} />
            </Row>
          ) : null}
        </Card>
      ) : null}

      {showForm ? (
        <>
          <Card style={{ gap: S.md }}>
            {STEPS.map((s, i) => (
              <Row key={i} gap={S.md} style={{ alignItems: 'flex-start' }}>
                <View style={styles.num}>
                  <Text style={styles.numText}>{i + 1}</Text>
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={T.body}>{s.title}</Text>
                  <Text style={T.small}>{s.body}</Text>
                </View>
              </Row>
            ))}
            <Button title="Open Google AI Studio" icon="link" kind="secondary" onPress={() => WebBrowser.openBrowserAsync(KEYS_URL)} />
          </Card>

          <Card>
            <Field
              label="Your API key"
              value={key}
              onChangeText={(t) => (setKey(t), setError(null))}
              placeholder="AIza…"
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              textContentType="password"
            />
            {error ? <Text style={[T.small, { color: C.danger }]}>{error}</Text> : null}
            {offline ? <Text style={[T.small, { color: C.warmup }]}>You seem to be offline. Connect to check and save the key.</Text> : null}
            <Button title={busy ? 'Checking with Google…' : 'Check and save'} kind="claude" onPress={save} loading={busy} disabled={!key.trim().startsWith('AIza') || busy} />
            {replacing ? <Button title="Cancel" kind="ghost" small onPress={() => setReplacing(false)} /> : null}
          </Card>
        </>
      ) : null}

      {loading ? <Text style={T.small}>Checking your key…</Text> : null}

      <Text style={[T.small, { color: C.textFaint }]}>
        Free keys have daily limits, which is plenty for a few workouts a day. On the free tier Google may use what's sent to improve its products. You can delete the key any time in AI Studio.
      </Text>

      <Confirm
        visible={confirmRemove}
        title="Remove your key?"
        body="Generate workout stops working until you add a key again. The key itself still exists in Google AI Studio; delete it there too if you're done with it."
        confirmLabel="Remove"
        destructive
        onCancel={() => setConfirmRemove(false)}
        onConfirm={async () => {
          setConfirmRemove(false);
          try {
            await deleteAiKey();
            setKeyStatus(null);
          } catch (e) {
            setError(e instanceof AiError ? e.message : 'Could not remove the key.');
          }
        }}
      />
    </ScrollView>
  );
}

const styles = sheet(() => ({
  num: { width: 26, height: 26, borderRadius: R.pill, backgroundColor: C.claudeSoft, alignItems: 'center', justifyContent: 'center' },
  numText: { color: C.claude, fontWeight: '800', fontSize: 13 },
}));
