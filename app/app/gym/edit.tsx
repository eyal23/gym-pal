import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { Button, Field } from '@/components/ui';
import { getDb } from '@/lib/db';
import { saveGym } from '@/lib/repo';
import { C, S, T } from '@/lib/theme';

export default function EditGym() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!id) return;
    getDb()
      .getFirstAsync<{ name: string }>('SELECT name FROM gyms WHERE id = ?', id)
      .then((g) => g && setName(g.name));
  }, [id]);

  async function save() {
    if (!name.trim()) return;
    setSaving(true);
    const gymId = await saveGym({ id, name: name.trim() });
    if (id) router.back();
    else router.replace(`/gym/${gymId}`);
  }

  return (
    <View style={{ flex: 1, backgroundColor: C.bg, padding: S.lg, gap: S.lg }}>
      <Field label="Gym name" value={name} onChangeText={setName} placeholder="e.g. Office, Home" autoFocus returnKeyType="done" onSubmitEditing={save} />
      {!id ? <Text style={T.small}>Next you can tick the exercises and machines it has.</Text> : null}
      <Button title={id ? 'Save' : 'Create gym'} onPress={save} disabled={!name.trim()} loading={saving} />
    </View>
  );
}
