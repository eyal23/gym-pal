// "Generate workout": Claude plans the next session from the user's history.
// Default needs no input; an optional note adds what they want today. No chat.
import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { Button, Card, Chip, ClaudeBadge, Field, Row } from '@/components/ui';
import { ClaudeError, generateWorkout, useClaudeKey } from '@/lib/claude';
import { localDate } from '@/lib/format';
import { syncNow } from '@/lib/sync';
import { C, R, S, T, sheet } from '@/lib/theme';

const IDEAS = ['Only 40 minutes today', 'Go heavy', 'Gym is busy, no barbells', 'Shoulder is sore, go easy on pressing', 'Focus on arms'];

export default function GenerateScreen() {
  const { last4, loading } = useClaudeKey();
  const [note, setNote] = useState('');
  const [when, setWhen] = useState<'today' | 'tomorrow'>('today');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; code?: string } | null>(null);

  async function go() {
    setBusy(true);
    setError(null);
    const d = new Date();
    if (when === 'tomorrow') d.setDate(d.getDate() + 1);
    try {
      const r = await generateWorkout(note.trim(), localDate(d));
      await syncNow();
      router.replace(`/plan/${r.planned_session_id}`);
    } catch (e) {
      setError(e instanceof ClaudeError ? { message: e.message, code: e.code } : { message: 'Something went wrong. Try again.' });
      setBusy(false);
    }
  }

  const addIdea = (i: string) => setNote((n) => (n.trim() ? `${n.trim().replace(/[.,]$/, '')}. ${i}` : i));

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: S.lg, gap: S.lg, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
      <View style={{ gap: S.sm }}>
        <ClaudeBadge label="Claude" />
        <Text style={T.title}>Generate workout</Text>
        <Text style={T.dim}>
          Claude looks at your last 8 weeks, your records and the muscles you've trained this week, then plans your next session with targets for every set.
        </Text>
      </View>

      {!loading && !last4 ? (
        <Card onPress={() => router.push('/claude-key')} style={styles.banner}>
          <Row gap={S.md}>
            <View style={styles.bannerIcon}>
              <Icon name="sparkles" size={18} color={C.claude} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={T.body}>Connect your Claude first</Text>
              <Text style={T.small}>Takes about 2 minutes. You use your own Anthropic key, so it's billed to you, a few cents per workout.</Text>
            </View>
            <Icon name="right" size={14} color={C.textFaint} />
          </Row>
        </Card>
      ) : null}

      <Card>
        <Text style={T.label}>For</Text>
        <Row gap={6}>
          <Chip label="Today" active={when === 'today'} onPress={() => setWhen('today')} />
          <Chip label="Tomorrow" active={when === 'tomorrow'} onPress={() => setWhen('tomorrow')} />
        </Row>
        <Field
          label="Anything for this one? (optional)"
          value={note}
          onChangeText={setNote}
          placeholder="Leave empty and Claude picks what's next"
          multiline
          maxLength={1000}
        />
        <View style={styles.ideas}>
          {IDEAS.map((i) => (
            <Chip key={i} label={i} onPress={() => addIdea(i)} icon="plus" />
          ))}
        </View>
      </Card>

      {error ? (
        <Card style={{ borderColor: C.danger, borderWidth: 1 }}>
          <Text style={[T.body, { color: C.danger }]}>{error.message}</Text>
          {error.code === 'no_key' || error.code === 'bad_key' ? (
            <Button title="Set up Claude key" kind="secondary" small onPress={() => router.push('/claude-key')} />
          ) : null}
        </Card>
      ) : null}

      <Button
        title={busy ? 'Claude is planning…' : 'Generate'}
        kind="claude"
        icon="sparkles"
        onPress={go}
        loading={busy}
        disabled={busy || !last4}
      />
      {busy ? <Text style={[T.small, { textAlign: 'center' }]}>This usually takes 20 to 60 seconds.</Text> : null}
      <Text style={[T.small, { color: C.textFaint }]}>
        The plan shows up on Today, like any planned session. You can edit it, skip it, or generate another.
      </Text>
    </ScrollView>
  );
}

const styles = sheet(() => ({
  banner: { borderColor: C.claude, borderWidth: 1, backgroundColor: C.claudeSoft },
  bannerIcon: { width: 36, height: 36, borderRadius: R.pill, backgroundColor: C.surface2, alignItems: 'center', justifyContent: 'center' },
  ideas: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
}));
