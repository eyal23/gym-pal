-- Barcodes on saved foods: a product scanned in the app (or looked up by Claude) is saved once with
-- its barcode and macros per serving, so the next scan finds it without asking Open Food Facts.

alter table nutrition.foods add column barcode text check (barcode is null or barcode ~ '^[0-9]{6,14}$');
create unique index foods_user_barcode_uidx on nutrition.foods (user_id, barcode)
  where deleted_at is null and barcode is not null;

create or replace view public.nutrition_foods with (security_invoker = true) as
select id, name, serving_quantity, serving_unit, kcal, protein_g, carbs_g, fat_g, notes,
       created_by, created_at, updated_at, deleted_at, barcode
from nutrition.foods;

create or replace function nutrition.food_json(f nutrition.foods) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', f.id, 'name', f.name, 'serving_quantity', f.serving_quantity, 'serving_unit', f.serving_unit,
    'kcal', f.kcal, 'protein_g', f.protein_g, 'carbs_g', f.carbs_g, 'fat_g', f.fat_g, 'notes', f.notes,
    'barcode', f.barcode))
$$;

-- Saved food by id, barcode or name.
create or replace function nutrition.resolve_food(p text) returns nutrition.foods
language plpgsql stable set search_path = '' as $$
declare f nutrition.foods;
begin
  if p is null or trim(p) = '' then return null; end if;
  if p ~* '^[0-9a-f-]{36}$' then
    select * into f from nutrition.foods where id = p::uuid and deleted_at is null;
    if found then return f; end if;
  end if;
  if trim(p) ~ '^[0-9]{6,14}$' then
    select * into f from nutrition.foods where barcode = trim(p) and deleted_at is null;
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

-- The caller's saved food with this barcode, or null.
create or replace function public.mcp_nutrition_food_by_barcode(p_code text) returns jsonb
language plpgsql stable set search_path = '' as $$
begin
  perform nutrition.owner();
  return (select nutrition.food_json(f) from nutrition.foods f
          where f.deleted_at is null and f.barcode = trim(p_code) limit 1);
end $$;

-- save_food: also takes barcode; matches an existing saved food by barcode first, then by name.
create or replace function public.mcp_nutrition_save_food(p_food jsonb) returns jsonb
language plpgsql volatile set search_path = '' as $$
declare
  f nutrition.foods;
  v_code text := nullif(trim(p_food->>'barcode'), '');
begin
  perform nutrition.owner();
  if nullif(trim(p_food->>'name'), '') is null or (p_food->>'kcal') is null then
    return jsonb_build_object('error', 'name and kcal are required');
  end if;
  if v_code is not null then
    select * into f from nutrition.foods where deleted_at is null and barcode = v_code;
  end if;
  if f.id is null then
    select * into f from nutrition.foods where deleted_at is null and lower(trim(name)) = lower(trim(p_food->>'name'));
  end if;
  if f.id is not null then
    update nutrition.foods set
      name = trim(p_food->>'name'),
      serving_quantity = case when p_food ? 'serving_quantity' then (p_food->>'serving_quantity')::numeric else serving_quantity end,
      serving_unit = case when p_food ? 'serving_unit' then nullif(p_food->>'serving_unit', '') else serving_unit end,
      kcal = (p_food->>'kcal')::numeric,
      protein_g = case when p_food ? 'protein_g' then (p_food->>'protein_g')::numeric else protein_g end,
      carbs_g = case when p_food ? 'carbs_g' then (p_food->>'carbs_g')::numeric else carbs_g end,
      fat_g = case when p_food ? 'fat_g' then (p_food->>'fat_g')::numeric else fat_g end,
      notes = case when p_food ? 'notes' then nullif(trim(p_food->>'notes'), '') else notes end,
      barcode = coalesce(v_code, barcode)
    where id = f.id returning * into f;
    return jsonb_build_object('updated', nutrition.food_json(f));
  end if;
  insert into nutrition.foods (name, serving_quantity, serving_unit, kcal, protein_g, carbs_g, fat_g, notes, barcode)
  values (trim(p_food->>'name'), (p_food->>'serving_quantity')::numeric, nullif(p_food->>'serving_unit', ''),
          (p_food->>'kcal')::numeric, (p_food->>'protein_g')::numeric, (p_food->>'carbs_g')::numeric,
          (p_food->>'fat_g')::numeric, nullif(trim(p_food->>'notes'), ''), v_code)
  returning * into f;
  return jsonb_build_object('saved', nutrition.food_json(f));
end $$;

revoke execute on function public.mcp_nutrition_food_by_barcode(text) from public, anon;
grant execute on function public.mcp_nutrition_food_by_barcode(text) to authenticated, claude_agent, service_role;
