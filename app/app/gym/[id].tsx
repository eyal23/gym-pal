import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';

import { ExerciseThumb } from '@/components/ExerciseThumb';
import { ActionSheet, Button, Card, Confirm, Divider, Empty, IconButton, ListItem, Row, Screen, SectionTitle } from '@/components/ui';
import { useQuery } from '@/lib/db';
import { EQUIPMENT_LABEL, groupOf, MUSCLE_GROUPS, MUSCLE_LABEL } from '@/lib/muscles';
import { deleteGym, removeGymExercise } from '@/lib/repo';
import { C, S, T } from '@/lib/theme';

type Item = { id: string; name: string; equipment: string; primary_muscle: string };

export default function GymDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [menu, setMenu] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const { data } = useQuery(
    async (db) => {
      const gym = await db.getFirstAsync<{ id: string; name: string }>('SELECT id, name FROM gyms WHERE id = ? AND deleted_at IS NULL', id);
      if (!gym) return null;
      const items = await db.getAllAsync<Item>(
        `SELECT e.id, e.name, e.equipment, e.primary_muscle FROM gym_exercises ge
         JOIN exercises e ON e.id = ge.exercise_id AND e.deleted_at IS NULL
         WHERE ge.gym_id = ? AND ge.deleted_at IS NULL
         GROUP BY e.id ORDER BY e.name`,
        id
      );
      return { gym, items };
    },
    [id]
  );

  const groups = useMemo(() => {
    const items = data?.items ?? [];
    return MUSCLE_GROUPS.map((g) => ({ ...g, items: items.filter((e) => groupOf(e.primary_muscle) === g.key) })).filter((g) => g.items.length);
  }, [data]);

  if (data === null)
    return (
      <Screen padTop={false}>
        <Empty icon="dumbbell" title="Gym not found" body="It may have been deleted." />
      </Screen>
    );
  if (!data) return <View style={{ flex: 1, backgroundColor: C.bg }} />;

  const { gym, items } = data;
  return (
    <Screen padTop={false} keepScroll={`gym-${id}`}>
      <Stack.Screen options={{ title: gym.name, headerRight: () => <IconButton name="more" color={C.volt} onPress={() => setMenu(true)} /> }} />
      <Card>
        <Text style={T.body}>
          {items.length} {items.length === 1 ? 'exercise' : 'exercises'} you can do here.
        </Text>
        <Text style={T.small}>Claude plans your sessions at this gym from this list.</Text>
        <Button title="Tick what else it has" icon="plus" onPress={() => router.push({ pathname: '/gym/add', params: { id } })} />
      </Card>

      {items.length === 0 ? <Empty icon="list" title="No exercises yet" body="Tick the machines and exercises this gym has." /> : null}

      {groups.map((g) => (
        <View key={g.key} style={{ gap: S.sm }}>
          <SectionTitle title={`${g.label} · ${g.items.length}`} />
          <Card style={{ padding: 0, gap: 0 }}>
            {g.items.map((e, i) => (
              <View key={e.id}>
                {i > 0 ? <Divider /> : null}
                <ListItem
                  left={<ExerciseThumb name={e.name} muscle={e.primary_muscle} size={40} />}
                  title={e.name}
                  subtitle={`${MUSCLE_LABEL[e.primary_muscle] ?? e.primary_muscle} · ${EQUIPMENT_LABEL[e.equipment] ?? e.equipment}`}
                  onPress={() => router.push(`/exercise/${e.id}`)}
                  right={
                    <Row>
                      <IconButton name="close" size={16} color={C.textFaint} onPress={() => removeGymExercise(gym.id, e.id)} />
                    </Row>
                  }
                />
              </View>
            ))}
          </Card>
        </View>
      ))}

      <ActionSheet
        visible={menu}
        title={gym.name}
        onClose={() => setMenu(false)}
        actions={[
          { label: 'Rename', icon: 'edit', onPress: () => router.push({ pathname: '/gym/edit', params: { id } }) },
          { label: 'Delete gym', icon: 'trash', destructive: true, onPress: () => setConfirmDelete(true) },
        ]}
      />
      <Confirm
        visible={confirmDelete}
        title={`Delete ${gym.name}?`}
        body="Only the gym and its list go. Your exercises and workouts stay."
        confirmLabel="Delete"
        destructive
        onCancel={() => setConfirmDelete(false)}
        onConfirm={async () => {
          setConfirmDelete(false);
          await deleteGym(gym.id);
          router.back();
        }}
      />
    </Screen>
  );
}
