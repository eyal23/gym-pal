// The phone keeps a full copy of the user's data in SQLite. Each table mirrors a Supabase table,
// plus a local `_dirty` flag that marks rows changed on the phone and not yet pushed.
// Column types: text (uuid, dates, enums), real (numeric), int, bool (0/1 locally), json (arrays).

export type ColType = 'text' | 'real' | 'int' | 'bool' | 'json';
type Cols = Record<string, ColType>;

const base: Cols = { id: 'text', user_id: 'text', created_at: 'text', updated_at: 'text', deleted_at: 'text' };
const targets: Cols = {
  target_reps_min: 'int',
  target_reps_max: 'int',
  target_weight_kg: 'real',
  target_seconds: 'int',
  target_rpe: 'real',
};

// Order matters: parents before children, so pushes never break a foreign key.
export const TABLES: Record<string, Cols> = {
  exercises: {
    ...base,
    name: 'text',
    equipment: 'text',
    primary_muscle: 'text',
    secondary_muscles: 'json',
    tracking_type: 'text',
    uses_bodyweight: 'bool',
    default_rest_seconds: 'int',
    notes: 'text',
    archived: 'bool',
    created_by: 'text',
    strong_name: 'text',
  },
  gyms: { ...base, name: 'text', notes: 'text', sort_order: 'int' },
  gym_exercises: { ...base, gym_id: 'text', exercise_id: 'text' },
  routines: { ...base, name: 'text', folder: 'text', notes: 'text', sort_order: 'int', updated_by: 'text' },
  routine_exercises: {
    ...base,
    routine_id: 'text',
    exercise_id: 'text',
    position: 'int',
    superset_group: 'int',
    rest_seconds_override: 'int',
    notes: 'text',
  },
  routine_sets: { ...base, routine_exercise_id: 'text', position: 'int', set_type: 'text', ...targets },
  planned_sessions: {
    ...base,
    planned_date: 'text',
    name: 'text',
    status: 'text',
    created_by: 'text',
    reasoning: 'text',
    routine_id: 'text',
  },
  planned_exercises: {
    ...base,
    planned_session_id: 'text',
    exercise_id: 'text',
    position: 'int',
    superset_group: 'int',
    rest_seconds_override: 'int',
    notes: 'text',
  },
  planned_sets: { ...base, planned_exercise_id: 'text', position: 'int', set_type: 'text', ...targets },
  workouts: {
    ...base,
    name: 'text',
    started_at: 'text',
    finished_at: 'text',
    notes: 'text',
    routine_id: 'text',
    planned_session_id: 'text',
    imported_from: 'text',
    import_key: 'text',
  },
  workout_exercises: {
    ...base,
    workout_id: 'text',
    exercise_id: 'text',
    position: 'int',
    superset_group: 'int',
    rest_seconds: 'int',
    notes: 'text',
  },
  sets: {
    ...base,
    workout_exercise_id: 'text',
    position: 'int',
    set_type: 'text',
    weight_kg: 'real',
    reps: 'int',
    seconds: 'int',
    metres: 'real',
    rpe: 'real',
    completed_at: 'text',
    // Targets copied from the routine or plan when the workout started (migration 20261217130000).
    target_reps_min: 'int',
    target_reps_max: 'int',
    target_weight_kg: 'real',
    target_rpe: 'real',
  },
  body_weights: { ...base, measured_on: 'text', weight_kg: 'real' },
  profile: {
    ...base,
    goal: 'text',
    days_per_week: 'int',
    preferred_split: 'text',
    notes_for_claude: 'text',
    session_minutes: 'int', // preferred workout length (migration 20261219160000)
    timezone: 'text',
  },
};

export type TableName = keyof typeof TABLES;
export const TABLE_ORDER = Object.keys(TABLES) as TableName[];

// Columns added by migrations newer than the first release. If the server doesn't have them yet,
// sync drops them from pushes instead of failing.
export const OPTIONAL_SERVER_COLUMNS: Partial<Record<TableName, string[]>> = {
  sets: ['target_reps_min', 'target_reps_max', 'target_weight_kg', 'target_rpe'],
  profile: ['session_minutes'],
};

export const sqlType = { text: 'TEXT', real: 'REAL', int: 'INTEGER', bool: 'INTEGER', json: 'TEXT' };

export function createTableSql(): string {
  const parts: string[] = [];
  for (const [table, cols] of Object.entries(TABLES)) {
    const defs = Object.entries(cols).map(([c, t]) => (c === 'id' ? 'id TEXT PRIMARY KEY NOT NULL' : `${c} ${sqlType[t]}`));
    defs.push('_dirty INTEGER NOT NULL DEFAULT 0');
    parts.push(`CREATE TABLE IF NOT EXISTS ${table} (${defs.join(', ')});`);
  }
  parts.push(`
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY NOT NULL, value TEXT);
    CREATE INDEX IF NOT EXISTS we_workout ON workout_exercises (workout_id);
    CREATE INDEX IF NOT EXISTS we_exercise ON workout_exercises (exercise_id);
    CREATE INDEX IF NOT EXISTS sets_we ON sets (workout_exercise_id);
    CREATE INDEX IF NOT EXISTS workouts_started ON workouts (started_at);
    CREATE INDEX IF NOT EXISTS re_routine ON routine_exercises (routine_id);
    CREATE INDEX IF NOT EXISTS rs_re ON routine_sets (routine_exercise_id);
    CREATE INDEX IF NOT EXISTS pe_session ON planned_exercises (planned_session_id);
    CREATE INDEX IF NOT EXISTS ps_pe ON planned_sets (planned_exercise_id);
    CREATE INDEX IF NOT EXISTS bw_day ON body_weights (measured_on);
    CREATE INDEX IF NOT EXISTS ge_gym ON gym_exercises (gym_id);
  `);
  for (const t of TABLE_ORDER) parts.push(`CREATE INDEX IF NOT EXISTS ${t}_dirty ON ${t} (_dirty) WHERE _dirty = 1;`);
  return parts.join('\n');
}

// Local value -> value for Supabase.
export function toServer(table: TableName, row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [c, t] of Object.entries(TABLES[table])) {
    if (c === 'updated_at') continue; // the server owns updated_at
    const v = row[c];
    if (v === undefined) continue;
    if (t === 'bool') out[c] = v == null ? null : Boolean(v);
    else if (t === 'json') out[c] = typeof v === 'string' ? JSON.parse(v) : v;
    else out[c] = v;
  }
  return out;
}

const TIMESTAMP_COLS = new Set(['created_at', 'updated_at', 'deleted_at', 'started_at', 'finished_at', 'completed_at']);

// Supabase value -> local value.
export function fromServer(table: TableName, row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [c, t] of Object.entries(TABLES[table])) {
    let v = row[c];
    if (v === undefined || v === null) {
      out[c] = null;
      continue;
    }
    if (t === 'bool') v = v ? 1 : 0;
    else if (t === 'json') v = JSON.stringify(v);
    else if (t === 'real' || t === 'int') v = Number(v);
    else if (TIMESTAMP_COLS.has(c) && c !== 'updated_at') v = new Date(String(v)).toISOString();
    out[c] = v;
  }
  return out;
}
