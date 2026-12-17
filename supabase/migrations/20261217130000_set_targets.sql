-- Targets on logged sets. When a workout starts from a routine or a Claude plan, the app copies each
-- planned set's targets onto the logged set, so "planned vs done" stays readable even if the plan
-- changes later or sets are added and reordered during the session.
alter table public.sets
  add column target_reps_min  integer      check (target_reps_min >= 0),
  add column target_reps_max  integer      check (target_reps_max >= 0),
  add column target_weight_kg numeric(6,2) check (target_weight_kg >= 0),
  add column target_rpe       numeric(3,1) check (target_rpe between 1 and 10),
  add constraint sets_target_reps_order check (target_reps_min is null or target_reps_max is null or target_reps_min <= target_reps_max);

comment on column public.sets.target_reps_min is 'Copied from the routine/plan set when the workout started; null for free sets.';
