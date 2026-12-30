// Small building blocks for every screen, in the web's look (cards, rounded
// corners, teal accent), coloured by the current theme.
import { createContext, useContext, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type KeyboardTypeOptions,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { isFolded, type Folds } from '@nami/shared';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { ICONS, passwordEyeLabel } from '@nami/shared/design';
import { peso } from './format';
import { RADIUS, RADIUS_SM, useTheme, type Colors } from './theme';

/** Opens the menu; given only to the top-level pages, which then show the menu button (stage 4). */
export const MenuContext = createContext<(() => void) | null>(null);

/** Which sections are folded away on this phone, and the change (stage 4 polish); App.tsx gives it. */
export const FoldContext = createContext<{ folds: Folds; setFold(id: string, folded: boolean): void } | null>(null);

/** Open unless this phone remembers the section folded; the setter remembers the choice. */
export function useFold(id: string): [boolean, (open: boolean) => void] {
  const ctx = useContext(FoldContext);
  return [!(ctx && isFolded(ctx.folds, id)), (open) => ctx?.setFold(id, !open)];
}

/** A title row that folds the section below it away (a button that says whether it is open). */
export function FoldTitle({ title, open, onToggle, big }: { title: string; open: boolean; onToggle: (open: boolean) => void; big?: boolean }) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={() => onToggle(!open)}
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityHint={open ? "Hides this part" : "Shows this part"}
      hitSlop={6}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 32 }}
    >
      <Text style={big ? { color: c.text, fontSize: 17, fontWeight: '700', flex: 1 } : [s.h2, { color: c.muted, flex: 1, marginTop: 0 }]}>{title}</Text>
      <Svg width={20} height={20} viewBox="0 0 24 24" style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }} accessibilityElementsHidden importantForAccessibility="no">
        <Path d={ICONS.chevron} fill="none" stroke={big ? c.text : c.muted} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
    </Pressable>
  );
}

export function Screen({
  title,
  right,
  children,
  onRefresh,
  refreshing = false,
  onEndReached,
}: {
  title: string;
  right?: ReactNode;
  children: ReactNode;
  onRefresh?: () => void;
  refreshing?: boolean;
  /** Stage 5: called while the page is scrolled near its end (load as you scroll). */
  onEndReached?: () => void;
}) {
  const { c } = useTheme();
  const openMenu = useContext(MenuContext);
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={[s.head, { borderBottomColor: c.line, backgroundColor: c.panel }]}>
        {openMenu ? (
          <Pressable
            onPress={openMenu}
            accessibilityRole="button"
            accessibilityLabel="Open the menu"
            hitSlop={8}
            style={({ pressed }) => [s.menuButton, { backgroundColor: pressed ? c.panel2 : 'transparent' }]}
          >
            <MenuIcon color={c.text} />
          </Pressable>
        ) : null}
        <Text style={[s.title, { color: c.text }]} accessibilityRole="header" numberOfLines={2}>
          {title}
        </Text>
        <View style={{ flex: 1 }} />
        {right}
      </View>
      <ScrollView
        contentContainerStyle={s.body}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={onEndReached ? 200 : undefined}
        onScroll={
          onEndReached
            ? (e) => {
                const { layoutMeasurement, contentOffset, contentSize } = e.nativeEvent;
                if (layoutMeasurement.height + contentOffset.y >= contentSize.height - NEAR_END) onEndReached();
              }
            : undefined
        }
        refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={c.accent} colors={[c.accent]} /> : undefined}
      >
        {children}
      </ScrollView>
    </View>
  );
}

/** How close to the end of a page (in points) the next part starts loading. */
const NEAR_END = 600;

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme();
  return <View style={[s.card, { backgroundColor: c.panel, borderColor: c.line }, style]}>{children}</View>;
}

export function T({ children, muted, style, bold }: { children: ReactNode; muted?: boolean; bold?: boolean; style?: StyleProp<TextStyle> }) {
  const { c } = useTheme();
  return <Text style={[{ color: muted ? c.muted : c.text, fontSize: 15, fontWeight: bold ? '600' : '400' }, style]}>{children}</Text>;
}

export function H2({ children }: { children: ReactNode }) {
  const { c } = useTheme();
  return <Text style={[s.h2, { color: c.muted }]}>{children}</Text>;
}

export function Money({ minor, sign, style }: { minor: number; sign?: 'pos' | 'neg'; style?: StyleProp<TextStyle> }) {
  const { c } = useTheme();
  const color = sign === 'pos' ? c.pos : sign === 'neg' ? c.neg : minor < 0 ? c.neg : c.text;
  return <Text style={[{ color, fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] }, style]}>{peso(minor)}</Text>;
}

export function Row({
  title,
  subtitle,
  right,
  onPress,
  badge,
}: {
  title: string;
  subtitle?: string;
  right?: ReactNode;
  onPress?: () => void;
  badge?: ReactNode;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      style={({ pressed }) => [s.row, { borderBottomColor: c.line, backgroundColor: pressed ? c.panel2 : 'transparent' }]}
    >
      <View style={{ flex: 1, paddingRight: 8 }}>
        <Text style={{ color: c.text, fontSize: 16, fontWeight: '500' }} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={{ color: c.muted, fontSize: 13, marginTop: 2 }} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
        {badge ? <View style={{ flexDirection: 'row', marginTop: 4 }}>{badge}</View> : null}
      </View>
      {right}
    </Pressable>
  );
}

type ButtonKind = 'primary' | 'secondary' | 'danger' | 'ghost';

export function Button({
  title,
  onPress,
  kind = 'primary',
  disabled,
  busy,
  small,
}: {
  title: string;
  onPress: () => void;
  kind?: ButtonKind;
  disabled?: boolean;
  busy?: boolean;
  small?: boolean;
}) {
  const { c } = useTheme();
  const look = buttonLook(kind, c);
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!(disabled || busy), busy: !!busy }}
      style={({ pressed }) => [
        s.button,
        small && s.buttonSmall,
        { backgroundColor: look.bg, borderColor: look.border, opacity: disabled ? 0.5 : pressed ? 0.85 : 1 },
      ]}
    >
      {busy ? <ActivityIndicator color={look.fg} size="small" /> : <Text style={{ color: look.fg, fontWeight: '600', fontSize: small ? 14 : 16 }}>{title}</Text>}
    </Pressable>
  );
}

/** At least this tall, so a text link is as easy to tap as a button. */
export const TEXT_LINK_MIN_HEIGHT = 44;

/**
 * A quiet text link for secondary actions (final look, the sign-in screens):
 * muted text (soft grey in light, pale in dark; readable on the panel),
 * underlined while pressed, at least 44 points tall. The main action stays
 * the only solid button. Read out as a button: each one is an action, as on
 * the web (garp-final-look M2).
 */
export function TextLink({ title, onPress, disabled }: { title: string; onPress: () => void; disabled?: boolean }) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      hitSlop={4}
      style={{ minHeight: TEXT_LINK_MIN_HEIGHT, justifyContent: 'center', paddingHorizontal: 4, opacity: disabled ? 0.5 : 1 }}
    >
      {({ pressed }) => (
        <Text style={{ color: pressed ? c.text : c.muted, fontSize: 14, fontWeight: '500', textDecorationLine: pressed ? 'underline' : 'none' }}>{title}</Text>
      )}
    </Pressable>
  );
}

function buttonLook(kind: ButtonKind, c: Colors) {
  switch (kind) {
    case 'primary':
      return { bg: c.accent, fg: c.onAccent, border: c.accent };
    case 'danger':
      return { bg: c.errBg, fg: c.err, border: c.errBg };
    case 'ghost':
      return { bg: 'transparent', fg: c.accent, border: 'transparent' };
    default:
      return { bg: c.panel, fg: c.text, border: c.lineStrong };
  }
}

export function Field({
  label,
  value,
  onChangeText,
  error,
  placeholder,
  keyboardType,
  autoCapitalize,
  secure,
  hint,
  multiline,
  maxLength,
  autoComplete,
  readOnly,
}: {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  error?: string;
  placeholder?: string;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: 'none' | 'sentences' | 'words';
  secure?: boolean;
  hint?: string;
  multiline?: boolean;
  maxLength?: number;
  /** what the phone may fill in (stage 4 part B: email, password, one-time code...) */
  autoComplete?: TextInputProps['autoComplete'];
  /** shown but not typed in (2026-12-28: a transaction's Amount while it shows the items' total) */
  readOnly?: boolean;
}) {
  const { c } = useTheme();
  // 2026-12-28: a hidden box (secure) has an eye on the right that shows or
  // hides what was typed. Hidden at first, and again on a new screen (unmounted).
  // Known platform behaviour, not checked on a device yet: iOS clears a
  // password box on the next key after it is hidden again, and some Android
  // versions put the cursor at the start when the box switches.
  const [shown, setShown] = useState(false);
  const input = (
    <TextInput
      value={value}
      onChangeText={onChangeText}
      editable={!readOnly}
      placeholder={placeholder}
      placeholderTextColor={c.muted}
      keyboardType={keyboardType}
      autoCapitalize={autoCapitalize ?? 'sentences'}
      autoCorrect={false}
      secureTextEntry={secure && !shown}
      multiline={multiline}
      maxLength={maxLength}
      autoComplete={autoComplete ?? 'off'}
      accessibilityLabel={label}
      accessibilityState={readOnly ? { disabled: true } : undefined}
      style={[
        s.input,
        { color: c.text, backgroundColor: readOnly ? c.panel : c.panel2, borderColor: error ? c.err : c.lineStrong },
        multiline && { minHeight: 70 },
        secure && { paddingRight: EYE_SIZE + 8 },
      ]}
    />
  );
  return (
    <View style={s.field}>
      <Text style={[s.label, { color: c.muted }]}>{label}</Text>
      {secure ? (
        <View style={s.secureBox}>
          {input}
          <Pressable
            onPress={() => setShown((v) => !v)}
            accessibilityRole="button"
            // The words say the state ("Hide password" while shown), so no "selected" is read out too.
            accessibilityLabel={passwordEyeLabel(shown, keyboardType === 'number-pad')}
            hitSlop={6}
            style={s.eye}
          >
            <Svg width={20} height={20} viewBox="0 0 24 24" accessibilityElementsHidden importantForAccessibility="no">
              <Path d={shown ? ICONS.eyeOff : ICONS.eye} fill="none" stroke={c.muted} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          </Pressable>
        </View>
      ) : (
        input
      )}
      {error ? <Text style={{ color: c.err, fontSize: 13, marginTop: 4 }}>{error}</Text> : hint ? <Text style={{ color: c.muted, fontSize: 13, marginTop: 4 }}>{hint}</Text> : null}
    </View>
  );
}

/** The eye's tap area in a hidden box: 44 points, the smallest comfortable target. */
const EYE_SIZE = 44;

/** Pick one of a few options (chips that wrap). */
export function Choice<V extends string>({
  label,
  options,
  value,
  onChange,
  error,
}: {
  label?: string;
  options: ReadonlyArray<{ value: V; label: string }>;
  value: V;
  onChange: (v: V) => void;
  error?: string;
}) {
  const { c } = useTheme();
  return (
    <View style={s.field}>
      {label ? <Text style={[s.label, { color: c.muted }]}>{label}</Text> : null}
      <View style={s.chips} accessibilityRole="radiogroup">
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable
              key={o.value || '(none)'}
              onPress={() => onChange(o.value)}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              style={[s.chip, { borderColor: on ? c.accent : c.lineStrong, backgroundColor: on ? c.accentSoft : c.panel }]}
            >
              <Text style={{ color: on ? c.accent : c.text, fontWeight: on ? '600' : '400' }}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
      {error ? <Text style={{ color: c.err, fontSize: 13, marginTop: 4 }}>{error}</Text> : null}
    </View>
  );
}

export function Notice({ kind = 'info', children }: { kind?: 'info' | 'warn' | 'err' | 'review'; children: ReactNode }) {
  const { c } = useTheme();
  const look = { info: [c.infoBg, c.info], warn: [c.warnBg, c.warn], err: [c.errBg, c.err], review: [c.reviewBg, c.review] }[kind];
  return (
    <View style={[s.notice, { backgroundColor: look[0] }]} accessibilityRole={kind === 'err' ? 'alert' : undefined}>
      {typeof children === 'string' ? <Text style={{ color: look[1], fontSize: 14 }}>{children}</Text> : children}
    </View>
  );
}

/**
 * A small label; 'warn' (2026-12-28) is an overdue loan's, 'teal' (2026-12-29)
 * a settled loan's, in the accent colours of the web's plain badge.
 */
export function Badge({ kind, children, style }: { kind: 'review' | 'pending' | 'muted' | 'warn' | 'teal'; children: string; style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme();
  const look =
    kind === 'review' ? [c.reviewBg, c.review] : kind === 'pending' ? [c.infoBg, c.info] : kind === 'warn' ? [c.warnBg, c.warn] : kind === 'teal' ? [c.accentSoft, c.accent] : [c.panel2, c.muted];
  return (
    <View style={[s.badge, { backgroundColor: look[0] }, style]}>
      <Text style={{ color: look[1], fontSize: 12, fontWeight: '600' }}>{children}</Text>
    </View>
  );
}

/** The badge a synced row shows: "Needs review" or "Waiting to sync". */
export function SyncBadge({ status }: { status: unknown }) {
  if (status === 'conflict') return <Badge kind="review">Needs review</Badge>;
  if (status === 'pending') return <Badge kind="pending">Waiting to sync</Badge>;
  return null;
}

export function Empty({ children }: { children: string }) {
  const { c } = useTheme();
  return <Text style={{ color: c.muted, textAlign: 'center', paddingVertical: 24 }}>{children}</Text>;
}

export function Bar({ value }: { value: number }) {
  const { c } = useTheme();
  return (
    <View style={[s.bar, { backgroundColor: c.line }]}>
      <View style={{ width: `${Math.round(value * 100)}%`, backgroundColor: c.accent, height: '100%', borderRadius: 4 }} />
    </View>
  );
}

/** A bottom sheet for forms (RN Modal; the back button closes it). */
export function Sheet({ visible, title, onClose, children }: { visible: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[s.backdrop, { backgroundColor: c.backdrop }]}>
        <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityLabel="Close" />
        <View style={[s.sheet, { backgroundColor: c.panel, paddingBottom: 16 + insets.bottom }]}>
          <View style={s.sheetHead}>
            <Text style={[s.title, { color: c.text, fontSize: 19 }]} accessibilityRole="header">
              {title}
            </Text>
            <Button title="Close" kind="ghost" small onPress={onClose} />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 12 }}>
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function Gap({ size = 12 }: { size?: number }) {
  return <View style={{ height: size, width: size }} />;
}

export function Actions({ children }: { children: ReactNode }) {
  return <View style={s.actions}>{children}</View>;
}

/** Three lines (no SVG here, so the kit has no chart import). */
function MenuIcon({ color }: { color: string }) {
  return (
    <View style={{ gap: 4 }}>
      {[0, 1, 2].map((i) => (
        <View key={i} style={{ width: 20, height: 2, borderRadius: 1, backgroundColor: color }} />
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  menuButton: { width: 40, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginLeft: -8, marginRight: 4 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, minHeight: 56, borderBottomWidth: StyleSheet.hairlineWidth },
  // flexShrink: a long title (a loan name) wraps instead of pushing the Back button off the screen.
  title: { fontSize: 22, fontWeight: '700', flexShrink: 1, paddingRight: 8 },
  body: { padding: 12, paddingBottom: 32, gap: 12 },
  card: { borderRadius: RADIUS, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  h2: { fontSize: 13, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6, marginTop: 4, marginLeft: 4 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, minHeight: 56 },
  button: { minHeight: 46, paddingHorizontal: 16, borderRadius: RADIUS_SM, alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  buttonSmall: { minHeight: 36, paddingHorizontal: 12 },
  field: { marginBottom: 12 },
  label: { fontSize: 13, fontWeight: '600', marginBottom: 6 },
  input: { borderWidth: 1, borderRadius: RADIUS_SM, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  secureBox: { position: 'relative', justifyContent: 'center' },
  eye: { position: 'absolute', right: 2, top: 0, bottom: 0, width: EYE_SIZE, alignItems: 'center', justifyContent: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8 },
  notice: { borderRadius: RADIUS_SM, padding: 12 },
  badge: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  bar: { height: 8, borderRadius: 4, overflow: 'hidden', marginTop: 6 },
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: RADIUS + 4, borderTopRightRadius: RADIUS + 4, paddingHorizontal: 16, paddingTop: 12, maxHeight: '92%' },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
});
