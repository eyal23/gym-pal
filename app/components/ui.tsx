import { type ReactNode, useRef } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type PressableProps,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, type IconName } from '@/components/Icon';
import { C, R, S, T, sheet } from '@/lib/theme';

// Scroll positions kept across a theme change, which remounts every screen.
const savedOffsets = new Map<string, number>();

export function Screen({
  children,
  keepScroll,
  scroll = true,
  title,
  subtitle,
  right,
  refreshControl,
  padTop = true,
}: {
  children: ReactNode;
  /** Remember the scroll position under this name and come back to it after a remount. */
  keepScroll?: string;
  scroll?: boolean;
  title?: string;
  subtitle?: string;
  right?: ReactNode;
  refreshControl?: React.ComponentProps<typeof ScrollView>['refreshControl'];
  padTop?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const restored = useRef(false);
  const header = title ? (
    <View style={styles.screenHeader}>
      <View style={{ flex: 1 }}>
        {subtitle ? <Text style={T.label}>{subtitle}</Text> : null}
        <Text style={T.hero}>{title}</Text>
      </View>
      {right}
    </View>
  ) : null;
  const pad = { paddingTop: padTop ? insets.top + S.md : S.md };
  if (!scroll)
    return (
      <View style={[styles.screen, pad]}>
        {header}
        {children}
      </View>
    );
  return (
    <ScrollView
      ref={scrollRef}
      style={styles.screen}
      contentContainerStyle={[pad, { paddingBottom: 120, paddingHorizontal: S.lg, gap: S.lg }]}
      keyboardShouldPersistTaps="handled"
      refreshControl={refreshControl}
      scrollEventThrottle={64}
      onScroll={keepScroll ? (e) => savedOffsets.set(keepScroll, e.nativeEvent.contentOffset.y) : undefined}
      onContentSizeChange={
        keepScroll
          ? (_w, h) => {
              if (restored.current) return;
              const y = savedOffsets.get(keepScroll) ?? 0;
              if (y > 0) scrollRef.current?.scrollTo({ y, animated: false });
              if (h >= y) restored.current = true; // keep trying until the content is tall enough
            }
          : undefined
      }>
      {header}
      {children}
    </ScrollView>
  );
}

export function Card({ children, style, onPress }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void }) {
  if (onPress)
    return (
      <Pressable onPress={onPress} style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }, style]}>
        {children}
      </Pressable>
    );
  return <View style={[styles.card, style]}>{children}</View>;
}

type ButtonKind = 'primary' | 'secondary' | 'ghost' | 'danger' | 'claude';

export function Button({
  title,
  onPress,
  kind = 'primary',
  icon,
  loading,
  disabled,
  style,
  small,
}: {
  title: string;
  onPress?: () => void;
  kind?: ButtonKind;
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  small?: boolean;
}) {
  const bg = { primary: C.volt, secondary: C.surface3, ghost: 'transparent', danger: C.dangerSoft, claude: C.claude }[kind];
  const fg = { primary: C.voltInk, secondary: C.text, ghost: C.textDim, danger: C.danger, claude: C.claudeInk }[kind];
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.button,
        small && styles.buttonSmall,
        { backgroundColor: bg, opacity: disabled ? 0.4 : pressed ? 0.8 : 1 },
        style,
      ]}>
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <>
          {icon ? <Icon name={icon} size={small ? 14 : 17} color={fg} /> : null}
          <Text style={[styles.buttonText, small && { fontSize: 14 }, { color: fg }]}>{title}</Text>
        </>
      )}
    </Pressable>
  );
}

export function IconButton({
  name,
  onPress,
  color = C.textDim,
  size = 20,
  style,
  bg,
}: {
  name: IconName;
  onPress?: () => void;
  color?: string;
  size?: number;
  style?: StyleProp<ViewStyle>;
  bg?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => [styles.iconButton, bg ? { backgroundColor: bg } : null, pressed && { opacity: 0.6 }, style]}>
      <Icon name={name} size={size} color={color} />
    </Pressable>
  );
}

export function Chip({
  label,
  active,
  onPress,
  color,
  icon,
}: {
  label: string;
  active?: boolean;
  onPress?: () => void;
  color?: string;
  icon?: IconName;
}) {
  const c = color ?? C.volt;
  return (
    <Pressable
      onPress={onPress}
      style={[styles.chip, active && { backgroundColor: c, borderColor: c }]}>
      {icon ? <Icon name={icon} size={12} color={active ? C.voltInk : C.textDim} /> : null}
      <Text style={[styles.chipText, active && { color: C.voltInk }]}>{label}</Text>
    </Pressable>
  );
}

export function Badge({ label, color = C.volt, bg, icon }: { label: string; color?: string; bg?: string; icon?: IconName }) {
  return (
    <View style={[styles.badge, { backgroundColor: bg ?? C.chip }]}>
      {icon ? <Icon name={icon} size={11} color={color} /> : null}
      <Text style={[styles.badgeText, { color }]}>{label}</Text>
    </View>
  );
}

export function ClaudeBadge({ label, by = 'claude' }: { label?: string; by?: string }) {
  label ??= by === 'gemini' ? 'Planned by Gemini' : 'Planned by Claude';
  return <Badge label={label} color={C.claude} bg={C.claudeSoft} icon="sparkles" />;
}

export function SectionTitle({ title, right }: { title: string; right?: ReactNode }) {
  return (
    <View style={styles.sectionTitle}>
      <Text style={T.label}>{title}</Text>
      {right}
    </View>
  );
}

export function Stat({ value, label, accent }: { value: string; label: string; accent?: string }) {
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <Text style={[styles.statValue, T.num, accent ? { color: accent } : null]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <Text style={T.small}>{label}</Text>
    </View>
  );
}

export function Empty({ icon, title, body, action }: { icon: IconName; title: string; body?: string; action?: ReactNode }) {
  return (
    <View style={styles.empty}>
      <View style={styles.emptyIcon}>
        <Icon name={icon} size={26} color={C.textDim} />
      </View>
      <Text style={T.heading}>{title}</Text>
      {body ? <Text style={[T.dim, { textAlign: 'center' }]}>{body}</Text> : null}
      {action}
    </View>
  );
}

export function Field({ label, style, ...props }: TextInputProps & { label?: string; style?: StyleProp<TextStyle> }) {
  return (
    <View style={{ gap: 6 }}>
      {label ? <Text style={T.label}>{label}</Text> : null}
      <TextInput placeholderTextColor={C.textFaint} {...props} style={[styles.field, props.multiline && { minHeight: 90, textAlignVertical: 'top' }, style]} />
    </View>
  );
}

export function Row({ children, style, gap = S.sm }: { children: ReactNode; style?: StyleProp<ViewStyle>; gap?: number }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap }, style]}>{children}</View>;
}

export function Divider() {
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: C.border }} />;
}

export function ListItem({
  title,
  subtitle,
  right,
  onPress,
  left,
}: {
  title: string;
  subtitle?: string;
  right?: ReactNode;
  onPress?: PressableProps['onPress'];
  left?: ReactNode;
}) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.listItem, pressed && { backgroundColor: C.surface2 }]}>
      {left}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={T.body} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={T.small} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right ?? (onPress ? <Icon name="right" size={14} color={C.textFaint} /> : null)}
    </Pressable>
  );
}

export type SheetAction = { label: string; icon?: IconName; onPress: () => void; destructive?: boolean; active?: boolean };

// A bottom sheet of actions. Used instead of native action sheets so it looks the same everywhere.
export function ActionSheet({
  visible,
  title,
  actions,
  onClose,
  children,
}: {
  visible: boolean;
  title?: string;
  actions?: SheetAction[];
  onClose: () => void;
  children?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.sheetBackdrop} onPress={onClose}>
        <Pressable style={[styles.sheet, { paddingBottom: insets.bottom + S.md }]} onPress={() => {}}>
          <View style={styles.sheetHandle} />
          {title ? <Text style={[T.heading, { paddingHorizontal: S.lg, paddingBottom: S.sm }]}>{title}</Text> : null}
          {children}
          {actions?.map((a) => (
            <Pressable
              key={a.label}
              onPress={() => {
                onClose();
                a.onPress();
              }}
              style={({ pressed }) => [styles.sheetAction, pressed && { backgroundColor: C.surface3 }]}>
              {a.icon ? <Icon name={a.icon} size={18} color={a.destructive ? C.danger : a.active ? C.volt : C.textDim} /> : null}
              <Text style={[T.body, a.destructive && { color: C.danger }, a.active && { color: C.volt, fontWeight: '700' }]}>{a.label}</Text>
            </Pressable>
          ))}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

// Confirm dialog that works on web and native alike.
export function Confirm({
  visible,
  title,
  body,
  confirmLabel,
  destructive,
  onConfirm,
  onCancel,
}: {
  visible: boolean;
  title: string;
  body?: string;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.dialogBackdrop}>
        <View style={styles.dialog}>
          <Text style={T.title}>{title}</Text>
          {body ? <Text style={T.dim}>{body}</Text> : null}
          <Row style={{ marginTop: S.md }}>
            <Button title="Cancel" kind="secondary" onPress={onCancel} style={{ flex: 1 }} />
            <Button title={confirmLabel} kind={destructive ? 'danger' : 'primary'} onPress={onConfirm} style={{ flex: 1 }} />
          </Row>
        </View>
      </View>
    </Modal>
  );
}

export const styles = sheet(() => ({
  screen: { flex: 1, backgroundColor: C.bg },
  screenHeader: { flexDirection: 'row', alignItems: 'flex-end', gap: S.md, paddingBottom: S.xs },
  card: { backgroundColor: C.surface, borderRadius: R.lg, padding: S.lg, gap: S.md, borderWidth: StyleSheet.hairlineWidth, borderColor: C.border },
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: R.md, paddingVertical: 15, paddingHorizontal: 18 },
  buttonSmall: { paddingVertical: 9, paddingHorizontal: 12, borderRadius: R.sm },
  buttonText: { fontSize: 16, fontWeight: '700' },
  iconButton: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 7, paddingHorizontal: 12, borderRadius: R.pill, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface },
  chipText: { fontSize: 13, fontWeight: '600', color: C.textDim },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', paddingVertical: 3, paddingHorizontal: 8, borderRadius: R.pill },
  badgeText: { fontSize: 11, fontWeight: '700', letterSpacing: 0.3 },
  sectionTitle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: S.sm },
  statValue: { fontSize: 22, fontWeight: '800', color: C.text, letterSpacing: -0.5 },
  empty: { alignItems: 'center', gap: S.sm, paddingVertical: S.xxl, paddingHorizontal: S.xl },
  emptyIcon: { width: 56, height: 56, borderRadius: 28, backgroundColor: C.surface2, alignItems: 'center', justifyContent: 'center', marginBottom: S.xs },
  field: { backgroundColor: C.surface2, borderRadius: R.md, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, color: C.text, borderWidth: 1, borderColor: C.border },
  listItem: { flexDirection: 'row', alignItems: 'center', gap: S.md, paddingVertical: 12, paddingHorizontal: S.lg },
  sheetBackdrop: { flex: 1, backgroundColor: C.backdrop, justifyContent: 'flex-end' },
  sheet: { backgroundColor: C.surface2, borderTopLeftRadius: R.xl, borderTopRightRadius: R.xl, paddingTop: S.sm },
  sheetHandle: { alignSelf: 'center', width: 38, height: 5, borderRadius: 3, backgroundColor: C.surface3, marginBottom: S.md },
  sheetAction: { flexDirection: 'row', alignItems: 'center', gap: S.md, paddingVertical: 15, paddingHorizontal: S.lg },
  dialogBackdrop: { flex: 1, backgroundColor: C.backdrop, justifyContent: 'center', padding: S.xl },
  dialog: { backgroundColor: C.surface2, borderRadius: R.xl, padding: S.xl, gap: S.sm },
}));
