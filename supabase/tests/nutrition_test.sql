-- Nutrition: each person sees only their own food log; the app and the connector can log, edit and
-- remove entries; Claude (claude_agent) works for one owner; weight goes into Gym Pal's body_weights.
begin;

insert into auth.users (id) values
  ('00000000-0000-0000-0000-0000000000d1'),
  ('00000000-0000-0000-0000-0000000000d2');
insert into public.profile (user_id, timezone) values
  ('00000000-0000-0000-0000-0000000000d1', 'Asia/Jerusalem'),
  ('00000000-0000-0000-0000-0000000000d2', 'UTC');

create or replace function pg_temp.expect_error(sql text, label text) returns void language plpgsql as $$
begin
  begin
    execute sql;
  exception when others then
    raise notice 'ok (blocked): %', label;
    return;
  end;
  raise exception 'FAIL: expected an error for %', label;
end $$;

create or replace function pg_temp.expect(cond boolean, label text) returns void language plpgsql as $$
begin
  if not cond then raise exception 'FAIL: %', label; end if;
  raise notice 'ok: %', label;
end $$;

grant execute on all functions in schema pg_temp to authenticated, claude_agent, anon;

-- ---------- D1 in the app ----------
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d1', true);
select set_config('request.jwt.claims', '{}', true);
insert into public.nutrition_targets (starts_on, kcal, protein_g, carbs_g, fat_g) values ('2026-01-01', 2000, 170, 195, 60);
insert into public.nutrition_entries (eaten_on, meal, name, kcal, protein_g, carbs_g, fat_g)
  values ('2026-12-01', 'lunch', 'Chicken breast', 248, 46.5, 0, 5.4);
select pg_temp.expect((select count(*) from public.nutrition_entries) = 1, 'app adds an entry through the view');
select pg_temp.expect((select source from nutrition.entries) = 'app' and (select created_by from nutrition.entries) = 'user', 'app entry stamped user/app');
select pg_temp.expect((select kcal from public.nutrition_days where eaten_on = '2026-12-01') = 248
  and (select target_kcal from public.nutrition_days where eaten_on = '2026-12-01') = 2000, 'day totals carry the target');
select pg_temp.expect_error($$delete from public.nutrition_entries$$, 'app cannot hard-delete entries');
select pg_temp.expect((public.mcp_nutrition_log_weight(82.4, '2026-12-01') -> 'logged' ->> 'weight_kg')::numeric = 82.4, 'app logs weight');
select pg_temp.expect((select weight_kg from public.body_weights where measured_on = '2026-12-01' and deleted_at is null) = 82.4, 'weight stored in body_weights');

-- ---------- D1 through the connector (OAuth token) ----------
select set_config('request.jwt.claims', '{"client_id":"claude"}', true);
select pg_temp.expect(jsonb_array_length(public.mcp_nutrition_log(
  '[{"name":"Protein shake","kcal":210,"protein_g":33,"date":"2026-12-01","time":"08:30"}]') -> 'logged') = 1, 'connector logs food');
select pg_temp.expect((select meal from nutrition.entries where name = 'Protein shake') = 'breakfast', 'meal from the time');
select pg_temp.expect((select source from nutrition.entries where name = 'Protein shake') = 'claude', 'connector entry marked claude');
select pg_temp.expect((public.mcp_nutrition_day('2026-12-01') -> 'totals' ->> 'kcal')::numeric = 458, 'day total adds up');
select pg_temp.expect((public.mcp_nutrition_day('2026-12-01') ->> 'weight_kg')::numeric = 82.4, 'day shows the weight');
select pg_temp.expect((public.mcp_nutrition_log_weight(82.0, '2026-12-01') -> 'logged' ->> 'weight_kg')::numeric = 82.0, 'connector replaces the day''s weight');
select pg_temp.expect((select count(*) from public.body_weights where measured_on = '2026-12-01' and deleted_at is null) = 1, 'still one weigh-in per day');
select pg_temp.expect(public.mcp_nutrition_log_weight(5, null) ? 'error', 'silly weight refused');
select pg_temp.expect_error($$insert into public.body_weights (measured_on, weight_kg) values ('2026-12-02', 80)$$, 'connector still cannot write body_weights directly');

select pg_temp.expect(public.mcp_nutrition_save_food('{"name":"Greek yogurt","barcode":"7290000000001","serving_quantity":100,"serving_unit":"g","kcal":95,"protein_g":10}') ? 'saved', 'connector saves a food with a barcode');
select pg_temp.expect((public.mcp_nutrition_food_by_barcode('7290000000001') ->> 'name') = 'Greek yogurt', 'food found by barcode');
select pg_temp.expect(public.mcp_nutrition_save_food('{"name":"Greek yogurt 0%","barcode":"7290000000001","kcal":60}') ? 'updated', 'same barcode updates, no duplicate');
select pg_temp.expect((public.mcp_nutrition_log('[{"saved_food":"7290000000001","servings":1.5,"date":"2026-12-01"}]') -> 'logged' -> 0 ->> 'kcal')::numeric = 90, 'log by barcode scales the serving');
select pg_temp.expect_error($$select public.mcp_nutrition_save_food('{"name":"Bad","barcode":"abc","kcal":1}')$$, 'bad barcode refused');

-- ---------- D2 sees nothing of D1 ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d2', true);
select set_config('request.jwt.claims', '{}', true);
select pg_temp.expect((select count(*) from public.nutrition_entries) = 0, 'other user sees no entries');
select pg_temp.expect((select count(*) from public.nutrition_days) = 0, 'other user sees no day totals');
select pg_temp.expect(jsonb_array_length(public.mcp_nutrition_weights('2026-01-01', '2026-12-31') -> 'weigh_ins') = 0, 'other user sees no weights');
select pg_temp.expect(public.mcp_nutrition_food_by_barcode('7290000000001') is null, 'other user does not see the saved barcode');
select pg_temp.expect(public.mcp_nutrition_delete_entry((select '00000000-0000-0000-0000-000000000000'::uuid)) ? 'error', 'other user cannot delete');
update public.nutrition_entries set kcal = 1;
reset role;
select pg_temp.expect((select min(kcal) from nutrition.entries) > 1, 'other user''s update touched nothing');

-- ---------- Claude in chats (claude_agent) ----------
set local role claude_agent;
select set_config('request.jwt.claim.sub', '', true);
select set_config('gympal.owner_id', '00000000-0000-0000-0000-0000000000d1', true);
select pg_temp.expect((public.mcp_nutrition_summary('2026-11-25', '2026-12-01') ->> 'days_logged')::int = 1, 'Claude reads the summary');
select pg_temp.expect((select created_by from nutrition.entries e, lateral (select public.mcp_nutrition_log('[{"name":"Apple","kcal":95,"date":"2026-12-01"}]')) x where e.name = 'Apple') = 'claude', 'Claude logs as claude');
select pg_temp.expect_error($$delete from nutrition.entries$$, 'Claude cannot hard-delete');
reset role;

-- ---------- anon ----------
set local role anon;
select pg_temp.expect_error($$select * from public.nutrition_entries$$, 'anon cannot read entries');
select pg_temp.expect_error($$select public.mcp_nutrition_log_weight(80, null)$$, 'anon cannot log weight');
reset role;

select 'ALL NUTRITION TESTS PASSED';
rollback;
