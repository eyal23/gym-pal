import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import type { ColorValue, StyleProp, ViewStyle } from 'react-native';

import { C } from '@/lib/theme';

// SF Symbols on iOS, Material Symbols on Android and web.
const ICONS = {
  dumbbell: ['dumbbell.fill', 'fitness_center'],
  today: ['sun.max.fill', 'today'],
  history: ['clock.arrow.circlepath', 'history'],
  list: ['list.bullet', 'format_list_bulleted'],
  chart: ['chart.bar.fill', 'bar_chart'],
  person: ['person.crop.circle', 'account_circle'],
  plus: ['plus', 'add'],
  check: ['checkmark', 'check'],
  close: ['xmark', 'close'],
  more: ['ellipsis', 'more_horiz'],
  right: ['chevron.right', 'chevron_right'],
  left: ['chevron.left', 'chevron_left'],
  down: ['chevron.down', 'expand_more'],
  timer: ['timer', 'timer'],
  trophy: ['trophy.fill', 'emoji_events'],
  sparkles: ['sparkles', 'auto_awesome'],
  trash: ['trash', 'delete'],
  edit: ['pencil', 'edit'],
  search: ['magnifyingglass', 'search'],
  play: ['play.fill', 'play_arrow'],
  link: ['link', 'link'],
  up: ['arrow.up', 'arrow_upward'],
  arrowDown: ['arrow.down', 'arrow_downward'],
  swap: ['arrow.left.arrow.right', 'swap_horiz'],
  scale: ['scalemass.fill', 'monitor_weight'],
  sync: ['arrow.triangle.2.circlepath', 'sync'],
  calendar: ['calendar', 'calendar_today'],
  note: ['note.text', 'sticky_note_2'],
  flame: ['flame.fill', 'local_fire_department'],
  copy: ['doc.on.doc', 'content_copy'],
  skip: ['forward.end.fill', 'skip_next'],
  cloudOff: ['icloud.slash', 'cloud_off'],
  cloud: ['checkmark.icloud', 'cloud_done'],
  lock: ['lock.fill', 'lock'],
  run: ['figure.run', 'directions_run'],
  core: ['figure.core.training', 'self_improvement'],
  fullBody: ['figure.cross.training', 'sports_gymnastics'],
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({
  name,
  size = 20,
  color = C.text,
  style,
}: {
  name: IconName;
  size?: number;
  color?: ColorValue;
  style?: StyleProp<ViewStyle>;
}) {
  const [ios, md] = ICONS[name];
  return (
    <SymbolView
      name={{ ios, android: md, web: md } as SymbolViewProps['name']}
      size={size}
      tintColor={color}
      style={style}
      weight="semibold"
    />
  );
}
