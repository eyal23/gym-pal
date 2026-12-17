// generate-workout: the app's "Generate workout" button and its AI key settings.
//
// Every call needs the user's Supabase session (Authorization: Bearer <access token>).
// Body: { action: "save_key", key } | { action: "delete_key" } | { action: "generate", note?, date? }
//
// Each user brings their own free Google Gemini API key (Google AI Studio). It is stored in
// Supabase Vault through service-role-only SQL functions and never sent back to the phone.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

const GEMINI = "https://generativelanguage.googleapis.com/v1beta";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "Use POST" });

  const auth = req.headers.get("Authorization") ?? "";
  const userDb = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: auth } } });
  const { data: userData, error: userErr } = await userDb.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
  if (userErr || !userData.user) return reply(401, { error: "Please sign in again." });
  const userId = userData.user.id;
  const admin = createClient(SUPABASE_URL, SERVICE_KEY);

  let body: any;
  try { body = await req.json(); } catch { return reply(400, { error: "Bad request" }); }

  try {
    switch (body?.action) {
      case "save_key": return await saveKey(admin, userId, String(body.key ?? "").trim());
      case "delete_key": {
        const { error } = await admin.rpc("delete_ai_key", { p_user: userId });
        if (error) throw error;
        return reply(200, { ok: true });
      }
      case "generate": return await generate(admin, userDb, userId, body);
      default: return reply(400, { error: "Unknown action" });
    }
  } catch (e) {
    console.error(e);
    return reply(500, { error: "Something went wrong on the server. Try again in a minute." });
  }
});

// ---------------------------------------------------------------------------
// Key
// ---------------------------------------------------------------------------
async function saveKey(admin: SupabaseClient, userId: string, key: string) {
  // Google AI Studio keys start with "AIza" (older) or "AQ." (newer).
  if (!/^(AIza|AQ\.)[0-9A-Za-z_.\-]{30,}$/.test(key)) {
    return reply(400, { error: "That doesn't look like a Gemini API key. Copy it again from Google AI Studio." });
  }
  const r = await geminiModels(key);
  if (!r.ok) return reply(r.status === 502 ? 502 : 400, { error: r.error });
  if (!pickModels(r.models).length) return reply(400, { error: "This key can't use any Gemini text model. Make a new key in Google AI Studio." });
  const { data, error } = await admin.rpc("set_ai_key", { p_user: userId, p_key: key });
  if (error) throw error;
  return reply(200, { ok: true, last4: data });
}

// ---------------------------------------------------------------------------
// Gemini
// ---------------------------------------------------------------------------
type GeminiModel = { name: string; supportedGenerationMethods?: string[] };

async function geminiModels(key: string): Promise<{ ok: true; models: GeminiModel[] } | { ok: false; status: number; error: string }> {
  let res: Response;
  try {
    res = await fetch(`${GEMINI}/models?pageSize=200`, { headers: { "x-goog-api-key": key } });
  } catch {
    return { ok: false, status: 502, error: "Couldn't reach Google to check the key. Try again." };
  }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = String(j?.error?.message ?? "");
    if (res.status === 400 || res.status === 401 || res.status === 403 || /API key/i.test(msg)) {
      return { ok: false, status: 400, error: "Google says this key isn't valid. Check you copied all of it." };
    }
    return { ok: false, status: 502, error: "Couldn't check the key with Google. Try again." };
  }
  return { ok: true, models: j.models ?? [] };
}

// Best free text models first. Google renames and retires models often, so this ranks whatever the
// key can see instead of hard-coding one name. Checked with a free key on 2026-12-17: numbered
// Flash models (gemini-3.8-flash) answer on the free tier, while the gemini-4 codenames were
// paid-only, retired or overloaded. So: numbered Flash newest first, then the flash-latest alias,
// then everything else; never image/audio/tts/live/embedding variants or Pro (paid-only).
export function pickModels(models: GeminiModel[]): string[] {
  const ids = models
    .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
    .map((m) => m.name.replace(/^models\//, ""))
    .filter((id) => /^gemini-/.test(id))
    .filter((id) => !/(image|tts|audio|live|embed|robotics|transcribe|computer|banana|omni|exp|pro|lite|-\d{3}$)/.test(id));
  const version = (id: string) => Number(id.match(/^gemini-(\d+(?:\.\d+)?)/)?.[1] ?? 0);
  const tier = (id: string) => (/^gemini-\d+(\.\d+)?-flash$/.test(id) ? 0 : id === "gemini-flash-latest" ? 1 : /preview/.test(id) ? 3 : 2);
  return ids.sort((a, b) => tier(a) - tier(b) || version(b) - version(a) || a.length - b.length);
}

type GenResult = { ok: true; text: string; model: string } | { ok: false; status: number; error: string; code?: string };

async function callGemini(key: string, model: string, system: string, user: string, schema: object, timeoutMs: number): Promise<GenResult> {
  // Checked against the live API on 2026-12-17: responseMimeType + responseJsonSchema works;
  // the newer responseFormat.text shape is rejected for application/json.
  const generationConfig = { responseMimeType: "application/json", responseJsonSchema: schema };
  let res: Response;
  try {
    res = await fetch(`${GEMINI}/models/${model}:generateContent`, {
      signal: AbortSignal.timeout(timeoutMs),
      method: "POST",
      headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig,
      }),
    });
  } catch (e) {
    if ((e as Error)?.name === "TimeoutError") return { ok: false, status: 504, error: "Gemini is busy right now. Try again in a few minutes.", code: "upstream" };
    return { ok: false, status: 502, error: "Couldn't reach Google. Try again.", code: "upstream" };
  }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = String(j?.error?.message ?? "");
    if (res.status === 429) return { ok: false, status: 429, error: "You've hit Gemini's free limit for now. Try again later, or tomorrow.", code: "quota" };
    if (res.status === 404) return { ok: false, status: 404, error: "Model not available.", code: "model" };
    if (res.status === 503) return { ok: false, status: 503, error: "Gemini is busy right now. Try again in a few minutes.", code: "upstream" };
    if (res.status === 400 && /API key/i.test(msg)) return { ok: false, status: 400, error: "Your Gemini key stopped working. Add it again in You > AI key.", code: "bad_key" };
    if (res.status === 403) return { ok: false, status: 400, error: "Your Gemini key isn't allowed to do this. Make a new key in Google AI Studio.", code: "bad_key" };
    console.error(model, res.status, msg);
    return { ok: false, status: 502, error: "Gemini couldn't answer right now. Try again.", code: "upstream" };
  }
  const cand = j?.candidates?.[0];
  if (!cand || j?.promptFeedback?.blockReason || cand.finishReason === "SAFETY" || cand.finishReason === "PROHIBITED_CONTENT") {
    return { ok: false, status: 422, error: "Gemini declined to plan this. Try a different note." };
  }
  if (cand.finishReason === "MAX_TOKENS") return { ok: false, status: 502, error: "Gemini's answer was cut off. Try again." };
  const text = (cand.content?.parts ?? []).filter((p: any) => typeof p.text === "string" && !p.thought).map((p: any) => p.text).join("");
  return { ok: true, text, model };
}

// ---------------------------------------------------------------------------
// Generate
// ---------------------------------------------------------------------------
const PLAN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["name", "reasoning", "exercises"],
  properties: {
    name: { type: "string", description: "Short session name, e.g. 'Upper A' or 'Legs, heavy'." },
    reasoning: { type: "string", description: "2-3 plain sentences for the lifter: why this session, what to push." },
    exercises: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["exercise", "notes", "rest_seconds", "superset_group", "sets"],
        properties: {
          exercise: { type: "string", description: "Short id from the exercise library, e.g. 'e12'." },
          notes: { type: ["string", "null"] },
          rest_seconds: { type: ["integer", "null"] },
          superset_group: { type: ["integer", "null"], description: "Same number = done as a superset. null if not." },
          sets: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["set_type", "reps_min", "reps_max", "weight_kg", "rpe"],
              properties: {
                set_type: { type: "string", enum: ["warmup", "normal", "drop", "failure"] },
                reps_min: { type: ["integer", "null"] },
                reps_max: { type: ["integer", "null"] },
                weight_kg: { type: ["number", "null"], description: "Added load in kg. For bodyweight moves, extra load only (0 = bodyweight)." },
                rpe: { type: ["number", "null"] },
              },
            },
          },
        },
      },
    },
  },
} as const;

const SYSTEM = `You are the planning coach inside Gym Pal, a strength-focused workout logger.
You write the lifter's next single session from their real training history.

How to plan:
- Pick the session that fits next: look at what they trained recently, their usual split and weekly sets per muscle, and give lagging or not-yet-trained muscles priority.
- Prefer exercises they already do and know. Only use exercise ids from the library list.
- Base loads on their recent top sets. Progress sensibly: a little more weight or a rep more than last time when the last session went well; hold or back off when reps dropped or RPE was very high.
- Use rep ranges (reps_min/reps_max). Include warmup sets for the first heavy compound only.
- Keep it to a session they can finish in about an hour unless their notes say otherwise.
- Respect injuries, missing equipment and preferences in their profile notes and in today's note. Today's note wins over habits.
- Units are kg. For bodyweight moves weight_kg is the added load (0 = just bodyweight).
- reasoning: 2-3 short sentences addressed to the lifter, plain words, no lists.`;

async function generate(admin: SupabaseClient, db: SupabaseClient, userId: string, body: any) {
  const { data: apiKey, error: keyErr } = await admin.rpc("get_ai_key", { p_user: userId });
  if (keyErr) throw keyErr;
  if (!apiKey) return reply(400, { error: "Add your free Gemini key first.", code: "no_key" });

  const note = typeof body.note === "string" ? body.note.slice(0, 1000).trim() : "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(body.date ?? "") ? body.date : new Date().toISOString().slice(0, 10);

  const since = new Date(Date.now() - 56 * 864e5).toISOString().slice(0, 10);
  const [profile, history, volume, exercises, upcoming] = await Promise.all([
    db.from("profile").select("goal, days_per_week, preferred_split, notes_for_claude, timezone").is("deleted_at", null).maybeSingle(),
    db.from("exercise_history").select("exercise_id, exercise_name, workout_name, workout_date, sets_summary, avg_rpe")
      .gte("workout_date", since).order("started_at", { ascending: false }).limit(400),
    db.from("weekly_muscle_volume").select("week_start, muscle, sets").gte("week_start", since).order("week_start"),
    db.from("exercises").select("id, name, primary_muscle, secondary_muscles, equipment, user_id").is("deleted_at", null).eq("archived", false).order("name"),
    db.from("planned_sessions").select("planned_date, name").eq("status", "planned").is("deleted_at", null).gte("planned_date", date),
  ]);
  for (const r of [profile, history, volume, exercises, upcoming]) if (r.error) throw r.error;

  // Short ids keep the prompt small and stop the model from mangling UUIDs.
  const lib = exercises.data!;
  const shortId = new Map<string, string>();
  const byShort = new Map<string, string>();
  lib.forEach((e, i) => { shortId.set(e.id, `e${i + 1}`); byShort.set(`e${i + 1}`, e.id); });

  // Group history by workout, newest first.
  const workouts = new Map<string, { date: string; name: string; lines: string[] }>();
  for (const h of history.data!) {
    const k = `${h.workout_date}|${h.workout_name}`;
    if (!workouts.has(k)) workouts.set(k, { date: h.workout_date, name: h.workout_name ?? "Workout", lines: [] });
    workouts.get(k)!.lines.push(`  ${shortId.get(h.exercise_id) ?? "?"} ${h.exercise_name}: ${h.sets_summary ?? ""}${h.avg_rpe ? ` (avg RPE ${h.avg_rpe})` : ""}`);
  }

  const weeks = new Map<string, string[]>();
  for (const v of volume.data!) {
    if (!weeks.has(v.week_start)) weeks.set(v.week_start, []);
    weeks.get(v.week_start)!.push(`${v.muscle} ${Number(v.sets)}`);
  }

  const p = profile.data;
  const context = [
    `Today's date: ${date}`,
    `Profile: goal ${p?.goal ?? "strength"}; days per week ${p?.days_per_week ?? "not set"}; split ${p?.preferred_split ?? "not set"}.`,
    `Notes from the lifter: ${p?.notes_for_claude || "none"}`,
    upcoming.data!.length ? `Already planned: ${upcoming.data!.map((u) => `${u.planned_date} ${u.name}`).join("; ")}` : "",
    "",
    "Workouts in the last 8 weeks, newest first:",
    ...[...workouts.values()].flatMap((w) => [`${w.date} ${w.name}`, ...w.lines]),
    workouts.size === 0 ? "(no history yet: write a sensible first full-body session with conservative loads)" : "",
    "",
    "Working sets per muscle per week (secondary muscle = half a set):",
    ...[...weeks.entries()].map(([w, m]) => `${w}: ${m.join(", ")}`),
    "",
    "Exercise library (id name | primary muscle | equipment):",
    ...lib.map((e) => `${shortId.get(e.id)} ${e.name} | ${e.primary_muscle} | ${e.equipment}`),
  ].filter((l) => l !== undefined).join("\n");

  const ask = note
    ? `Plan my next session. Today I want: ${note}`
    : "Plan my next session.";

  const listed = await geminiModels(apiKey);
  if (!listed.ok) return reply(listed.status, { error: listed.error, code: listed.status === 400 ? "bad_key" : undefined });
  const candidates = pickModels(listed.models).slice(0, 3);
  if (!candidates.length) return reply(400, { error: "Your key can't use any Gemini text model.", code: "bad_key" });

  // Try the best model first; on a free-tier limit or a retired model, step down to the next one.
  let result: GenResult = { ok: false, status: 502, error: "Gemini couldn't answer right now. Try again." };
  // Edge Functions stop after ~150 s, so every try gets what is left of a 130 s budget.
  const deadline = Date.now() + 130_000;
  for (const model of candidates) {
    const left = deadline - Date.now();
    if (left < 15_000) break;
    result = await callGemini(apiKey, model, SYSTEM, `${context}\n\n${ask}`, PLAN_SCHEMA, left);
    if (result.ok || !["quota", "model", "upstream"].includes(result.code ?? "")) break;
  }
  if (!result.ok) return reply(result.status, { error: result.error, code: result.code });

  let plan: any;
  try { plan = JSON.parse(result.text.replace(/^```(?:json)?\s*|\s*```$/g, "")); } catch { return reply(502, { error: "Gemini's answer couldn't be read. Try again." }); }

  const items = (plan.exercises ?? []).filter((x: any) => byShort.has(x.exercise) && x.sets?.length);
  if (!items.length) return reply(502, { error: "Gemini's plan had no usable exercises. Try again." });

  // Write as the user (RLS applies). Ids are made here so the three inserts link up.
  const sessionId = crypto.randomUUID();
  const { error: sErr } = await db.from("planned_sessions").insert({
    id: sessionId, user_id: userId, planned_date: date, name: String(plan.name).slice(0, 80) || "Workout",
    created_by: "gemini", reasoning: plan.reasoning ?? null,
  });
  if (sErr) throw sErr;
  const exRows: any[] = [];
  const setRows: any[] = [];
  const clampInt = (n: any, lo: number, hi: number) => (Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : null);
  items.forEach((x: any, i: number) => {
    const peId = crypto.randomUUID();
    exRows.push({
      id: peId, user_id: userId, planned_session_id: sessionId, exercise_id: byShort.get(x.exercise), position: i + 1,
      superset_group: clampInt(x.superset_group, 1, 50), rest_seconds_override: clampInt(x.rest_seconds, 0, 3600),
      notes: x.notes || null,
    });
    x.sets.forEach((s: any, j: number) => {
      let lo = clampInt(s.reps_min, 0, 1000), hi = clampInt(s.reps_max, 0, 1000);
      if (lo != null && hi != null && lo > hi) [lo, hi] = [hi, lo];
      setRows.push({
        user_id: userId, planned_exercise_id: peId, position: j + 1,
        set_type: ["warmup", "normal", "drop", "failure"].includes(s.set_type) ? s.set_type : "normal",
        target_reps_min: lo, target_reps_max: hi,
        target_weight_kg: Number.isFinite(s.weight_kg) && s.weight_kg >= 0 ? Math.round(s.weight_kg * 4) / 4 : null,
        target_rpe: Number.isFinite(s.rpe) && s.rpe >= 1 && s.rpe <= 10 ? Math.round(s.rpe * 2) / 2 : null,
      });
    });
  });
  const { error: eErr } = await db.from("planned_exercises").insert(exRows);
  if (eErr) { await db.from("planned_sessions").delete().eq("id", sessionId); throw eErr; }
  const { error: tErr } = await db.from("planned_sets").insert(setRows);
  if (tErr) { await db.from("planned_sessions").delete().eq("id", sessionId); throw tErr; }

  return reply(200, { ok: true, planned_session_id: sessionId, name: plan.name, model: result.model });
}
