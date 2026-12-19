import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, Text, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { Button, Card } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { C, S, T } from '@/lib/theme';
import { useSession } from '@/lib/useSession';
import SignIn from '../sign-in';

// Consent page for the Claude connector (Supabase Auth OAuth 2.1 server).
// Supabase sends people here with ?authorization_id=... when Claude (or another MCP client) asks to
// connect. They sign in to their own Gym Pal account if needed, see who is asking, and allow or deny.
// The root layout renders this page on its own (no local database, no sync).

type Details = {
  clientName: string;
  redirectHost: string;
  email: string;
  scope: string;
};

function go(url: string) {
  if (Platform.OS === 'web' && typeof window !== 'undefined') window.location.assign(url);
}

export default function OAuthConsent() {
  const { authorization_id } = useLocalSearchParams<{ authorization_id?: string }>();
  const { session, loading } = useSession();
  const [details, setDetails] = useState<Details | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'allow' | 'deny' | null>(null);

  useEffect(() => {
    if (!session || !authorization_id) return;
    let alive = true;
    (async () => {
      const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(authorization_id);
      if (!alive) return;
      if (error) return setError(error.message);
      if ('redirect_url' in data) return go(data.redirect_url); // already allowed earlier
      let redirectHost = data.redirect_uri;
      try {
        redirectHost = new URL(data.redirect_uri).host;
      } catch {}
      setDetails({ clientName: data.client.name || 'An app', redirectHost, email: data.user.email, scope: data.scope });
    })();
    return () => {
      alive = false;
    };
  }, [session, authorization_id]);

  async function decide(allow: boolean) {
    if (!authorization_id) return;
    setBusy(allow ? 'allow' : 'deny');
    setError(null);
    const { data, error } = allow
      ? await supabase.auth.oauth.approveAuthorization(authorization_id, { skipBrowserRedirect: true })
      : await supabase.auth.oauth.denyAuthorization(authorization_id, { skipBrowserRedirect: true });
    if (error) {
      setBusy(null);
      return setError(error.message);
    }
    go(data.redirect_url);
  }

  if (!authorization_id)
    return (
      <Centered>
        <Text style={T.heading}>Nothing to approve</Text>
        <Text style={T.dim}>This page opens when you connect Gym Pal to Claude.</Text>
      </Centered>
    );

  if (loading) return <Centered><ActivityIndicator color={C.volt} /></Centered>;

  if (!session)
    return (
      <View style={{ flex: 1, backgroundColor: C.bg }}>
        <View style={{ paddingTop: S.xl, paddingHorizontal: S.xl }}>
          <Text style={[T.dim, { textAlign: 'center' }]}>Sign in to your Gym Pal account to connect it to Claude.</Text>
        </View>
        <SignIn />
      </View>
    );

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: S.xl, gap: S.lg }}>
      <View style={{ alignItems: 'center', gap: S.sm }}>
        <View style={{ width: 64, height: 64, borderRadius: 20, backgroundColor: C.volt, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="dumbbell" size={30} color={C.voltInk} />
        </View>
        <Text style={[T.title, { textAlign: 'center' }]}>
          {details ? `${details.clientName} wants to use your Gym Pal` : 'Connect Gym Pal'}
        </Text>
      </View>

      {!details && !error && <ActivityIndicator color={C.volt} />}

      {details && (
        <Card style={{ gap: S.md }}>
          <Text style={T.label}>It will be able to</Text>
          <Line ok text="Read your workouts, records, body weight, gyms and plans" />
          <Line ok text="Add and remove planned sessions" />
          <Line text="Change or delete logged workouts (it can't)" />
          <View style={{ height: 1, backgroundColor: C.border }} />
          <Text style={T.small}>Signed in as {details.email}</Text>
          <Text style={T.small}>You'll be sent back to {details.redirectHost}</Text>
        </Card>
      )}

      {error && <Text style={{ color: C.danger, textAlign: 'center' }}>{error}</Text>}

      {details && (
        <View style={{ gap: S.sm }}>
          <Button title="Allow" onPress={() => decide(true)} loading={busy === 'allow'} disabled={!!busy} />
          <Button title="Deny" kind="secondary" onPress={() => decide(false)} loading={busy === 'deny'} disabled={!!busy} />
        </View>
      )}

      <Pressable onPress={() => supabase.auth.signOut()} hitSlop={10} style={{ alignItems: 'center', padding: S.sm }}>
        <Text style={T.dim}>
          Not you? <Text style={{ color: C.volt, fontWeight: '700' }}>Sign out</Text>
        </Text>
      </Pressable>
    </ScrollView>
  );
}

function Line({ text, ok }: { text: string; ok?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', gap: S.sm, alignItems: 'flex-start' }}>
      <Text style={{ color: ok ? C.volt : C.danger, fontWeight: '800', width: 16 }}>{ok ? '✓' : '✕'}</Text>
      <Text style={[T.body, { flex: 1 }]}>{text}</Text>
    </View>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <View style={{ flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center', padding: S.xl, gap: S.sm }}>{children}</View>;
}
