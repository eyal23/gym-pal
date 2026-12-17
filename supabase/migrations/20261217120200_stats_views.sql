-- Stats views. These are what Claude reads to plan sessions, and what the app mirrors locally.
-- All views run with the caller's permissions (security_invoker), so RLS still applies.
--
-- Conventions:
--   * Only completed, non-deleted sets in non-deleted workouts count.
--   * Warm-up sets are excluded from every stat.
--   * load_kg = logged weight, plus body weight on the day for exercises that use body weight
--     (dips, pull-ups...). Body weight = latest weigh-in on or before the workout date,
--     falling back to the earliest weigh-in if none came before.
--   * Estimated 1RM uses Epley: load × (1 + reps / 30), only for 1–12 reps.
--   * Weeks run Monday to Sunday in the profile's time zone.

create or replace view public.set_facts with (security_invoker = true) as
select
  s.id                         as set_id,
  s.user_id,
  w.id                         as workout_id,
  w.name                       as workout_name,
  w.started_at,
  (w.started_at at time zone coalesce(p.timezone, 'UTC'))::date as workout_date,
  we.id                        as workout_exercise_id,
  e.id                         as exercise_id,
  e.name                       as exercise_name,
  e.primary_muscle,
  e.secondary_muscles,
  e.uses_bodyweight,
  s.position                   as set_position,
  s.set_type,
  s.weight_kg,
  s.reps,
  s.seconds,
  s.metres,
  s.rpe,
  bw.weight_kg                 as body_weight_kg,
  l.load_kg,
  case when s.reps between 1 and 12 and l.load_kg > 0 then round(l.load_kg * (1 + s.reps / 30.0), 2) end as e1rm_kg,
  l.load_kg * s.reps           as volume_kg
from public.sets s
join public.workout_exercises we on we.id = s.workout_exercise_id and we.deleted_at is null
join public.workouts w          on w.id = we.workout_id and w.deleted_at is null
join public.exercises e         on e.id = we.exercise_id
left join public.profile p      on p.user_id = s.user_id and p.deleted_at is null
left join lateral (
  select b.weight_kg
  from public.body_weights b
  where b.user_id = s.user_id and b.deleted_at is null
  order by (b.measured_on <= (w.started_at at time zone coalesce(p.timezone, 'UTC'))::date) desc,
           case when b.measured_on <= (w.started_at at time zone coalesce(p.timezone, 'UTC'))::date
                then b.measured_on end desc nulls last,
           b.measured_on asc
  limit 1
) bw on e.uses_bodyweight
-- Bodyweight moves with no weigh-in yet have an unknown load (null), not just the added weight.
cross join lateral (
  select case when e.uses_bodyweight then coalesce(s.weight_kg, 0) + bw.weight_kg
              else s.weight_kg end as load_kg
) l
where s.deleted_at is null
  and s.completed_at is not null
  and s.set_type <> 'warmup';

comment on view public.set_facts is
  'One row per completed working set with load (incl. body weight where relevant), e1RM and volume. Warm-ups excluded.';

-- One row per exercise per workout: the session summary Claude uses for progression.
create or replace view public.exercise_history with (security_invoker = true) as
select
  user_id,
  exercise_id,
  exercise_name,
  workout_id,
  workout_name,
  workout_date,
  started_at,
  count(*)                                   as working_sets,
  max(load_kg)                               as top_load_kg,
  max(weight_kg)                             as top_weight_kg,
  max(e1rm_kg)                               as best_e1rm_kg,
  sum(volume_kg)                             as total_volume_kg,
  sum(reps)                                  as total_reps,
  round(avg(rpe), 1)                         as avg_rpe,
  string_agg(
    concat_ws(' ',
      case when uses_bodyweight then 'BW' || coalesce(case when weight_kg > 0 then '+' else '' end
                                                       || trim_scale(nullif(weight_kg, 0)) || 'kg', '')
                                       || coalesce('×' || reps, '')
           when coalesce(weight_kg, 0) = 0 and reps is not null then reps || ' reps'
           when weight_kg is not null or reps is not null
                then coalesce(trim_scale(weight_kg) || 'kg', '') || coalesce('×' || reps, '') end,
      case when metres is not null then trim_scale(metres) || 'm' end,
      case when seconds is not null then seconds || 's' end,
      case when rpe is not null then '@' || trim_scale(rpe) end
    ) ||
    case set_type when 'drop' then ' (drop)' when 'failure' then ' (fail)' else '' end,
    ', ' order by set_position
  )                                          as sets_summary
from public.set_facts
group by user_id, exercise_id, exercise_name, workout_id, workout_name, workout_date, started_at;

comment on view public.exercise_history is
  'Per exercise per workout: working sets, top load, best e1RM, volume and a readable set list, e.g. "100kg×5 @8, 100kg×5".';

-- Personal records per exercise.
create or replace view public.personal_records with (security_invoker = true) as
select distinct on (f.user_id, f.exercise_id)
  f.user_id,
  f.exercise_id,
  f.exercise_name,
  heavy.load_kg      as heaviest_load_kg,
  heavy.workout_date as heaviest_load_date,
  e1rm.e1rm_kg       as best_e1rm_kg,
  e1rm.workout_date  as best_e1rm_date,
  vol.volume_kg      as best_set_volume_kg,
  vol.workout_date   as best_set_volume_date,
  reps.reps          as most_reps,
  reps.workout_date  as most_reps_date
from public.set_facts f
left join lateral (select load_kg, workout_date from public.set_facts x
                   where x.user_id = f.user_id and x.exercise_id = f.exercise_id and x.load_kg is not null
                   order by load_kg desc, started_at limit 1) heavy on true
left join lateral (select e1rm_kg, workout_date from public.set_facts x
                   where x.user_id = f.user_id and x.exercise_id = f.exercise_id and x.e1rm_kg is not null
                   order by e1rm_kg desc, started_at limit 1) e1rm on true
left join lateral (select volume_kg, workout_date from public.set_facts x
                   where x.user_id = f.user_id and x.exercise_id = f.exercise_id and x.volume_kg is not null
                   order by volume_kg desc, started_at limit 1) vol on true
left join lateral (select reps, workout_date from public.set_facts x
                   where x.user_id = f.user_id and x.exercise_id = f.exercise_id and x.reps is not null
                   order by reps desc, started_at limit 1) reps on true;

-- Most reps ever done at each load, per exercise ("rep PRs").
create or replace view public.rep_records with (security_invoker = true) as
select user_id, exercise_id, exercise_name, load_kg, max(reps) as best_reps
from public.set_facts
where load_kg is not null and reps is not null
group by user_id, exercise_id, exercise_name, load_kg;

-- Weekly working sets per muscle: primary counts 1, each secondary counts 0.5.
create or replace view public.weekly_muscle_volume with (security_invoker = true) as
with hits as (
  select user_id, workout_date, primary_muscle as muscle, 1.0 as credit from public.set_facts
  union all
  select f.user_id, f.workout_date, m.muscle, 0.5 from public.set_facts f
  cross join lateral unnest(f.secondary_muscles) as m(muscle)
)
select user_id,
       date_trunc('week', workout_date)::date as week_start,
       muscle,
       sum(credit) as sets
from hits
group by user_id, date_trunc('week', workout_date), muscle;

comment on view public.weekly_muscle_volume is
  'Working sets per muscle per Monday-start week. Primary muscle = 1 set, each secondary = 0.5.';

grant select on public.set_facts, public.exercise_history, public.personal_records,
                public.rep_records, public.weekly_muscle_volume
  to authenticated, claude_agent;
revoke all on public.set_facts, public.exercise_history, public.personal_records,
              public.rep_records, public.weekly_muscle_volume
  from anon;
