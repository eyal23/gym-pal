// Set a new password. Reached from You > Password, or straight after opening a
// "reset password" email link (the link signs you in, then this screen asks for the new one).
import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, Text } from 'react-native';

import { Button, Card, Field } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { C, S, T } from '@/lib/theme';

export default function PasswordScreen() {
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function save() {
    setError(null);
    if (password.length < 8) return setError('Use at least 8 characters.');
    if (password !== again) return setError("The two passwords don't match.");
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (error) setError(/same|different/i.test(error.message) ? 'That is already your password. Pick a new one.' : error.message);
    else {
      setDone(true);
      setPassword('');
      setAgain('');
    }
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: S.lg, gap: S.lg }} keyboardShouldPersistTaps="handled">
      <Text style={T.dim}>Choose a password you'll use to sign in to Gym Pal on any device.</Text>
      <Card>
        <Field placeholder="New password" secureTextEntry autoComplete="new-password" value={password} onChangeText={setPassword} />
        <Field placeholder="Type it again" secureTextEntry autoComplete="new-password" value={again} onChangeText={setAgain} onSubmitEditing={save} />
        {error ? <Text style={{ color: C.danger }}>{error}</Text> : null}
        {done ? <Text style={{ color: C.volt }}>Password saved. Use it next time you sign in.</Text> : null}
        <Button title="Save password" onPress={save} loading={busy} disabled={!password || !again} />
      </Card>
      {done ? <Button title="Done" kind="secondary" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} /> : null}
    </ScrollView>
  );
}
