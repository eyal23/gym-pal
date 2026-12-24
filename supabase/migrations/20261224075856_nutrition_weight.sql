-- Body weight for the nutrition app and connector. Weight lives in Gym Pal's public.body_weights
-- (one row per day), so Gym Pal and Nutrition share one record.
--
-- Connector (OAuth) tokens are read-only on body_weights by design (see *_claude_connector.sql).
-- Logging weight by telling Claude is part of the nutrition connector, so these two functions are
-- the one narrow exception: security definer, and they only ever touch the caller's own rows
-- (nutrition.owner(): the signed-in user, or the owner Claude set for this transaction).

create or replace function public.mcp_nutrition_log_weight(p_kg numeric, p_date date default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  u uuid := nutrition.owner();
  d date := coalesce(p_date, nutrition.today());
  r public.body_weights;
begin
  if p_kg is null or p_kg < 25 or p_kg > 350 then
    return jsonb_build_object('error', 'Weight must be between 25 and 350 kg');
  end if;
  if d > nutrition.today() + 1 then
    return jsonb_build_object('error', 'That date is in the future');
  end if;
  update public.body_weights set weight_kg = round(p_kg, 2), updated_at = now()
   where user_id = u and measured_on = d and deleted_at is null
  returning * into r;
  if not found then
    insert into public.body_weights (user_id, measured_on, weight_kg) values (u, d, round(p_kg, 2))
    returning * into r;
  end if;
  return jsonb_build_object('logged', jsonb_build_object('date', r.measured_on, 'weight_kg', r.weight_kg),
                            'recent', public.mcp_nutrition_weights(d - 27, d));
end $$;

create or replace function public.mcp_nutrition_delete_weight(p_date date) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  u uuid := nutrition.owner();
  r public.body_weights;
begin
  update public.body_weights set deleted_at = now(), updated_at = now()
   where user_id = u and measured_on = p_date and deleted_at is null
  returning * into r;
  if not found then return jsonb_build_object('error', 'No weight logged on that day'); end if;
  return jsonb_build_object('deleted', jsonb_build_object('date', r.measured_on, 'weight_kg', r.weight_kg));
end $$;

-- Weigh-ins in a range (default the last 28 days), each with the average of the 7 days up to it
-- (smooths day-to-day water swings), and the change from the first to the last average.
create or replace function public.mcp_nutrition_weights(p_from date default null, p_to date default null) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_to date := coalesce(p_to, nutrition.today());
  v_from date := coalesce(p_from, coalesce(p_to, nutrition.today()) - 27);
  rows jsonb;
begin
  perform nutrition.owner();
  select coalesce(jsonb_agg(jsonb_build_object('date', w.measured_on, 'weight_kg', w.weight_kg,
           'avg_7d', (select round(avg(x.weight_kg), 2) from public.body_weights x
                      where x.user_id = w.user_id and x.deleted_at is null
                        and x.measured_on between w.measured_on - 6 and w.measured_on))
           order by w.measured_on), '[]'::jsonb)
    into rows
    from public.body_weights w
   where w.deleted_at is null and w.user_id = nutrition.owner() and w.measured_on between v_from and v_to;
  return jsonb_strip_nulls(jsonb_build_object(
    'from', v_from, 'to', v_to, 'weigh_ins', rows,
    'latest', rows -> -1,
    'change_kg', case when jsonb_array_length(rows) >= 2
      then round((rows -> -1 ->> 'avg_7d')::numeric - (rows -> 0 ->> 'avg_7d')::numeric, 2) end));
end $$;

-- Day and summary now include weight.
create or replace function public.mcp_nutrition_day(p_date date default null) returns jsonb
language plpgsql stable set search_path = '' as $$
declare d date := coalesce(p_date, nutrition.today());
begin
  perform nutrition.owner();
  return nutrition.day_json(d) || jsonb_strip_nulls(jsonb_build_object('weight_kg',
    (select w.weight_kg from public.body_weights w where w.user_id = nutrition.owner()
      and w.measured_on = d and w.deleted_at is null)));
end $$;

do $$
declare f text;
begin
  foreach f in array array['public.mcp_nutrition_log_weight(numeric, date)', 'public.mcp_nutrition_delete_weight(date)',
                           'public.mcp_nutrition_weights(date, date)']
  loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, claude_agent, service_role', f);
  end loop;
end $$;
