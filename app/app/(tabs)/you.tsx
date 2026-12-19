import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { ThemeBlurb, ThemePicker } from '@/components/ThemePicker';
import { ActionSheet, Button, Card, Confirm, Divider, Field, ListItem, Row, Screen, SectionTitle } from '@/components/ui';
import { dirtyCount, useDbVersion, useQuery, wipeLocal } from '@/lib/db';
import { isDemo } from '@/lib/demo';
import { ago, clock, timeOfDay } from '@/lib/format';
import {
  clearGoogleHealthNotice,
  connectGoogleHealth,
  disconnectGoogleHealth,
  refreshGoogleHealth,
  sendToGoogleHealth,
  useGoogleHealth,
} from '@/lib/googleHealth';
import { saveProfile } from '@/lib/repo';
import { updateSettings, useSettings } from '@/lib/settings';
import { supabase } from '@/lib/supabase';
import { syncNow, useSyncState } from '@/lib/sync';
import { C, R, S, T } from '@/lib/theme';
import { useSession } from '@/lib/useSession';

const REST = [60, 90, 120, 150, 180, 240];
const LENGTHS = [30, 45, 60, 75, 90, 120];

export default function You() {
  const { session } = useSession();
  const settings = useSettings();
  const sync = useSyncState();
  const v = useDbVersion();
  const [pending, setPending] = useState(0);
  const [restOpen, setRestOpen] = useState(false);
  const [signOut, setSignOut] = useState(false);
  const [unlinkGoogle, setUnlinkGoogle] = useState(false);
  const gh = useGoogleHealth();

  useEffect(() => {
    if (!isDemo) refreshGoogleHealth();
    return clearGoogleHealthNotice;
  }, []);

  useEffect(() => {
    dirtyCount().then(setPending);
  }, [v, sync.status]);

  const { data: profile } = useQuery(async (db) =>
    db.getFirstAsync<{
      goal: string;
      days_per_week: number | null;
      preferred_split: string | null;
      notes_for_claude: string | null;
      session_minutes: number | null;
    }>('SELECT goal, days_per_week, preferred_split, notes_for_claude, session_minutes FROM profile WHERE deleted_at IS NULL LIMIT 1')
  );
  const { data: gyms } = useQuery(async (db) =>
    db.getAllAsync<{ id: string; name: string; n: number }>(
      `SELECT g.id, g.name, count(DISTINCT ge.exercise_id) AS n FROM gyms g
       LEFT JOIN gym_exercises ge ON ge.gym_id = g.id AND ge.deleted_at IS NULL
       WHERE g.deleted_at IS NULL GROUP BY g.id ORDER BY g.sort_order, g.name`
    )
  );
  const [goal, setGoal] = useState('');
  const [days, setDays] = useState<number | null>(null);
  const [minutes, setMinutes] = useState<number | null>(null);
  const [split, setSplit] = useState('');
  const [notes, setNotes] = useState('');
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (profile === undefined || dirty) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- copies loaded data into editable form state
    setGoal(profile?.goal ?? 'strength');
    setDays(profile?.days_per_week ?? null);
    setMinutes(profile?.session_minutes ?? null);
    setSplit(profile?.preferred_split ?? '');
    setNotes(profile?.notes_for_claude ?? '');
  }, [profile]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    await saveProfile({
      goal: goal.trim() || 'strength',
      days_per_week: days,
      session_minutes: minutes,
      preferred_split: split.trim() || null,
      notes_for_claude: notes.trim() || null,
    });
    setDirty(false);
  }

  const syncLabel =
    sync.status === 'syncing'
      ? 'Syncing…'
      : sync.status === 'offline'
        ? 'Offline. Changes are saved on the phone.'
        : sync.status === 'error'
          ? 'Sync problem'
          : sync.lastSyncedAt
            ? `Synced ${ago(sync.lastSyncedAt)} at ${timeOfDay(sync.lastSyncedAt)}`
            : 'Not synced yet';

  return (
    <Screen keepScroll="you" title="You" subtitle={session?.user.email ?? ''}>
      <SectionTitle title="Your training" />
      <Card>
        <Text style={T.dim}>Claude reads this when planning your sessions.</Text>
        <Field label="Goal" value={goal} onChangeText={(t) => (setGoal(t), setDirty(true))} placeholder="strength" />
        <View style={{ gap: 6 }}>
          <Text style={T.label}>Days per week</Text>
          <Row gap={6}>
            {[2, 3, 4, 5, 6].map((d) => (
              <Pressable
                key={d}
                onPress={() => (setDays(days === d ? null : d), setDirty(true))}
                style={{ flex: 1, height: 44, borderRadius: R.md, alignItems: 'center', justifyContent: 'center', backgroundColor: days === d ? C.volt : C.surface2 }}>
                <Text style={{ color: days === d ? C.voltInk : C.text, fontWeight: '800', fontSize: 16 }}>{d}</Text>
              </Pressable>
            ))}
          </Row>
        </View>
        <View style={{ gap: 6 }}>
          <Text style={T.label}>Workout length</Text>
          <Row gap={6}>
            {LENGTHS.map((m) => (
              <Pressable
                key={m}
                onPress={() => (setMinutes(minutes === m ? null : m), setDirty(true))}
                style={{ flex: 1, height: 44, borderRadius: R.md, alignItems: 'center', justifyContent: 'center', backgroundColor: minutes === m ? C.volt : C.surface2 }}>
                <Text style={{ color: minutes === m ? C.voltInk : C.text, fontWeight: '800', fontSize: 15 }}>{m}</Text>
              </Pressable>
            ))}
          </Row>
          <Text style={T.small}>
            {minutes ? `Planned sessions fit about ${minutes} minutes, warm-ups and rests included.` : 'Minutes per session. Not set: Claude goes by how long your recent sessions took.'}
          </Text>
        </View>
        <Field label="Preferred split" value={split} onChangeText={(t) => (setSplit(t), setDirty(true))} placeholder="e.g. full body, upper/lower" />
        <Field
          label="Notes for planning"
          value={notes}
          onChangeText={(t) => (setNotes(t), setDirty(true))}
          placeholder="Injuries, equipment you don't have, what you enjoy…"
          multiline
        />
        <Button title={dirty ? 'Save' : 'Saved'} kind={dirty ? 'primary' : 'secondary'} onPress={save} disabled={!dirty} />
      </Card>

      <SectionTitle title="Gyms" />
      <Card style={{ padding: 0, gap: 0 }}>
        {(gyms ?? []).map((g, i) => (
          <View key={g.id}>
            {i > 0 ? <Divider /> : null}
            <ListItem
              title={g.name}
              subtitle={`${g.n} ${g.n === 1 ? 'exercise' : 'exercises'}`}
              left={<Icon name="dumbbell" size={18} color={C.textDim} />}
              onPress={() => router.push(`/gym/${g.id}`)}
            />
          </View>
        ))}
        {gyms?.length ? <Divider /> : null}
        <ListItem title="Add a gym" left={<Icon name="plus" size={18} color={C.volt} />} onPress={() => router.push('/gym/edit')} />
      </Card>
      <Text style={[T.small, { color: C.textFaint, marginTop: -S.sm }]}>Which exercises each gym has, so Claude only plans what you can do there.</Text>

      <SectionTitle title="Theme" />
      <ThemePicker />
      <ThemeBlurb />

      <SectionTitle title="Workout" />
      <Card style={{ padding: 0, gap: 0 }}>
        <Pressable onPress={() => setRestOpen(true)} style={{ flexDirection: 'row', alignItems: 'center', padding: S.lg, gap: S.md }}>
          <Icon name="timer" size={18} color={C.textDim} />
          <Text style={[T.body, { flex: 1 }]}>Default rest timer</Text>
          <Text style={[T.dim, T.num]}>{clock(settings.defaultRestSeconds)}</Text>
          <Icon name="right" size={14} color={C.textFaint} />
        </Pressable>
      </Card>
      <Text style={[T.small, { color: C.textFaint, marginTop: -S.sm }]}>Used when an exercise has no rest time of its own. Weights are in kg.</Text>

      <SectionTitle title="Data" />
      <Card style={{ padding: 0, gap: 0 }}>
        <Pressable onPress={() => router.push('/import')} style={{ flexDirection: 'row', alignItems: 'center', padding: S.lg, gap: S.md }}>
          <Icon name="history" size={18} color={C.textDim} />
          <View style={{ flex: 1 }}>
            <Text style={T.body}>Import from Strong or Hevy</Text>
            <Text style={T.small}>Bring over your past workouts from a .csv export</Text>
          </View>
          <Icon name="right" size={14} color={C.textFaint} />
        </Pressable>
      </Card>

      <SectionTitle title="Sync" />
      <Card>
        <Row>
          <Icon name={sync.status === 'offline' || sync.status === 'error' ? 'cloudOff' : 'cloud'} size={20} color={sync.status === 'error' ? C.danger : C.volt} />
          <View style={{ flex: 1 }}>
            <Text style={T.body}>{isDemo ? 'Demo mode, sync is off' : syncLabel}</Text>
            <Text style={T.small}>{pending ? `${pending} changes waiting to upload` : 'Everything is uploaded'}</Text>
          </View>
        </Row>
        {sync.status === 'error' && sync.error ? <Text style={[T.small, { color: C.danger }]}>{sync.error}</Text> : null}
        <Button title="Sync now" kind="secondary" icon="sync" onPress={() => syncNow()} loading={sync.status === 'syncing'} disabled={isDemo} />
      </Card>

      {!isDemo ? (
        <>
          <SectionTitle title="Google Health" />
          <Card>
            <Row>
              <Icon name="run" size={20} color={gh.status?.connected && !gh.status.needs_reconnect ? C.volt : C.textDim} />
              <View style={{ flex: 1 }}>
                <Text style={T.body}>
                  {!gh.status
                    ? 'Checking…'
                    : !gh.status.configured
                      ? 'Not set up on the server yet'
                      : gh.status.needs_reconnect
                        ? 'Google sign-in expired'
                        : gh.status.connected
                          ? 'Connected'
                          : 'Not connected'}
                </Text>
                <Text style={T.small}>
                  {gh.status?.connected
                    ? `${gh.status.sent_count} ${gh.status.sent_count === 1 ? 'workout' : 'workouts'} sent` +
                      (gh.status.last_sync_at ? `, last checked ${ago(gh.status.last_sync_at)}` : '')
                    : 'Each finished workout is added to Google Health as strength training.'}
                </Text>
              </View>
            </Row>
            {gh.message ? <Text style={[T.small, { color: C.volt }]}>{gh.message}</Text> : null}
            {gh.error || gh.status?.last_error ? (
              <Text style={[T.small, { color: C.danger }]}>{gh.error ?? gh.status?.last_error}</Text>
            ) : null}
            {gh.status?.configured && (!gh.status.connected || gh.status.needs_reconnect) ? (
              <Button
                title={gh.status.needs_reconnect ? 'Connect again' : 'Connect Google Health'}
                icon="link"
                onPress={connectGoogleHealth}
                loading={gh.busy === 'connect'}
              />
            ) : null}
            {gh.status?.connected && !gh.status.needs_reconnect ? (
              <Row>
                <Button title="Send now" kind="secondary" icon="sync" style={{ flex: 1 }} onPress={() => sendToGoogleHealth({ manual: true })} loading={gh.busy === 'sync'} />
                <Button title="Disconnect" kind="ghost" style={{ flex: 1 }} onPress={() => setUnlinkGoogle(true)} loading={gh.busy === 'disconnect'} />
              </Row>
            ) : null}
          </Card>
          <Text style={[T.small, { color: C.textFaint, marginTop: -S.sm }]}>
            Only workouts you finish after connecting are sent. Edits and deletes follow for 30 days.
          </Text>

          <SectionTitle title="Account" />
          <Card style={{ padding: 0, gap: 0 }}>
            <Pressable onPress={() => router.push('/password')} style={{ flexDirection: 'row', alignItems: 'center', padding: S.lg, gap: S.md }}>
              <Icon name="lock" size={18} color={C.textDim} />
              <View style={{ flex: 1 }}>
                <Text style={T.body}>Password</Text>
                <Text style={T.small}>Set or change the password you sign in with</Text>
              </View>
              <Icon name="right" size={14} color={C.textFaint} />
            </Pressable>
          </Card>
          <Button title="Sign out" kind="ghost" onPress={() => setSignOut(true)} />
        </>
      ) : null}

      <ActionSheet
        visible={restOpen}
        title="Default rest"
        onClose={() => setRestOpen(false)}
        actions={REST.map((s) => ({ label: clock(s), active: settings.defaultRestSeconds === s, onPress: () => updateSettings({ defaultRestSeconds: s }) }))}
      />
      <Confirm
        visible={unlinkGoogle}
        title="Disconnect Google Health?"
        body="New workouts stop going to Google Health. Workouts already sent stay there."
        confirmLabel="Disconnect"
        destructive
        onCancel={() => setUnlinkGoogle(false)}
        onConfirm={() => {
          setUnlinkGoogle(false);
          disconnectGoogleHealth();
        }}
      />
      <Confirm
        visible={signOut}
        title="Sign out?"
        body={pending ? `${pending} changes haven't uploaded yet and will be lost. Sync first if you can.` : 'The copy on this phone is removed. It downloads again when you sign in.'}
        confirmLabel="Sign out"
        destructive
        onCancel={() => setSignOut(false)}
        onConfirm={async () => {
          setSignOut(false);
          await syncNow();
          await wipeLocal();
          await supabase.auth.signOut();
        }}
      />
    </Screen>
  );
}
