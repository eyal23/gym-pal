import { useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { Chip } from '@/components/ui';
import { useQuery } from '@/lib/db';
import { ago } from '@/lib/format';
import { EQUIPMENT_LABEL, groupOf, MUSCLE_GROUPS, MUSCLE_LABEL } from '@/lib/muscles';
import { C, R, S, T, sheet } from '@/lib/theme';

export type ExerciseItem = {
  id: string;
  name: string;
  equipment: string;
  primary_muscle: string;
  user_id: string | null;
  created_by: string;
  last_done: string | null;
  times: number;
};

export function ExerciseList({
  selected,
  exclude,
  onPress,
  header,
  bottomPad = 120,
  emptyText = 'No exercises match.',
}: {
  selected?: Set<string>;
  /** Exercises to leave out of the list (e.g. ones a gym already has). */
  exclude?: Set<string>;
  emptyText?: string;
  onPress: (e: ExerciseItem) => void;
  header?: React.ReactNode;
  bottomPad?: number;
}) {
  const [q, setQ] = useState('');
  const [group, setGroup] = useState<string | null>(null);
  const [sort, setSort] = useState<'recent' | 'az'>('recent');

  const { data } = useQuery(async (db) =>
    db.getAllAsync<ExerciseItem>(
      `SELECT e.id, e.name, e.equipment, e.primary_muscle, e.user_id, e.created_by,
              max(w.started_at) AS last_done, count(DISTINCT w.id) AS times
       FROM exercises e
       LEFT JOIN workout_exercises we ON we.exercise_id = e.id AND we.deleted_at IS NULL
       LEFT JOIN workouts w ON w.id = we.workout_id AND w.deleted_at IS NULL AND w.finished_at IS NOT NULL
       WHERE e.deleted_at IS NULL AND e.archived = 0
       GROUP BY e.id`
    )
  );

  const list = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    let xs = (data ?? []).filter((e) => {
      if (exclude?.has(e.id)) return false;
      if (group && groupOf(e.primary_muscle) !== group) return false;
      const hay = `${e.name} ${MUSCLE_LABEL[e.primary_muscle] ?? ''} ${e.equipment}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    xs = [...xs].sort((a, b) =>
      sort === 'az' ? a.name.localeCompare(b.name) : (b.last_done ?? '').localeCompare(a.last_done ?? '') || a.name.localeCompare(b.name)
    );
    return xs;
  }, [data, q, group, sort, exclude]);

  return (
    <View style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: S.lg, gap: S.md, paddingBottom: S.sm }}>
        {header}
        <View style={styles.search}>
          <Icon name="search" size={16} color={C.textFaint} />
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder="Search exercises"
            placeholderTextColor={C.textFaint}
            style={styles.searchInput}
            autoCorrect={false}
            clearButtonMode="while-editing"
          />
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          <Chip label={sort === 'recent' ? 'Recent first' : 'A–Z'} icon="swap" onPress={() => setSort(sort === 'recent' ? 'az' : 'recent')} />
          <Chip label="All" active={!group} onPress={() => setGroup(null)} />
          {MUSCLE_GROUPS.map((g) => (
            <Chip key={g.key} label={g.label} active={group === g.key} onPress={() => setGroup(group === g.key ? null : g.key)} />
          ))}
        </ScrollView>
      </View>
      <FlatList
        data={list}
        keyExtractor={(e) => e.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: bottomPad }}
        initialNumToRender={20}
        renderItem={({ item: e }) => {
          const on = selected?.has(e.id);
          return (
            <Pressable onPress={() => onPress(e)} style={({ pressed }) => [styles.item, pressed && { backgroundColor: C.surface }, on && { backgroundColor: C.voltSoft }]}>
              <View style={[styles.avatar, on && { backgroundColor: C.volt }]}>
                {on ? <Icon name="check" size={16} color={C.voltInk} /> : <Text style={styles.avatarText}>{e.name.slice(0, 1)}</Text>}
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={T.body} numberOfLines={1}>
                  {e.name}
                </Text>
                <Text style={T.small} numberOfLines={1}>
                  {MUSCLE_LABEL[e.primary_muscle]} · {EQUIPMENT_LABEL[e.equipment] ?? e.equipment}
                  {e.user_id ? (e.created_by === 'claude' ? ' · added by Claude' : ' · custom') : ''}
                </Text>
              </View>
              {e.times ? (
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={[T.small, { color: C.textDim }]}>{ago(e.last_done)}</Text>
                  <Text style={[T.small, { color: C.textFaint }]}>{e.times}×</Text>
                </View>
              ) : null}
            </Pressable>
          );
        }}
        ListEmptyComponent={
          data ? (
            <Text style={[T.dim, { textAlign: 'center', padding: S.xl }]}>{emptyText}</Text>
          ) : undefined
        }
      />
    </View>
  );
}

const styles = sheet(() => ({
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.surface, borderRadius: R.md, paddingHorizontal: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: C.border },
  searchInput: { flex: 1, color: C.text, fontSize: 16, paddingVertical: 11 },
  item: { flexDirection: 'row', alignItems: 'center', gap: S.md, paddingVertical: 10, paddingHorizontal: S.lg },
  avatar: { width: 38, height: 38, borderRadius: 19, backgroundColor: C.surface2, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: C.textDim, fontWeight: '800', fontSize: 15 },
}));
