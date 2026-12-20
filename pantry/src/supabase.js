import { createClient } from '@supabase/supabase-js';
import { demoClient } from './demo.js';

// Public values: the publishable key is meant for clients, and the pantry is behind row level
// security (each signed-in person sees only their own rows; signed-out visitors see nothing).
const URL = 'https://ncrjzzuypvvzvxsrhxea.supabase.co';
const KEY = 'sb_publishable_RW6I4p1gvUUuc_Si8RVnOA_GbJJ95uF';

export const isDemo = new URLSearchParams(location.search).has('demo');

export const supabase = isDemo
  ? demoClient
  : createClient(URL, KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
