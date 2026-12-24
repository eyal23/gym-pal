import { createClient } from '@supabase/supabase-js';
import { demoAuth } from './demo.js';

// Public values: the publishable key is meant for clients, and the food log is behind row level
// security (each signed-in person sees only their own rows; signed-out visitors see nothing).
const URL = 'https://ncrjzzuypvvzvxsrhxea.supabase.co';
const KEY = 'sb_publishable_RW6I4p1gvUUuc_Si8RVnOA_GbJJ95uF';

export const isDemo = new URLSearchParams(location.search).has('demo');

export const supabase = createClient(URL, KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
export const auth = isDemo ? demoAuth : supabase.auth;
