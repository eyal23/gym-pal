// npm test (from app/). Fixtures are made up, in the layouts Strong and Hevy export.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { detectSource, parseCsv, parseExport, parseOffset } from '../lib/importParse.ts';

const fx = (f) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8');
const sets = (p) => p.workouts.flatMap((w) => w.exercises.flatMap((e) => e.sets));

test('old comma Strong export still imports', () => {
  const p = parseExport(fx('strong-old.csv'), 'lbs');
  assert.equal(p.source, 'strong');
  assert.equal(p.workouts.length, 2);
  const push = p.workouts[0];
  assert.equal(push.name, 'Push, heavy');
  assert.deepEqual(push.start, new Date(2025, 2, 4, 18, 2, 11));
  assert.equal((push.end - push.start) / 1000, 3900);
  assert.equal(push.notes, 'Felt good');
  const bench = push.exercises[0];
  assert.equal(bench.sets.length, 3, 'rest timer row skipped');
  assert.deepEqual(bench.sets.map((s) => s.type), ['warmup', 'normal', 'normal']);
  assert.equal(bench.sets[1].weight, 102.06);
  assert.equal(bench.sets[1].rpe, 8);
  assert.equal(bench.notes, 'Paused reps');
  const run = p.workouts[1].exercises[0].sets[0];
  assert.equal(run.seconds, 1800);
  assert.equal(run.metres, 5200);
});

test('semicolon Strong export still imports', () => {
  const p = parseExport(fx('strong-semicolon.csv'));
  assert.equal(p.workouts.length, 1);
  const w = p.workouts[0];
  assert.equal(w.key, '2026-11-01 10:00:00|Legs');
  assert.equal((w.end - w.start) / 1000, 3900);
  assert.equal(w.exercises[0].sets[1].rpe, 8.5);
  assert.equal(w.exercises[1].sets[0].seconds, 60);
});

test('newest Strong export (Exercise, Set, Timezone, Group) is recognised', () => {
  const text = fx('strong-2026.csv');
  assert.equal(detectSource(parseCsv(text).header), 'strong');
  const p = parseExport(text);
  assert.equal(p.weightUnit, 'kg');
  assert.equal(p.workouts.length, 2);
  assert.equal(sets(p).length, 7);

  const [upper, legs] = p.workouts;
  assert.equal(upper.key, '2026-01-05 18:30:00|Upper');
  assert.equal(upper.name, 'Upper');
  assert.equal(upper.start.toISOString(), '2026-01-05T18:30:00.000Z', 'clock time read in the +00:00 offset');
  assert.equal((upper.end - upper.start) / 1000, 3600, 'workout length from Workout Duration (s)');
  assert.equal(upper.notes, 'Good session');

  const [bench, pull, plank] = upper.exercises;
  assert.deepEqual(bench.sets.map((s) => s.type), ['warmup', 'normal', 'failure']);
  assert.equal(bench.sets[1].weight, 80);
  assert.equal(bench.sets[1].rpe, 8);
  assert.equal(bench.sets[0].seconds, null, 'rest timer is not set time');
  assert.equal(bench.notes, 'Paused first rep', 'Exercise Notes');
  assert.equal(pull.superset, 'A');
  assert.equal(plank.superset, 'A');
  assert.equal(plank.sets[0].seconds, 45, 'set time from Duration (s)');

  assert.equal(legs.name, 'Legs, short');
  assert.equal(legs.start.toISOString(), '2026-07-10T00:15:00.000Z', 'clock time read in the +07:00 offset');
  assert.equal(legs.exercises[0].sets[0].metres, 2500);
  assert.equal(legs.exercises[0].sets[0].seconds, 900);
  assert.equal(legs.exercises[1].sets[0].type, 'drop');
});

test('timezone offsets', () => {
  assert.equal(parseOffset('Asia/Jerusalem (+03:00) [device]'), 180);
  assert.equal(parseOffset('Asia/Kathmandu (+05:45)'), 345);
  assert.equal(parseOffset('America/New_York (-05:00)'), -300);
  assert.equal(parseOffset(''), null);
});

test('unknown CSV is refused', () => {
  assert.throws(() => parseExport('a,b\n1,2\n'), /doesn't look like/);
});
