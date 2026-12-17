import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { router, Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, ScrollView, Text, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { Button, Card, Chip, Row } from '@/components/ui';
import { shortDate } from '@/lib/format';
import { applyImport, parseExport, planImport, strongHasUnit, type ImportPlan, type Source } from '@/lib/importers';
import { syncNow } from '@/lib/sync';
import { C, R, S, T, sheet } from '@/lib/theme';

const STEPS: Record<Source, string[]> = {
  strong: ['Open Strong and go to the Profile tab.', 'Tap the gear (Settings), then "Export Strong Data".', 'Save the .csv file to Files, or share it to this phone.', 'Come back here and tap "Choose file".'],
  hevy: ['Open Hevy and go to Profile.', 'Tap the gear, then "Export & Import Data".', 'Tap "Export Data", then "Export Workouts", and save the .csv to Files.', 'Come back here and tap "Choose file".'],
};

async function readPicked(asset: DocumentPicker.DocumentPickerAsset): Promise<string> {
  if (Platform.OS === 'web') {
    if (asset.file) return asset.file.text();
    return (await fetch(asset.uri)).text();
  }
  return new File(asset.uri).text();
}

export default function ImportScreen() {
  const [source, setSource] = useState<Source>('strong');
  const [text, setText] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [unit, setUnit] = useState<'kg' | 'lbs'>('kg');
  const [needsUnit, setNeedsUnit] = useState(false);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [finished, setFinished] = useState<number | null>(null);

  useEffect(() => {
    if (!text) return;
    try {
      const parsed = parseExport(text, unit);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- copies loaded data into editable form state
      setSource(parsed.source);
      setNeedsUnit(parsed.source === 'strong' && !strongHasUnit(text));
      planImport(parsed).then(setPlan);
      setError(null);
    } catch (e) {
      setPlan(null);
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [text, unit]);

  async function choose() {
    setError(null);
    const res = await DocumentPicker.getDocumentAsync({ type: ['text/csv', 'text/comma-separated-values', 'text/plain', 'public.comma-separated-values-text', '*/*'], copyToCacheDirectory: true });
    if (res.canceled || !res.assets?.[0]) return;
    try {
      setFileName(res.assets[0].name);
      setText(await readPicked(res.assets[0]));
    } catch (e) {
      setError(`Couldn't read the file: ${e instanceof Error ? e.message : e}`);
    }
  }

  async function run() {
    if (!plan) return;
    setProgress({ done: 0, total: plan.fresh.length });
    await applyImport(plan, (done, total) => setProgress({ done, total }));
    setFinished(plan.fresh.length);
    setProgress(null);
    syncNow();
  }

  return (
    <>
      <Stack.Screen options={{ title: 'Import history' }} />
      <ScrollView style={{ backgroundColor: C.bg }} contentContainerStyle={{ padding: S.lg, gap: S.lg, paddingBottom: 80 }}>
        {finished != null ? (
          <Card style={{ alignItems: 'center', paddingVertical: S.xl }}>
            <View style={styles.done}>
              <Icon name="check" size={28} color={C.voltInk} />
            </View>
            <Text style={T.title}>Imported {finished} {finished === 1 ? 'workout' : 'workouts'}</Text>
            <Text style={[T.dim, { textAlign: 'center' }]}>
              They're in your history and stats now, and upload in the background.
              {plan?.newExercises.length ? ` Set the muscles of the ${plan.newExercises.length} new exercises so weekly sets count right.` : ''}
            </Text>
            <Button title="See history" onPress={() => router.replace('/history')} style={{ alignSelf: 'stretch', marginTop: S.md }} />
          </Card>
        ) : (
          <>
            <Text style={T.dim}>Bring your past workouts over from another app. Nothing is changed in the other app.</Text>
            <Row gap={6}>
              <Chip label="Strong" active={source === 'strong'} onPress={() => setSource('strong')} />
              <Chip label="Hevy" active={source === 'hevy'} onPress={() => setSource('hevy')} />
            </Row>
            <Card>
              <Text style={T.heading}>Export from {source === 'strong' ? 'Strong' : 'Hevy'}</Text>
              {STEPS[source].map((s, i) => (
                <Row key={i} gap={S.md} style={{ alignItems: 'flex-start' }}>
                  <View style={styles.step}>
                    <Text style={styles.stepNum}>{i + 1}</Text>
                  </View>
                  <Text style={[T.body, { flex: 1, lineHeight: 22 }]}>{s}</Text>
                </Row>
              ))}
              <Text style={[T.small, { color: C.textFaint }]}>Menu names can shift a little between app versions.</Text>
            </Card>
            <Button title={fileName ? 'Choose another file' : 'Choose file'} kind={plan ? 'secondary' : 'primary'} icon="note" onPress={choose} />
            {error ? <Text style={{ color: C.danger }}>{error}</Text> : null}

            {plan ? (
              <Card>
                <Text style={T.label}>{fileName}</Text>
                <Text style={T.title}>
                  {plan.fresh.length} {plan.fresh.length === 1 ? 'workout' : 'workouts'} to import
                </Text>
                {plan.first && plan.last ? (
                  <Text style={T.dim}>
                    {shortDate(plan.first)} to {shortDate(plan.last)} · {plan.sets.toLocaleString('en-US')} {plan.sets === 1 ? 'set' : 'sets'} · from {plan.parsed.source === 'strong' ? 'Strong' : 'Hevy'}
                  </Text>
                ) : null}
                {plan.alreadyImported ? <Text style={T.dim}>{plan.alreadyImported} already in Gym Pal, skipped.</Text> : null}
                {needsUnit ? (
                  <View style={{ gap: 6 }}>
                    <Text style={T.label}>Weights in this file are in</Text>
                    <Row gap={6}>
                      <Chip label="kg" active={unit === 'kg'} onPress={() => setUnit('kg')} />
                      <Chip label="lbs (convert to kg)" active={unit === 'lbs'} onPress={() => setUnit('lbs')} />
                    </Row>
                  </View>
                ) : null}
                {plan.newExercises.length ? (
                  <View style={styles.newEx}>
                    <Text style={[T.small, { color: C.warn, fontWeight: '700' }]}>
                      {plan.newExercises.length} exercises aren't in the library yet and will be added:
                    </Text>
                    <Text style={T.small}>{plan.newExercises.join(', ')}</Text>
                  </View>
                ) : null}
                {progress ? (
                  <View style={{ gap: 6 }}>
                    <View style={styles.track}>
                      <View style={[styles.fill, { width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }]} />
                    </View>
                    <Text style={T.small}>
                      {progress.done} of {progress.total}…
                    </Text>
                  </View>
                ) : (
                  <Button title={plan.fresh.length ? `Import ${plan.fresh.length} ${plan.fresh.length === 1 ? 'workout' : 'workouts'}` : 'Nothing new to import'} onPress={run} disabled={!plan.fresh.length} />
                )}
              </Card>
            ) : null}
          </>
        )}
      </ScrollView>
    </>
  );
}

const styles = sheet(() => ({
  step: { width: 24, height: 24, borderRadius: 12, backgroundColor: C.surface3, alignItems: 'center', justifyContent: 'center', marginTop: -1 },
  stepNum: { color: C.text, fontWeight: '800', fontSize: 12 },
  newEx: { backgroundColor: C.warmupSoft, borderRadius: R.sm, padding: S.md, gap: 4 },
  track: { height: 6, borderRadius: 3, backgroundColor: C.surface3, overflow: 'hidden' },
  fill: { height: 6, backgroundColor: C.volt },
  done: { width: 60, height: 60, borderRadius: 30, backgroundColor: C.volt, alignItems: 'center', justifyContent: 'center', marginBottom: S.sm },
}));
