// node --test scripts/strong-import
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { convert, uuidv5, EXERCISE_NS, parseDuration, parseCsv } from './import.mjs';

const fx = (f) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8');
const builtins = JSON.parse(readFileSync(new URL('../exercises.json', import.meta.url), 'utf8')).map((r) => r[0]);
const user = '00000000-0000-0000-0000-00000000000a';

test('uuidv5 matches RFC 4122 test vector', () => {
  // python: uuid.uuid5(uuid.NAMESPACE_DNS, 'python.org')
  assert.equal(uuidv5('python.org', '6ba7b810-9dad-11d1-80b4-00c04fd430c8'), '886313e1-3b8a-5372-9b90-0c9aee199e5d');
});

test('durations', () => {
  assert.equal(parseDuration('1h 5m'), 3900);
  assert.equal(parseDuration('45m'), 2700);
  assert.equal(parseDuration('3900'), 3900);
  assert.equal(parseDuration(''), null);
});

test('quoted fields with commas', () => {
  const { rows } = parseCsv('a,b\n"x, y","say ""hi"""\n');
  assert.deepEqual(rows[0], ['x, y', 'say "hi"']);
});

test('old comma export in lbs', () => {
  const r = convert(fx('strong-old.csv'), { userId: user, tz: 'UTC', unit: 'lbs', builtins });
  assert.equal(r.workouts.length, 2);
  const push = r.workouts[0];
  assert.equal(push.name, 'Push, heavy');
  assert.equal(push.durationS, 3900);
  const bench = push.exercises[0];
  assert.equal(bench.exerciseId, uuidv5('Bench Press (Barbell)', EXERCISE_NS));
  assert.equal(bench.sets.length, 3, 'rest timer row skipped');
  assert.deepEqual(bench.sets.map((s) => s.setType), ['warmup', 'normal', 'normal']);
  assert.equal(bench.sets[1].weightKg, 102.06);
  assert.equal(bench.sets[1].rpe, 8);
  assert.equal(bench.notes, 'Paused reps');
  assert.equal(push.exercises[2].sets[0].weightKg, -13.61, 'assisted weight is negative');
  assert.deepEqual(r.customs.map((c) => c.name), ['Zercher Squat']);
  assert.equal(push.exercises[3].sets[0].setType, 'drop');
  const run = r.workouts[1].exercises[0].sets[0];
  assert.equal(run.metres, 5200);
  assert.equal(run.seconds, 1800);
});

test('new semicolon export in kg', () => {
  const r = convert(fx('strong-new.csv'), { userId: user, tz: 'UTC', builtins });
  assert.equal(r.weightUnit, 'kg');
  const [squat, plank] = r.workouts[0].exercises;
  assert.equal(squat.sets[1].weightKg, 140);
  assert.equal(squat.sets[1].rpe, 8.5);
  assert.equal(plank.sets[0].seconds, 60);
  assert.equal(r.customs.length, 0);
});

test('ids are stable across runs', () => {
  const a = convert(fx('strong-new.csv'), { userId: user, tz: 'UTC', builtins });
  const b = convert(fx('strong-new.csv'), { userId: user, tz: 'UTC', builtins });
  assert.deepEqual(a, b);
});
