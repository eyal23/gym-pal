-- Preferred workout length.
--
-- The person sets how long a session should take (You tab). Claude plans each session to fit it,
-- counting warm-ups, working sets and rest. Null means no preference: Claude goes by how long
-- recent sessions took.

alter table public.profile
  add column session_minutes integer check (session_minutes between 15 and 240);

comment on column public.profile.session_minutes is
  'Preferred length of one workout in minutes, warm-ups and rests included. Null = no preference.';

-- The connector's overview returns it with the rest of the profile.
create or replace function public.mcp_training_overview(p_days integer default 28) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_uid   uuid := public.mcp_user();
  v_tz    text := public.mcp_tz();
  v_today date := (now() at time zone public.mcp_tz())::date;
  v_days  integer := least(greatest(coalesce(p_days, 28), 1), 120);
begin
  return jsonb_build_object(
    'today', v_today,
    'timezone', v_tz,
    'profile', (select jsonb_build_object('goal', p.goal, 'days_per_week', p.days_per_week,
                                          'preferred_split', p.preferred_split,
                                          'notes_for_claude', p.notes_for_claude,
                                          'session_minutes', p.session_minutes)
                from public.profile p where p.deleted_at is null order by p.created_at limit 1),
    'latest_body_weight', (select jsonb_build_object('kg', b.weight_kg, 'date', b.measured_on)
                           from public.body_weights b where b.deleted_at is null
                           order by b.measured_on desc limit 1),
    'workouts_logged', (select jsonb_build_object(
                          'total', count(*),
                          'first', min((w.started_at at time zone v_tz)::date),
                          'last',  max((w.started_at at time zone v_tz)::date))
                        from public.workouts w where w.deleted_at is null),
    'recent_workouts', coalesce((
      select jsonb_agg(x.j order by x.started_at desc)
      from (
        select w.started_at, jsonb_build_object(
          'date', (w.started_at at time zone v_tz)::date,
          'name', w.name,
          'minutes', round(extract(epoch from (w.finished_at - w.started_at)) / 60),
          'exercises', coalesce((
            select jsonb_agg(jsonb_build_object('exercise', h.exercise_name, 'sets', h.sets_summary,
                                                'best_e1rm_kg', h.best_e1rm_kg)
                             order by (select min(we.position) from public.workout_exercises we
                                       where we.workout_id = w.id and we.exercise_id = h.exercise_id
                                         and we.deleted_at is null))
            from public.exercise_history h where h.workout_id = w.id), '[]'::jsonb)) as j
        from public.workouts w
        where w.deleted_at is null
          and w.started_at >= (v_today - v_days)::timestamp at time zone v_tz
        order by w.started_at desc
        limit 40
      ) x), '[]'::jsonb),
    'weekly_sets_per_muscle', coalesce((
      select jsonb_object_agg(wk.week_start, wk.muscles order by wk.week_start desc)
      from (
        select v.week_start, jsonb_object_agg(v.muscle, v.sets order by v.sets desc) as muscles
        from public.weekly_muscle_volume v
        where v.week_start >= date_trunc('week', v_today - 21)::date
        group by v.week_start
      ) wk), '{}'::jsonb),
    'gyms', coalesce((
      select jsonb_agg(jsonb_build_object('name', g.name, 'exercises',
               (select count(*) from public.gym_exercises ge where ge.gym_id = g.id and ge.deleted_at is null))
             order by g.sort_order, g.name)
      from public.gyms g where g.deleted_at is null), '[]'::jsonb),
    'upcoming_plans', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'planned_date', s.planned_date, 'name', s.name,
                                          'created_by', s.created_by)
             order by s.planned_date)
      from public.planned_sessions s
      where s.deleted_at is null and s.status = 'planned' and s.planned_date >= v_today), '[]'::jsonb)
  );
end $$;
