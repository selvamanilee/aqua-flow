import Ionicons from '@expo/vector-icons/Ionicons';
import { label as words } from '@aquaflow/shared';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { ComponentProps, ReactNode, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Linking, Platform, Pressable, RefreshControl, ScrollView, StyleProp, Text, TextInput, TextInputProps, TextStyle, View, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { dropPicture, keepPicture, previewOf } from './pictures';
import { font, type as styles, useColors } from './theme';
import { useWork } from './work';

export type IconName = ComponentProps<typeof Ionicons>['name'];
export type Tone = 'good' | 'warn' | 'bad' | 'info' | 'plain';
const press = ({ pressed }: { pressed: boolean }): ViewStyle => ({ opacity: pressed ? 0.7 : 1 });

export function T({ v = 'body', color, style, children, ...rest }: { v?: keyof typeof styles; color?: string; style?: StyleProp<TextStyle>; children: ReactNode; numberOfLines?: number; accessibilityRole?: 'header' | 'alert'; accessibilityLabel?: string; selectable?: boolean }) {
  const c = useColors(); return <Text {...rest} style={[styles[v], { color: color ?? c.ink, fontVariant: ['tabular-nums'] }, style]}>{children}</Text>;
}
export const Icon = ({ name, size = 22, color }: { name: IconName; size?: number; color?: string }) => { const c = useColors(); return <Ionicons name={name} size={size} color={color ?? c.ink2} accessibilityElementsHidden importantForAccessibility="no" />; };

export function Button({ title, onPress, kind = 'primary', icon, disabled, big, style }: { title: string; onPress: () => void | Promise<unknown>; kind?: 'primary' | 'secondary' | 'quiet' | 'danger'; icon?: IconName; disabled?: boolean; big?: boolean; style?: StyleProp<ViewStyle> }) {
  const c = useColors(); const [busy, setBusy] = useState(false); const alive = useRef(true); useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const go = async () => { if (busy) return; const r = onPress(); if (r instanceof Promise) { setBusy(true); try { await r; } finally { if (alive.current) setBusy(false); } } };
  const look = { primary: { bg: c.water, fg: c.onWater, line: c.water }, secondary: { bg: c.panel, fg: c.ink, line: c.lineStrong }, quiet: { bg: 'transparent', fg: c.water, line: 'transparent' }, danger: { bg: c.bad, fg: c.onBad, line: c.bad } }[kind];
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled: !!disabled || busy, busy }} disabled={disabled || busy} onPress={() => void go()}
      style={({ pressed }) => [{ minHeight: big ? 58 : 48, borderRadius: 8, borderWidth: 1, borderColor: look.line, backgroundColor: look.bg, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, opacity: disabled ? 0.5 : pressed ? 0.75 : 1 }, style]}>
      {busy ? <ActivityIndicator color={look.fg} /> : icon && <Icon name={icon} color={look.fg} size={big ? 24 : 20} />}
      <T v="strong" color={look.fg} style={{ fontSize: big ? 19 : 17, textAlign: 'center', flexShrink: 1 }}>{title}</T>
    </Pressable>
  );
}

const Label = ({ children, optional }: { children: string; optional?: boolean }) => { const c = useColors(); return <Text style={[styles.smallStrong, { color: c.ink, marginBottom: 6 }]}>{children}{optional && <Text style={{ fontFamily: font.regular, color: c.ink2 }}> (optional)</Text>}</Text>; };
const Wrong = ({ children }: { children?: string | null }) => { const c = useColors(); return children ? <T v="small" color={c.bad} accessibilityRole="alert" style={{ marginTop: 6 }}>{children}</T> : null; };
export function Field({ label, optional, help, error, value, onChange, style, ...rest }: { label: string; optional?: boolean; help?: string; error?: string | null; value: string; onChange: (v: string) => void } & Omit<TextInputProps, 'onChange' | 'value'>) {
  const c = useColors(); const [on, setOn] = useState(false);
  return (
    <View><Label optional={optional}>{label}</Label>
      <TextInput {...(rest.secureTextEntry && { autoCapitalize: 'none', autoCorrect: false, spellCheck: false })} {...rest} accessibilityLabel={label} value={value} onChangeText={onChange} onFocus={() => setOn(true)} onBlur={() => setOn(false)} placeholderTextColor={c.ink3} selectionColor={c.water}
        style={[styles.body, { color: c.ink, backgroundColor: c.panel, borderWidth: on ? 2 : 1, borderColor: error ? c.bad : on ? c.water : c.lineStrong, borderRadius: 8, minHeight: 52, paddingHorizontal: on ? 13 : 14, paddingVertical: 10, lineHeight: undefined }, rest.multiline && { minHeight: 96, textAlignVertical: 'top' }, style]} />
      {help && !error && <T v="small" color={c.ink2} style={{ marginTop: 6 }}>{help}</T>}<Wrong>{error}</Wrong>
    </View>
  );
}
/** The six digits the customer reads out. One large field: easy to correct, and the phone can offer a code it received. */
export const Code = ({ label, help, value, onChange, error }: { label: string; help?: string; value: string; onChange: (v: string) => void; error?: string | null }) => (
  <Field label={label} help={help} error={error} value={value} onChange={(v) => onChange(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" inputMode="numeric" autoComplete="one-time-code" maxLength={6} style={{ fontFamily: font.semibold, fontSize: 32, letterSpacing: 10, minHeight: 68, textAlign: 'center' }} />
);
export function Options<V extends string>({ label, options, value, onChange, error }: { label: string; options: { value: V; label: string; hint?: string }[]; value: V | null; onChange: (v: V) => void; error?: string | null }) {
  const c = useColors();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label}><Label>{label}</Label>
      <View style={{ borderWidth: 1, borderColor: error ? c.bad : c.line, borderRadius: 8, backgroundColor: c.panel, overflow: 'hidden' }}>
        {options.map((o, i) => (
          <Pressable key={o.value} accessibilityRole="radio" accessibilityLabel={o.label} accessibilityState={{ checked: value === o.value }} aria-checked={value === o.value} onPress={() => onChange(o.value)} style={(s) => [press(s), { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderColor: c.line, backgroundColor: value === o.value ? c.waterWash : 'transparent' }]}>
            <Icon name={value === o.value ? 'radio-button-on' : 'radio-button-off'} color={value === o.value ? c.water : c.ink3} /><View style={{ flex: 1 }}><T>{o.label}</T>{o.hint && <T v="small" color={c.ink2}>{o.hint}</T>}</View>
          </Pressable>
        ))}
      </View><Wrong>{error}</Wrong>
    </View>
  );
}
export function Check({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
  const c = useColors();
  return (
    <Pressable accessibilityRole="checkbox" accessibilityLabel={label} accessibilityState={{ checked: value }} aria-checked={value} onPress={() => onChange(!value)} style={(s) => [press(s), { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderWidth: 1, borderColor: value ? c.water : c.lineStrong, borderRadius: 8, backgroundColor: value ? c.waterWash : c.panel }]}>
      <Icon name={value ? 'checkbox' : 'square-outline'} size={26} color={value ? c.water : c.ink3} /><View style={{ flex: 1 }}><T v="strong">{label}</T>{hint && <T v="small" color={c.ink2}>{hint}</T>}</View>
    </Pressable>
  );
}
export function Stepper({ label, help, value, onChange, min = 0, max = 999 }: { label: string; help?: string; value: number; onChange: (v: number) => void; min?: number; max?: number }) {
  const c = useColors(); const set = (n: number) => onChange(Math.min(max, Math.max(min, n)));
  const key = (name: IconName, say: string, to: number, off: boolean) => <Pressable accessibilityRole="button" accessibilityLabel={`${say}: ${label}`} disabled={off} onPress={() => set(to)} style={(s) => [press(s), { width: 60, height: 60, borderRadius: 8, borderWidth: 1, borderColor: c.lineStrong, backgroundColor: c.panel, alignItems: 'center', justifyContent: 'center' }, off && { opacity: 0.4 }]}><Icon name={name} size={28} color={c.ink} /></Pressable>;
  return (
    <View><Label>{label}</Label>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>{key('remove', 'Fewer', value - 1, value <= min)}<View accessible accessibilityRole="text" accessibilityLabel={`${label}: ${value}`} style={{ minWidth: 56, alignItems: 'center' }}><T v="figure">{String(value)}</T></View>{key('add', 'More', value + 1, value >= max)}</View>
      {help && <T v="small" color={c.ink2} style={{ marginTop: 6 }}>{help}</T>}
    </View>
  );
}

const TONES: Record<string, Tone> = {
  ASSIGNED: 'info', ACCEPTED: 'info', OUT_FOR_DELIVERY: 'warn', DELIVERED: 'good', FAILED: 'bad', RETURNED: 'plain', DECLINED: 'plain', CANCELLED: 'plain', ON_SITE: 'warn', DIAGNOSED: 'warn', QUOTED: 'warn', QUOTE_APPROVED: 'good', QUOTE_REJECTED: 'bad',
  WORK_IN_PROGRESS: 'warn', COMPLETED: 'good', CLOSED: 'good', HIGH: 'warn', URGENT: 'bad', PENDING: 'warn', PENDING_APPROVAL: 'warn', APPROVED: 'info', PROCESSING: 'info', SUCCEEDED: 'good', HELD: 'warn', REJECTED: 'bad', REVERSED: 'bad',
};
export function useTone(tone: Tone): { fg: string; bg: string } { const c = useColors(); return { good: { fg: c.good, bg: c.goodWash }, warn: { fg: c.warn, bg: c.warnWash }, bad: { fg: c.bad, bg: c.badWash }, info: { fg: c.water, bg: c.waterWash }, plain: { fg: c.ink2, bg: c.sunk } }[tone]; }
export function Tag({ status, text, tone }: { status?: string; text?: string; tone?: Tone }) {
  const t = useTone(tone ?? TONES[status ?? ''] ?? 'plain');
  return <View style={{ alignSelf: 'flex-start', backgroundColor: t.bg, borderRadius: 5, paddingHorizontal: 9, paddingVertical: 3 }}><T v="smallStrong" color={t.fg}>{text ?? words(status)}</T></View>;
}
export function Panel({ title, action, children, style }: { title?: string; action?: ReactNode; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const c = useColors();
  return <View style={[{ backgroundColor: c.panel, borderWidth: 1, borderColor: c.line, borderRadius: 10, padding: 16, gap: 12 }, style]}>{title && <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}><T v="head" accessibilityRole="header">{title}</T>{action}</View>}{children}</View>;
}
export function Facts({ rows }: { rows: (readonly [string, ReactNode] | null | false | undefined | '')[] }) {
  const c = useColors();
  return <View>{rows.filter((r): r is readonly [string, ReactNode] => !!r && r[1] !== undefined && r[1] !== null && r[1] !== '').map(([k, val], i) => <View key={k} style={{ flexDirection: 'row', gap: 16, paddingVertical: 9, borderTopWidth: i ? 1 : 0, borderColor: c.line }}><T color={c.ink2} style={{ flex: 2 }}>{k}</T><View style={{ flex: 3, alignItems: 'flex-end' }}>{typeof val === 'string' || typeof val === 'number' ? <T v="strong" style={{ textAlign: 'right' }}>{val}</T> : val}</View></View>)}</View>;
}
export function Notice({ tone = 'info', title, text, children }: { tone?: Tone; title: string; text?: string | null; children?: ReactNode }) {
  const t = useTone(tone); const c = useColors(); const icon: IconName = tone === 'good' ? 'checkmark-circle' : tone === 'bad' ? 'alert-circle' : tone === 'warn' ? 'time' : 'information-circle';
  return <View accessibilityRole={tone === 'bad' ? 'alert' : undefined} style={{ backgroundColor: t.bg, borderRadius: 10, padding: 14, flexDirection: 'row', gap: 12 }}><Icon name={icon} color={t.fg} size={24} /><View style={{ flex: 1, gap: 4 }}><T v="strong">{title}</T>{!!text && <T v="small" color={c.ink2}>{text}</T>}{children}</View></View>;
}
export const Empty = ({ icon, title, text, children }: { icon: IconName; title: string; text?: string; children?: ReactNode }) => { const c = useColors(); return <View style={{ alignItems: 'center', paddingVertical: 48, paddingHorizontal: 24, gap: 8 }}><Icon name={icon} size={40} color={c.ink3} /><T v="head" accessibilityRole="header" style={{ textAlign: 'center' }}>{title}</T>{text && <T color={c.ink2} style={{ textAlign: 'center' }}>{text}</T>}{children}</View>; };
export const Loading = () => { const c = useColors(); return <View accessibilityRole="progressbar" accessibilityLabel="Loading" style={{ paddingVertical: 56 }}><ActivityIndicator size="large" color={c.water} /></View>; };
/** A row that opens something. */
export function Row({ title, text, icon, right, onPress }: { title: string; text?: string; icon?: IconName; right?: ReactNode; onPress?: () => void }) {
  const c = useColors(); const inside = <>{icon && <Icon name={icon} size={24} color={c.water} />}<View style={{ flex: 1 }}><T v="strong">{title}</T>{!!text && <T v="small" color={c.ink2}>{text}</T>}</View>{right}{onPress && <Icon name="chevron-forward" size={20} color={c.ink3} />}</>;
  const look: ViewStyle = { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12 };
  return onPress ? <Pressable accessibilityRole="button" onPress={onPress} style={(s) => [press(s), look]}>{inside}</Pressable> : <View style={look}>{inside}</View>;
}
export const Rows = ({ children }: { children: ReactNode[] }) => { const c = useColors(); return <View style={{ backgroundColor: c.panel, borderWidth: 1, borderColor: c.line, borderRadius: 10, paddingHorizontal: 16 }}>{children.flat().filter(Boolean).map((x, i) => <View key={i} style={{ borderTopWidth: i ? 1 : 0, borderColor: c.line }}>{x}</View>)}</View>; };

export const call = (phone?: string | null): void => { if (phone) void Linking.openURL(`tel:${phone.length === 10 ? `+91${phone}` : phone}`); };
interface Address { line1: string; line2?: string | null; landmark?: string | null; city: string; postalCode: string; latitude?: string | number | null; longitude?: string | number | null }
export const addressText = (a: Address): string => [a.line1, a.line2, a.landmark && `near ${a.landmark}`, `${a.city} ${a.postalCode}`].filter(Boolean).join(', ');
export const navigate = (a: Address): void => void Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(a.latitude && a.longitude ? `${a.latitude},${a.longitude}` : [a.line1, a.line2, a.city, a.postalCode].filter(Boolean).join(', '))}`);

export interface Picture { uri: string; name: string; type: string }
export function PhotoField({ label, help, optional, value, onChange, error }: { label: string; help?: string; optional?: boolean; value: Picture | null; onChange: (p: Picture | null) => void; error?: string | null }) {
  const c = useColors(); const [problem, setProblem] = useState<string | null>(null);
  const take = async (camera: boolean) => {
    setProblem(null);
    try {
      if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) { setProblem('This app may not use the camera. Allow it in the settings of your phone, or choose a picture.'); return; }
      const r = await (camera ? ImagePicker.launchCameraAsync : ImagePicker.launchImageLibraryAsync)({ mediaTypes: ['images'], quality: 1, exif: false });
      if (!r.canceled && r.assets[0]) { const p = await keepPicture(r.assets[0].uri); if (value) dropPicture(value.uri); onChange(p); }
    } catch { setProblem('The picture could not be saved. Try again.'); }
  };
  return (
    <View><Label optional={optional}>{label}</Label>
      {value ? (
        <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}><Image accessibilityLabel={label} source={{ uri: previewOf(value.uri) }} style={{ width: 96, height: 96, borderRadius: 8, backgroundColor: c.sunk }} /><Button kind="secondary" title="Remove" onPress={() => { dropPicture(value.uri); onChange(null); }} /></View>
      ) : <View style={{ flexDirection: 'row', gap: 10 }}><Button kind="secondary" icon="camera" title="Take photo" onPress={() => take(true)} style={{ flex: 1 }} /><Button kind="secondary" icon="images" title="Choose" onPress={() => take(false)} style={{ flex: 1 }} /></View>}
      {help && !problem && !error && <T v="small" color={c.ink2} style={{ marginTop: 6 }}>{help}</T>}<Wrong>{problem ?? error}</Wrong>
    </View>
  );
}

/** Says plainly what is not sent yet. It is on every screen, because no step counts until the server has it. */
function Connection() {
  const { online, waiting } = useWork(); const router = useRouter(); const stuck = waiting.filter((a) => a.status === 'CONFLICT' || a.status === 'FAILED').length; const t = useTone(stuck ? 'bad' : 'warn'); if (online && !waiting.length) return null;
  const text = stuck ? `${stuck} ${stuck === 1 ? 'step needs' : 'steps need'} your attention` : waiting.length ? `${waiting.length} ${waiting.length === 1 ? 'step is' : 'steps are'} waiting to be sent` : 'No connection. You can go on working.';
  return <Pressable accessibilityRole="button" accessibilityLabel={text} onPress={() => router.push('/outbox')} style={{ backgroundColor: t.bg, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingHorizontal: 16 }}><Icon name={stuck ? 'alert-circle' : 'cloud-offline'} color={t.fg} /><T v="smallStrong" style={{ flex: 1 }}>{text}</T>{waiting.length > 0 && <Icon name="chevron-forward" size={18} color={t.fg} />}</Pressable>;
}
/** `footer` holds the one next step, always in the same place under the thumb. */
export function Screen({ title, text, back, right, hero, footer, tabs, onRefresh, busy, children }: { title: string; text?: string; back?: boolean; right?: ReactNode; hero?: ReactNode; footer?: ReactNode; tabs?: boolean; onRefresh?: () => void; busy?: boolean; children: ReactNode }) {
  const c = useColors(); const edge = useSafeAreaInsets(); const router = useRouter(); const [pulled, setPulled] = useState(false); useEffect(() => { if (!busy) setPulled(false); }, [busy]);
  return (
    <View style={{ flex: 1, backgroundColor: c.page }}>
      <View style={{ backgroundColor: c.stone, paddingTop: edge.top + 10, paddingBottom: hero ? 14 : 16, paddingHorizontal: 16, gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 }}>
          {back && <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} style={(s) => [press(s), { width: 48, height: 48, marginLeft: -12, alignItems: 'center', justifyContent: 'center' }]}><Icon name="chevron-back" size={28} color={c.kolam} /></Pressable>}
          <View style={{ flex: 1 }}><T v={back ? 'head' : 'title'} color={c.kolam} accessibilityRole="header">{title}</T>{text && <T v="small" color="#c4d8da">{text}</T>}</View>{right}
        </View>{hero}
      </View>
      <Connection />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, paddingBottom: footer ? 24 : tabs ? 24 : edge.bottom + 24, gap: 16, width: '100%', maxWidth: 640, alignSelf: 'center' }} refreshControl={onRefresh ? <RefreshControl refreshing={pulled} onRefresh={() => { setPulled(true); onRefresh(); }} tintColor={c.water} colors={[c.water]} /> : undefined}>{children}</ScrollView>
        {footer && <View style={{ backgroundColor: c.panel, borderTopWidth: 1, borderColor: c.line, padding: 14, paddingBottom: Math.max(14, edge.bottom), }}><View style={{ gap: 10, width: '100%', maxWidth: 608, alignSelf: 'center' }}>{footer}</View></View>}
      </KeyboardAvoidingView>
    </View>
  );
}
/** Messages that belong to no field: a new assignment, a step that was sent later. */
export function Toast() {
  const { note, hush } = useWork(); const edge = useSafeAreaInsets(); const c = useColors(); const t = useTone(note?.tone ?? 'info');
  useEffect(() => { if (!note) return; const h = setTimeout(hush, note.tone === 'bad' ? 9_000 : 5_000); return () => clearTimeout(h); }, [note, hush]);
  if (!note) return null;
  return <View style={{ position: 'absolute', top: edge.top + 8, left: 12, right: 12, alignItems: 'center', pointerEvents: 'box-none' }}><Pressable accessibilityRole="alert" onPress={hush} style={{ width: '100%', maxWidth: 560, backgroundColor: c.panel, borderWidth: 1, borderColor: c.lineStrong, borderLeftWidth: 5, borderLeftColor: t.fg, borderRadius: 10, padding: 14, boxShadow: '0 12px 28px rgba(9, 32, 37, 0.28)' }}><T v="strong">{note.title}</T>{!!note.text && <T v="small" color={c.ink2}>{note.text}</T>}</Pressable></View>;
}
