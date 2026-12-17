import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Switch, Text, View } from 'react-native';

import { Chip, Field, Row } from '@/components/ui';
import { getDb } from '@/lib/db';
import { parseNum } from '@/lib/format';
import { EQUIPMENT_LABEL, MUSCLE_LABEL, MUSCLES, TRACKING_LABEL } from '@/lib/muscles';
import { saveExercise, type ExerciseRow } from '@/lib/repo';
import { C, S, T } from '@/lib/theme';

export default function EditExercise() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [name, setName] = useState('');
  const [equipment, setEquipment] = useState('barbell');
  const [primary, setPrimary] = useState('chest');
  const [secondary, setSecondary] = useState<string[]>([]);
  const [tracking, setTracking] = useState('weight_reps');
  const [usesBw, setUsesBw] = useState(false);
  const [rest, setRest] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    getDb()
      .getFirstAsync<ExerciseRow>('SELECT * FROM exercises WHERE id = ?', id)
      .then((e) => {
        if (!e) return;
        setName(e.name);
        setEquipment(e.equipment);
        setPrimary(e.primary_muscle);
        setSecondary(e.secondary_muscles ? JSON.parse(e.secondary_muscles) : []);
        setTracking(e.tracking_type);
        setUsesBw(!!e.uses_bodyweight);
        setRest(e.default_rest_seconds != null ? String(e.default_rest_seconds) : '');
        setNotes(e.notes ?? '');
      });
  }, [id]);

  async function save() {
    const n = name.trim();
    if (!n) return setError('Give it a name.');
    const clash = await getDb().getFirstAsync<{ id: string }>(
      'SELECT id FROM exercises WHERE lower(name) = lower(?) AND deleted_at IS NULL AND id <> ?',
      n,
      id ?? ''
    );
    if (clash) return setError('An exercise with that name already exists.');
    await saveExercise({
      id,
      name: n,
      equipment,
      primary_muscle: primary,
      secondary_muscles: secondary.filter((m) => m !== primary),
      tracking_type: tracking,
      uses_bodyweight: usesBw,
      default_rest_seconds: parseNum(rest),
      notes: notes.trim() || null,
    });
    router.back();
  }

  return (
    <>
      <Stack.Screen
        options={{
          title: id ? 'Edit exercise' : 'New exercise',
          headerRight: () => (
            <Pressable onPress={save} hitSlop={10}>
              <Text style={{ color: C.volt, fontSize: 16, fontWeight: '700' }}>Save</Text>
            </Pressable>
          ),
        }}
      />
      <ScrollView style={{ backgroundColor: C.bg }} contentContainerStyle={{ padding: S.lg, gap: S.xl, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
        <Field label="Name" value={name} onChangeText={setName} placeholder="e.g. Landmine Press" autoFocus={!id} />
        {error ? <Text style={{ color: C.danger }}>{error}</Text> : null}
        <Pick label="Equipment" options={Object.keys(EQUIPMENT_LABEL)} labels={EQUIPMENT_LABEL} value={[equipment]} onPress={setEquipment} />
        <Pick label="Main muscle" options={MUSCLES} labels={MUSCLE_LABEL} value={[primary]} onPress={setPrimary} />
        <Pick
          label="Also works (counts as half a set)"
          options={MUSCLES.filter((m) => m !== primary)}
          labels={MUSCLE_LABEL}
          value={secondary}
          onPress={(m) => setSecondary((s) => (s.includes(m) ? s.filter((x) => x !== m) : [...s, m]))}
        />
        <Pick label="What you log" options={Object.keys(TRACKING_LABEL)} labels={TRACKING_LABEL} value={[tracking]} onPress={setTracking} />
        <Row style={{ justifyContent: 'space-between' }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={T.body}>Body weight counts toward the load</Text>
            <Text style={T.small}>For dips, pull-ups and similar. Log added weight, or negative for assistance.</Text>
          </View>
          <Switch value={usesBw} onValueChange={setUsesBw} trackColor={{ true: C.volt, false: C.surface3 }} thumbColor="#fff" />
        </Row>
        <Field label="Default rest (seconds)" value={rest} onChangeText={setRest} keyboardType="number-pad" placeholder="Uses your default" />
        <Field label="Notes" value={notes} onChangeText={setNotes} multiline placeholder="Setup, cues…" />
      </ScrollView>
    </>
  );
}

function Pick({ label, options, labels, value, onPress }: { label: string; options: string[]; labels: Record<string, string>; value: string[]; onPress: (v: string) => void }) {
  return (
    <View style={{ gap: S.sm }}>
      <Text style={T.label}>{label}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {options.map((o) => (
          <Chip key={o} label={labels[o] ?? o} active={value.includes(o)} onPress={() => onPress(o)} />
        ))}
      </View>
    </View>
  );
}
