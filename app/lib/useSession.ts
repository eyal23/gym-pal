import type { Session } from '@supabase/supabase-js';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { isDemo } from './demo';
import { supabase } from './supabase';

// Refresh the auth token only while the app is in the foreground.
if (!isDemo)
  AppState.addEventListener('change', (state) => {
    if (state === 'active') supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });

const DEMO_SESSION = { user: { id: 'demo', email: 'demo@gym-pal.local' } } as unknown as Session;

export function useSession() {
  const [session, setSession] = useState<Session | null>(isDemo ? DEMO_SESSION : null);
  const [loading, setLoading] = useState(!isDemo);

  useEffect(() => {
    if (isDemo) return;
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  return { session, loading };
}
