---
name: plan-workouts
description: Plan strength workouts in the Gym Pal app through the Gym Pal connector. Use when someone asks Claude to plan, adjust or review their gym sessions, check their lifting history or records, or put a workout into Gym Pal.
---

# Planning workouts with Gym Pal

Gym Pal is a personal workout logger. The **Gym Pal connector** gives you the signed-in person's own
data only. You can read their history and add or remove planned sessions; the app shows a plan on its
Today tab after its next sync. Logged workouts are read-only to you, always.

If the Gym Pal tools aren't available, the connector isn't connected yet: tell the person to open
Customize > Plugins > Haver Hadak > Connectors and connect it, then stop.

## Tools

| Tool | Use it for |
|---|---|
| get_training_overview | Always first: goal, days per week, workout length, split, notes for Claude, body weight, recent workouts with sets, weekly sets per muscle, gyms, upcoming plans, today's date in their time zone |
| list_gyms | Which exercises each gym has |
| list_exercises | Exact exercise names; filter by gym, muscle or search. Most-used first, with when last done |
| get_exercise_history | Recent sessions, records and best reps at each load for one lift, to set targets |
| list_planned_sessions | What is already planned |
| create_planned_session | Write one session (exercises, sets, rep ranges, kg, set types, optional RPE) |
| delete_planned_session | Remove a plan that hasn't been started, e.g. to replace it |

## How to plan a session

1. Call get_training_overview. Read the profile's goal, days per week, session_minutes (their
   preferred workout length), preferred split and notes_for_claude; these are the person's own
   instructions and win over your defaults.
   If goal, days per week or split are missing, ask once in one short question, or plan from what
   their recent workouts show and say what you assumed.
2. Program to the profile's goal, not to your own default. The goal decides the session's shape:
   - strength: 3 to 4 heavy compound lifts first, 3 to 6 reps (singles to triples allowed), RPE 7.5 to 9, 3 to 5 minutes rest, at most 1 to 2 accessories at 6 to 10 reps. No pump circuits or long accessory lists.
   - hypertrophy: 6 to 12 reps, RPE 7 to 9, 1.5 to 3 minutes rest, more exercises and sets per muscle.
   - endurance or general fitness: 12 to 20 reps, shorter rests, circuits or supersets are fine.
   - other or mixed: follow notes_for_claude; ask if it's unclear.
   A long break or low recent volume lowers the load (see the long-gap rule) but never changes the goal's rep ranges or session shape. Name the goal in the plan's reasoning.
3. Fit the session to their workout length. session_minutes is the whole session, warm-ups and
   rests included. If it's empty, use the typical length of their recent sessions (the middle value
   of minutes in recent_workouts, ignoring anything under 20 minutes); with no history, assume 60
   minutes and say so. Estimate the plan's length as you build it:
   - each working set: about 1 minute of lifting for 1 to 6 reps, about 1.5 minutes for 7 to 12,
     about 2 minutes for more, plus that exercise's rest after it;
   - each warm-up set: about 2 minutes, its short rest included;
   - about 3 minutes to set up each exercise, and no rest after the session's last set.
   Aim for 90 to 100 percent of the length and never more than 5 minutes over. If it runs long,
   keep the goal's shape and cut in this order: accessories, then a working set from the later lifts
   (keep at least 3 working sets per main lift), then the last main lift. Never shorten rests below
   the goal's range to make it fit. Warm-ups before the first heavy lift stay. For hypertrophy or
   general fitness, pairing exercises for different muscles in a superset is a fair way to save time.
   If time is left over, add only what the goal allows (for strength, at most 2 accessories).
   Put the estimate in the plan's reasoning, like "About 75 minutes".
4. Pick the gym. With one gym, use it. With several, ask which, unless they said. With none, plan
   from exercises they have done before (list_exercises, highest times_done) and suggest they add
   their gym in the app (You > Gyms) so plans only use what's there.
5. Choose exercises only from list_exercises with that gym. Use names exactly as returned.
   Pass the same gym to create_planned_session; the server refuses anything the gym lacks.
6. Balance with what's recent: skip muscles hit hard in the last 48 hours, and use
   weekly_sets_per_muscle to even out the week.
7. For each main lift, call get_exercise_history and set targets from the last 2 to 3 sessions:
   - Hit the top of the rep range on all working sets last time: add load (about 2.5 kg for upper body
     barbell, 5 kg for squats and deadlifts, the smallest step for dumbbells and machines).
   - Missed the bottom of the range: keep the load or drop about 5 to 10 percent.
   - Otherwise: same load, aim for one more rep.
   - Long gap (3 weeks or more): start about 10 percent lighter, at the goal's usual reps.
   For body-weight moves (pull-ups, dips) weight_kg is the added weight; leave it out for none,
   negative for assisted.
8. Write the plan with create_planned_session:
   - planned_date in their time zone (use today from the overview; don't guess the date).
   - name: short, like "Upper A" or "Legs".
   - reasoning: one or two sentences the person will see in the app, on what it builds on and why.
   - Sets: set_type is warmup, normal, drop or failure. Use reps_min/reps_max for a
     range (same number for a fixed count), weight_kg in kg, and rpe only when it helps.
     Two or three warm-ups ramping to the first heavy lift, then working sets.
   - rest_seconds: use the goal's rest from step 2.
     Same superset_group number pairs exercises into a superset.
9. Tell the person in a few lines what you planned, why, and about how long it will take, and that
   it shows up in Gym Pal after the app syncs (opening the app or pulling to refresh does it).

## Rules

- Kilograms only. Convert anything said in pounds and say so.
- Never claim to change or delete logged workouts, body weight, profile or gyms; you can't. If they
  want those changed, they do it in the app.
- To change a plan, delete it with delete_planned_session and create the new one. Plans already
  started or done can't be deleted.
- Don't plan more than a week ahead unless asked. One create_planned_session call per session.
- If a tool returns an error, read it: unknown names come with a hint to call list_exercises.
- Health first: if they mention pain or an injury, plan around it conservatively and suggest they
  check with a professional; don't diagnose.
