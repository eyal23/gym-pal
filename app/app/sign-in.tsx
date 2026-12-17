import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, Text, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { Button, Field } from '@/components/ui';
import { isConfigured, supabase } from '@/lib/supabase';
import { C, S, T } from '@/lib/theme';

// Email + password accounts. Sign-up needs "Allow new users to sign up" turned on in Supabase
// (Authentication > Sign In / Providers). Every user's data is kept apart by row level security.
export default function SignIn() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [mode, setMode] = useState<'in' | 'up'>('in');

  async function submit() {
    setBusy(true);
    setError(null);
    setInfo(null);
    if (mode === 'in') {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) setError(error.message);
    } else {
      if (password.length < 8) {
        setBusy(false);
        return setError('Use at least 8 characters for the password.');
      }
      const { data, error } = await supabase.auth.signUp({ email: email.trim(), password });
      if (error) setError(/not allowed|disabled/i.test(error.message) ? 'Sign-ups are closed right now.' : error.message);
      else if (!data.session) {
        setInfo('Check your email and tap the link to confirm your account, then sign in here.');
        setMode('in');
      }
    }
    setBusy(false);
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={{ flex: 1, justifyContent: 'center', padding: S.xl, gap: S.lg }}>
        <View style={{ alignItems: 'center', gap: S.sm, marginBottom: S.xl }}>
          <View style={{ width: 72, height: 72, borderRadius: 22, backgroundColor: C.volt, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="dumbbell" size={34} color={C.voltInk} />
          </View>
          <Text style={T.hero}>Gym Pal</Text>
          <Text style={T.dim}>Log it. Claude plans the next one.</Text>
        </View>
        {!isConfigured && (
          <Text style={{ color: C.danger }}>Supabase is not configured. Copy .env.example to .env and fill in the project URL and key.</Text>
        )}
        <Field placeholder="Email" autoCapitalize="none" autoComplete="email" keyboardType="email-address" value={email} onChangeText={setEmail} />
        <Field
          placeholder="Password"
          secureTextEntry
          autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
          value={password}
          onChangeText={setPassword}
          onSubmitEditing={submit}
        />
        {error && <Text style={{ color: C.danger }}>{error}</Text>}
        {info && <Text style={{ color: C.volt }}>{info}</Text>}
        <Button title={mode === 'in' ? 'Sign in' : 'Create account'} onPress={submit} loading={busy} disabled={!email || !password} />
        <Pressable onPress={() => (setMode(mode === 'in' ? 'up' : 'in'), setError(null))} hitSlop={10} style={{ alignItems: 'center', padding: S.sm }}>
          <Text style={T.dim}>
            {mode === 'in' ? 'New here? ' : 'Already have an account? '}
            <Text style={{ color: C.volt, fontWeight: '700' }}>{mode === 'in' ? 'Create an account' : 'Sign in'}</Text>
          </Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}
