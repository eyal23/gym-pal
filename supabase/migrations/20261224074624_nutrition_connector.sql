-- Functions behind the nutrition connector (supabase/functions/nutrition-mcp) and usable by Claude
-- in chats (claude_agent with gympal.owner_id set). All run with the caller's rights
-- (security invoker), so row level security decides what each caller can see and write.
-- Each returns jsonb. Dates are the person's own days, in their Gym Pal profile's time zone.

-- The person whose data this is: the signed-in user, or the owner Claude set for this transaction.
create or replace function nutrition.owner() returns uuid
language plpgsql stable set search_path = '' as $$
declare u uuid := public.current_owner();
begin
  if u is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  return u;
end $$;

create or replace function nutrition.tz() returns text
language sql stable set search_path = '' as $$
  select coalesce((select p.timezone from public.profile p
                   where p.user_id = nutrition.owner() and p.deleted_at is null
                   order by p.created_at limit 1), 'UTC')
$$;

create or replace function nutrition.today() returns date
language sql stable set search_path = '' as $$
  select (now() at time zone nutrition.tz())::date
$$;

-- Meal from a local time of day: before 11 breakfast, before 16 lunch, before 22 dinner, else snack.
create or replace function nutrition.meal_for(p_time time) returns text
language sql immutable set search_path = '' as $$
  select case when p_time is null then 'snack'
              when p_time >= '04:00' and p_time < '11:00' then 'breakfast'
              when p_time >= '11:00' and p_time < '16:00' then 'lunch'
              when p_time >= '16:00' and p_time < '22:00' then 'dinner'
              else 'snack' end
$$;

create or replace function nutrition.entry_json(e nutrition.entries) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', e.id, 'date', e.eaten_on,
    'time', to_char(e.eaten_at at time zone nutrition.tz(), 'HH24:MI'),
    'meal', e.meal, 'name', e.name, 'quantity', e.quantity, 'unit', e.unit,
    'kcal', e.kcal, 'protein_g', e.protein_g, 'carbs_g', e.carbs_g, 'fat_g', e.fat_g,
    'notes', e.notes, 'saved_food_id', e.food_id))
$$;

create or replace function nutrition.food_json(f nutrition.foods) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', f.id, 'name', f.name, 'serving_quantity', f.serving_quantity, 'serving_unit', f.serving_unit,
    'kcal', f.kcal, 'protein_g', f.protein_g, 'carbs_g', f.carbs_g, 'fat_g', f.fat_g, 'notes', f.notes))
$$;

-- Target that applies on a day (null when none).
create or replace function nutrition.target_on(p_date date) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object('since', t.starts_on, 'kcal', t.kcal, 'protein_g', t.protein_g,
                                              'carbs_g', t.carbs_g, 'fat_g', t.fat_g, 'notes', t.notes))
  from nutrition.targets t
  where t.deleted_at is null and t.starts_on <= p_date
  order by t.starts_on desc limit 1
$$;

-- One day: every entry by meal, totals, the target and what is left.
create or replace function nutrition.day_json(p_date date) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  tot record;
  tgt jsonb := nutrition.target_on(p_date);
  meals jsonb;
begin
  select count(*)::int as items,
         coalesce(round(sum(kcal), 0), 0) as kcal,
         coalesce(round(sum(protein_g), 1), 0) as protein_g,
         coalesce(round(sum(carbs_g), 1), 0) as carbs_g,
         coalesce(round(sum(fat_g), 1), 0) as fat_g,
         count(*) filter (where carbs_g is null or fat_g is null)::int as missing_macros
    into tot
    from nutrition.entries where eaten_on = p_date and deleted_at is null;

  select coalesce(jsonb_object_agg(meal, items), '{}'::jsonb) into meals from (
    select e.meal, jsonb_agg(nutrition.entry_json(e) order by e.eaten_at nulls last, e.created_at) as items
    from nutrition.entries e where e.eaten_on = p_date and e.deleted_at is null
    group by e.meal
  ) m;

  return jsonb_strip_nulls(jsonb_build_object(
    'date', p_date,
    'weekday', trim(to_char(p_date, 'Day')),
    'totals', jsonb_build_object('items', tot.items, 'kcal', tot.kcal, 'protein_g', tot.protein_g,
                                 'carbs_g', tot.carbs_g, 'fat_g', tot.fat_g),
    'items_missing_carbs_or_fat', nullif(tot.missing_macros, 0),
    'target', tgt,
    'remaining', case when tgt is null then null else jsonb_strip_nulls(jsonb_build_object(
        'kcal', (tgt->>'kcal')::numeric - tot.kcal,
        'protein_g', (tgt->>'protein_g')::numeric - tot.protein_g,
        'carbs_g', (tgt->>'carbs_g')::numeric - tot.carbs_g,
        'fat_g', (tgt->>'fat_g')::numeric - tot.fat_g)) end,
    'meals', meals));
end $$;

-- Saved food by id or name (case-insensitive, exact first, then a single partial match).
create or replace function nutrition.resolve_food(p text) returns nutrition.foods
language plpgsql stable set search_path = '' as $$
declare f nutrition.foods;
begin
  if p is null or trim(p) = '' then return null; end if;
  if p ~* '^[0-9a-f-]{36}$' then
    select * into f from nutrition.foods where id = p::uuid and deleted_at is null;
    if found then return f; end if;
  end if;
  select * into f from nutrition.foods where deleted_at is null and lower(trim(name)) = lower(trim(p));
  if found then return f; end if;
  if (select count(*) from nutrition.foods where deleted_at is null and name ilike '%' || trim(p) || '%') = 1 then
    select * into f from nutrition.foods where deleted_at is null and name ilike '%' || trim(p) || '%';
    return f;
  end if;
  return null;
end $$;

-- ---------------------------------------------------------------------------
-- Tools
-- ---------------------------------------------------------------------------

-- Log one or more items. Each item: name + kcal (+ protein_g, carbs_g, fat_g, quantity, unit), or a
-- saved food (+ servings). Optional date (default today), time (HH:MM), meal (default from the time).
create or replace function public.mcp_nutrition_log(p_items jsonb) returns jsonb
language plpgsql volatile set search_path = '' as $$
declare
  it jsonb;
  f nutrition.foods;
  v_servings numeric;
  v_date date;
  v_time time;
  v_meal text;
  v_today date := nutrition.today();
  v_tz text := nutrition.tz();
  e nutrition.entries;
  logged jsonb := '[]'::jsonb;
  dates date[] := '{}';
  v_source text := case when current_user = 'claude_agent' then 'claude'
                        when coalesce(auth.jwt() ->> 'client_id', '') <> '' then 'claude' else 'app' end;
begin
  perform nutrition.owner();
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    return jsonb_build_object('error', 'items must be a non-empty array');
  end if;
  if jsonb_array_length(p_items) > 40 then
    return jsonb_build_object('error', 'At most 40 items per call');
  end if;

  for it in select * from jsonb_array_elements(p_items) loop
    f := null;
    if it ? 'saved_food' and nullif(it->>'saved_food', '') is not null then
      f := nutrition.resolve_food(it->>'saved_food');
      if f.id is null then
        raise exception 'No saved food matches "%". Call list_saved_foods, or log it with its macros.', it->>'saved_food';
      end if;
    end if;
    v_servings := coalesce((it->>'servings')::numeric, 1);
    v_date := coalesce((it->>'date')::date, v_today);
    v_time := nullif(it->>'time', '')::time;
    v_meal := coalesce(nullif(it->>'meal', ''),
                       nutrition.meal_for(coalesce(v_time,
                         case when v_date = v_today then (now() at time zone v_tz)::time end)));

    if f.id is null and (it->>'kcal') is null then
      raise exception 'Item "%" needs kcal (or a saved_food).', coalesce(it->>'name', '?');
    end if;

    insert into nutrition.entries (eaten_on, eaten_at, meal, name, quantity, unit, kcal, protein_g, carbs_g, fat_g,
                                   food_id, notes, source)
    values (
      v_date,
      case when v_time is null then null else (v_date + v_time) at time zone v_tz end,
      v_meal,
      coalesce(nullif(trim(it->>'name'), ''), f.name),
      coalesce((it->>'quantity')::numeric, case when f.id is not null then
               coalesce(v_servings * f.serving_quantity, v_servings) end),
      coalesce(nullif(it->>'unit', ''), case when f.id is not null then
               coalesce(f.serving_unit, case when f.serving_quantity is null then 'serving' end) end),
      coalesce((it->>'kcal')::numeric, round(f.kcal * v_servings, 1)),
      coalesce((it->>'protein_g')::numeric, round(f.protein_g * v_servings, 1)),
      coalesce((it->>'carbs_g')::numeric, round(f.carbs_g * v_servings, 1)),
      coalesce((it->>'fat_g')::numeric, round(f.fat_g * v_servings, 1)),
      f.id,
      nullif(trim(it->>'notes'), ''),
      v_source)
    returning * into e;
    logged := logged || nutrition.entry_json(e);
    if not v_date = any(dates) then dates := dates || v_date; end if;
  end loop;

  return jsonb_build_object(
    'logged', logged,
    'days', (select jsonb_agg(nutrition.day_json(d) - 'meals' order by d) from unnest(dates) d));
end $$;

-- Change fields of one entry. Keys: date, time, meal, name, quantity, unit, kcal, protein_g, carbs_g,
-- fat_g, notes. A key set to null clears that field (except name, kcal, date, meal).
create or replace function public.mcp_nutrition_update_entry(p_id uuid, p_changes jsonb) returns jsonb
language plpgsql volatile set search_path = '' as $$
declare
  e nutrition.entries;
  old_date date;
  v_tz text := nutrition.tz();
  v_date date;
  v_time time;
begin
  perform nutrition.owner();
  select * into e from nutrition.entries where id = p_id and deleted_at is null;
  if not found then return jsonb_build_object('error', 'Entry not found'); end if;
  old_date := e.eaten_on;
  v_date := coalesce((p_changes->>'date')::date, e.eaten_on);
  v_time := case when p_changes ? 'time' then nullif(p_changes->>'time', '')::time
                 else (e.eaten_at at time zone v_tz)::time end;

  update nutrition.entries set
    eaten_on  = v_date,
    eaten_at  = case when v_time is null then null else (v_date + v_time) at time zone v_tz end,
    meal      = coalesce(nullif(p_changes->>'meal', ''), meal),
    name      = coalesce(nullif(trim(p_changes->>'name'), ''), name),
    quantity  = case when p_changes ? 'quantity' then (p_changes->>'quantity')::numeric else quantity end,
    unit      = case when p_changes ? 'unit' then nullif(p_changes->>'unit', '') else unit end,
    kcal      = coalesce((p_changes->>'kcal')::numeric, kcal),
    protein_g = case when p_changes ? 'protein_g' then (p_changes->>'protein_g')::numeric else protein_g end,
    carbs_g   = case when p_changes ? 'carbs_g' then (p_changes->>'carbs_g')::numeric else carbs_g end,
    fat_g     = case when p_changes ? 'fat_g' then (p_changes->>'fat_g')::numeric else fat_g end,
    notes     = case when p_changes ? 'notes' then nullif(trim(p_changes->>'notes'), '') else notes end
  where id = p_id
  returning * into e;

  return jsonb_build_object('updated', nutrition.entry_json(e),
    'days', (select jsonb_agg(nutrition.day_json(d) - 'meals' order by d)
             from (select distinct unnest(array[old_date, e.eaten_on]) d) x));
end $$;

create or replace function public.mcp_nutrition_delete_entry(p_id uuid) returns jsonb
language plpgsql volatile set search_path = '' as $$
declare e nutrition.entries;
begin
  perform nutrition.owner();
  update nutrition.entries set deleted_at = now() where id = p_id and deleted_at is null returning * into e;
  if not found then return jsonb_build_object('error', 'Entry not found'); end if;
  return jsonb_build_object('deleted', nutrition.entry_json(e), 'day', nutrition.day_json(e.eaten_on) - 'meals');
end $$;

create or replace function public.mcp_nutrition_day(p_date date default null) returns jsonb
language plpgsql stable set search_path = '' as $$
begin
  perform nutrition.owner();
  return nutrition.day_json(coalesce(p_date, nutrition.today()));
end $$;

-- Per-day totals for a range (default: the last 7 days ending today), averages over the days that
-- have entries, and the average against each day's target.
create or replace function public.mcp_nutrition_summary(p_from date default null, p_to date default null) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_to date := coalesce(p_to, nutrition.today());
  v_from date := coalesce(p_from, coalesce(p_to, nutrition.today()) - 6);
  days jsonb;
  v_avg jsonb;
begin
  perform nutrition.owner();
  if v_to < v_from then return jsonb_build_object('error', 'to is before from'); end if;
  if v_to - v_from > 366 then return jsonb_build_object('error', 'At most one year per call'); end if;

  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
           'date', d.eaten_on, 'weekday', trim(to_char(d.eaten_on, 'Dy')), 'items', d.items,
           'kcal', d.kcal, 'protein_g', d.protein_g, 'carbs_g', d.carbs_g, 'fat_g', d.fat_g,
           'target_kcal', d.target_kcal, 'target_protein_g', d.target_protein_g)) order by d.eaten_on), '[]'::jsonb),
         jsonb_strip_nulls(jsonb_build_object(
           'kcal', round(avg(d.kcal), 0), 'protein_g', round(avg(d.protein_g), 1),
           'carbs_g', round(avg(d.carbs_g), 1), 'fat_g', round(avg(d.fat_g), 1),
           'target_kcal', round(avg(d.target_kcal), 0), 'target_protein_g', round(avg(d.target_protein_g), 1),
           'target_carbs_g', round(avg(d.target_carbs_g), 1), 'target_fat_g', round(avg(d.target_fat_g), 1),
           'days_over_kcal_target', count(*) filter (where d.kcal > d.target_kcal),
           'days_protein_target_met', count(*) filter (where d.protein_g >= d.target_protein_g)))
    into days, v_avg
    from nutrition.day_totals d
   where d.eaten_on between v_from and v_to;

  return jsonb_build_object('from', v_from, 'to', v_to, 'days_in_range', v_to - v_from + 1,
                            'days_logged', jsonb_array_length(days),
                            'average_per_logged_day', v_avg, 'days', days);
end $$;

-- Past entries whose name matches, newest first (to reuse macros: "same shake as yesterday").
create or replace function public.mcp_nutrition_find_entries(p_search text, p_limit integer default 20) returns jsonb
language plpgsql stable set search_path = '' as $$
begin
  perform nutrition.owner();
  return coalesce((select jsonb_agg(nutrition.entry_json(e) order by e.eaten_on desc, e.created_at desc)
    from (select * from nutrition.entries
          where deleted_at is null and name ilike '%' || trim(coalesce(p_search, '')) || '%'
          order by eaten_on desc, created_at desc
          limit least(greatest(coalesce(p_limit, 20), 1), 100)) e), '[]'::jsonb);
end $$;

create or replace function public.mcp_nutrition_list_foods(p_search text default null) returns jsonb
language plpgsql stable set search_path = '' as $$
begin
  perform nutrition.owner();
  return coalesce((select jsonb_agg(nutrition.food_json(f) order by f.name)
    from nutrition.foods f
    where f.deleted_at is null and (p_search is null or f.name ilike '%' || trim(p_search) || '%')), '[]'::jsonb);
end $$;

-- Save a food (or update the one with the same name). Macros are per serving.
create or replace function public.mcp_nutrition_save_food(p_food jsonb) returns jsonb
language plpgsql volatile set search_path = '' as $$
declare f nutrition.foods;
begin
  perform nutrition.owner();
  if nullif(trim(p_food->>'name'), '') is null or (p_food->>'kcal') is null then
    return jsonb_build_object('error', 'name and kcal are required');
  end if;
  select * into f from nutrition.foods where deleted_at is null and lower(trim(name)) = lower(trim(p_food->>'name'));
  if found then
    update nutrition.foods set
      name = trim(p_food->>'name'),
      serving_quantity = case when p_food ? 'serving_quantity' then (p_food->>'serving_quantity')::numeric else serving_quantity end,
      serving_unit = case when p_food ? 'serving_unit' then nullif(p_food->>'serving_unit', '') else serving_unit end,
      kcal = (p_food->>'kcal')::numeric,
      protein_g = case when p_food ? 'protein_g' then (p_food->>'protein_g')::numeric else protein_g end,
      carbs_g = case when p_food ? 'carbs_g' then (p_food->>'carbs_g')::numeric else carbs_g end,
      fat_g = case when p_food ? 'fat_g' then (p_food->>'fat_g')::numeric else fat_g end,
      notes = case when p_food ? 'notes' then nullif(trim(p_food->>'notes'), '') else notes end
    where id = f.id returning * into f;
    return jsonb_build_object('updated', nutrition.food_json(f));
  end if;
  insert into nutrition.foods (name, serving_quantity, serving_unit, kcal, protein_g, carbs_g, fat_g, notes)
  values (trim(p_food->>'name'), (p_food->>'serving_quantity')::numeric, nullif(p_food->>'serving_unit', ''),
          (p_food->>'kcal')::numeric, (p_food->>'protein_g')::numeric, (p_food->>'carbs_g')::numeric,
          (p_food->>'fat_g')::numeric, nullif(trim(p_food->>'notes'), ''))
  returning * into f;
  return jsonb_build_object('saved', nutrition.food_json(f));
end $$;

create or replace function public.mcp_nutrition_delete_food(p_food text) returns jsonb
language plpgsql volatile set search_path = '' as $$
declare f nutrition.foods := nutrition.resolve_food(p_food);
begin
  perform nutrition.owner();
  if f.id is null then return jsonb_build_object('error', 'No saved food matches'); end if;
  update nutrition.foods set deleted_at = now() where id = f.id;
  return jsonb_build_object('deleted', nutrition.food_json(f));
end $$;

-- Targets: all of them, newest first, and the one in force today.
create or replace function public.mcp_nutrition_targets() returns jsonb
language plpgsql stable set search_path = '' as $$
begin
  perform nutrition.owner();
  return jsonb_build_object('today', nutrition.target_on(nutrition.today()),
    'history', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'since', starts_on, 'kcal', kcal, 'protein_g', protein_g, 'carbs_g', carbs_g, 'fat_g', fat_g, 'notes', notes))
        order by starts_on desc) from nutrition.targets where deleted_at is null), '[]'::jsonb));
end $$;

-- Set daily targets from a date on (default today). Replaces a target that starts the same day.
create or replace function public.mcp_nutrition_set_targets(p_target jsonb) returns jsonb
language plpgsql volatile set search_path = '' as $$
declare v_start date;
begin
  perform nutrition.owner();
  if (p_target->>'kcal') is null then return jsonb_build_object('error', 'kcal is required'); end if;
  v_start := coalesce((p_target->>'starts_on')::date, nutrition.today());
  update nutrition.targets set deleted_at = now() where starts_on = v_start and deleted_at is null;
  insert into nutrition.targets (starts_on, kcal, protein_g, carbs_g, fat_g, notes)
  values (v_start, (p_target->>'kcal')::numeric, (p_target->>'protein_g')::numeric, (p_target->>'carbs_g')::numeric,
          (p_target->>'fat_g')::numeric, nullif(trim(p_target->>'notes'), ''));
  return public.mcp_nutrition_targets();
end $$;

-- ---------------------------------------------------------------------------
-- Grants: signed-in people (app and connector) and Claude in chats. RLS does the rest.
-- ---------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'nutrition.owner()', 'nutrition.tz()', 'nutrition.today()', 'nutrition.meal_for(time)',
    'nutrition.entry_json(nutrition.entries)', 'nutrition.food_json(nutrition.foods)',
    'nutrition.target_on(date)', 'nutrition.day_json(date)', 'nutrition.resolve_food(text)',
    'public.mcp_nutrition_log(jsonb)', 'public.mcp_nutrition_update_entry(uuid, jsonb)',
    'public.mcp_nutrition_delete_entry(uuid)', 'public.mcp_nutrition_day(date)',
    'public.mcp_nutrition_summary(date, date)', 'public.mcp_nutrition_find_entries(text, integer)',
    'public.mcp_nutrition_list_foods(text)', 'public.mcp_nutrition_save_food(jsonb)',
    'public.mcp_nutrition_delete_food(text)', 'public.mcp_nutrition_targets()',
    'public.mcp_nutrition_set_targets(jsonb)']
  loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, claude_agent, service_role', f);
  end loop;
end $$;
