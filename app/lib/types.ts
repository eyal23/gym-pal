// Hand-written until the Supabase project exists; then replace with:
//   npx supabase gen types typescript --project-id <ref> > lib/database.types.ts
export type SetType = 'warmup' | 'normal' | 'drop' | 'failure';

export type Exercise = {
  id: string;
  user_id: string | null;
  name: string;
  equipment: string;
  primary_muscle: string;
  secondary_muscles: string[];
  tracking_type: string;
  uses_bodyweight: boolean;
  archived: boolean;
  deleted_at: string | null;
};
