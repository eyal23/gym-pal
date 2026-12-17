// Bring-your-own Claude key: a short guide, a paste box that checks the key, and key status.
import * as WebBrowser from 'expo-web-browser';
import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { Button, Card, ClaudeBadge, Confirm, Field, Row } from '@/components/ui';
import { BILLING_URL, ClaudeError, deleteClaudeKey, KEYS_URL, saveClaudeKey, setKeyStatus, useClaudeKey } from '@/lib/claude';
import { C, R, S, T, sheet } from '@/lib/theme';

const STEPS = [
  { title: 'Open the Claude Console', body: 'Sign in, or make a free account. It is separate from the Claude chat app.' },
  { title: 'Add a little credit', body: 'Under Billing, add a small amount, for example $5. Each generated workout costs a few cents.' },
  { title: 'Create a key', body: 'Under API keys, tap "Create key", name it "Gym Pal" and copy it. It starts with sk-ant-.' },
  { title: 'Paste it below', body: 'Gym Pal checks it with Anthropic and stores it encrypted on the server. It never stays on this phone.' },
];

export default function ClaudeKeyScreen() {
  const { last4, loading, offline } = useClaudeKey();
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
      const r = await saveClaudeKey(key.trim());
      setKeyStatus(r.last4);
      setKey('');
      setSaved(true);
      setReplacing(false);
    } catch (e) {
      setError(e instanceof ClaudeError ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const showForm = !last4 || replacing;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: S.lg, gap: S.lg, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
      <View style={{ gap: S.sm }}>
        <ClaudeBadge label="Your own Claude" />
        <Text style={T.title}>Connect Claude</Text>
        <Text style={T.dim}>
          "Generate workout" uses Claude with your own Anthropic API key, so it runs on your account and you only pay for what you use.
        </Text>
      </View>

      {last4 ? (
        <Card style={saved ? { borderColor: C.volt, borderWidth: 1 } : undefined}>
          <Row>
            <Icon name="check" size={18} color={C.volt} />
            <View style={{ flex: 1 }}>
              <Text style={T.body}>{saved ? 'Key checked and saved' : 'Claude is connected'}</Text>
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
            <Row>
              <Button title="Open API keys" icon="link" kind="secondary" onPress={() => WebBrowser.openBrowserAsync(KEYS_URL)} style={{ flex: 1 }} />
              <Button title="Billing" kind="ghost" onPress={() => WebBrowser.openBrowserAsync(BILLING_URL)} />
            </Row>
          </Card>

          <Card>
            <Field
              label="Your API key"
              value={key}
              onChangeText={(t) => (setKey(t), setError(null))}
              placeholder="sk-ant-…"
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              textContentType="password"
            />
            {error ? <Text style={[T.small, { color: C.danger }]}>{error}</Text> : null}
            {offline ? <Text style={[T.small, { color: C.warmup }]}>You seem to be offline. Connect to check and save the key.</Text> : null}
            <Button title={busy ? 'Checking with Anthropic…' : 'Check and save'} kind="claude" onPress={save} loading={busy} disabled={!key.trim().startsWith('sk-ant-') || busy} />
            {replacing ? <Button title="Cancel" kind="ghost" small onPress={() => setReplacing(false)} /> : null}
          </Card>
        </>
      ) : null}

      {loading ? <Text style={T.small}>Checking your key…</Text> : null}

      <Text style={[T.small, { color: C.textFaint }]}>
        Usage is billed by Anthropic to your account. You can see it, set a spending limit, or delete the key any time in the Console.
      </Text>

      <Confirm
        visible={confirmRemove}
        title="Remove your key?"
        body="Generate workout stops working until you add a key again. The key itself still exists in your Anthropic account; delete it there too if you're done with it."
        confirmLabel="Remove"
        destructive
        onCancel={() => setConfirmRemove(false)}
        onConfirm={async () => {
          setConfirmRemove(false);
          try {
            await deleteClaudeKey();
            setKeyStatus(null);
          } catch (e) {
            setError(e instanceof ClaudeError ? e.message : 'Could not remove the key.');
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
