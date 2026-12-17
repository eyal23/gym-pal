import { useEffect, useState } from 'react';
import { Text, type StyleProp, type TextStyle } from 'react-native';

import { clock } from '@/lib/format';
import { T } from '@/lib/theme';

export function ElapsedClock({ since, style }: { since: string; style?: StyleProp<TextStyle> }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return <Text style={[T.num, style]}>{clock((now - new Date(since).getTime()) / 1000)}</Text>;
}
