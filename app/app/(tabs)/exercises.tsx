import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ExerciseList } from '@/components/ExerciseList';
import { Icon } from '@/components/Icon';
import { Row } from '@/components/ui';
import { C, S, T } from '@/lib/theme';

export default function Exercises() {
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: C.bg, paddingTop: insets.top + S.md }}>
      <ExerciseList
        onPress={(e) => router.push(`/exercise/${e.id}`)}
        header={
          <Row style={{ justifyContent: 'space-between', alignItems: 'flex-end' }}>
            <Text style={T.hero}>Exercises</Text>
            <Pressable onPress={() => router.push('/exercise/edit')} hitSlop={10} style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: C.volt, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="plus" size={18} color={C.voltInk} />
            </Pressable>
          </Row>
        }
      />
    </View>
  );
}
