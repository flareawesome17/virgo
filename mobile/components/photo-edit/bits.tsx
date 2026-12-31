/** Small parts the editor's panels share: heads, buttons, chips, switches, notes. */
import type { ReactNode } from 'react';
import { ActivityIndicator, ScrollView, Switch, Text, View, type SwitchProps } from 'react-native';
import { Pressable } from '@/components/pressable';
import type { LucideIcon } from 'lucide-react-native';
import { MIXER_COLOURS, MIXER_SWATCH, type MixerColour } from '@/src/lib/photo-edit/crs';
import { EDITOR } from './theme';

export function PanelHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 }}>
      <Text accessibilityRole="header" style={{ flex: 1, color: EDITOR.text, fontSize: 17, fontWeight: '700' }}>
        {title}
      </Text>
      {children}
    </View>
  );
}

/** A small heading over a group of sliders. */
export function SectionTitle({ title }: { title: string }) {
  return (
    <Text accessibilityRole="header" style={{ color: EDITOR.muted, fontSize: 13, fontWeight: '600', marginTop: 14, marginBottom: 2 }}>
      {title}
    </Text>
  );
}

/**
 * The editor's own button, on its dark ground: the app's height, corner and
 * text. `fill` is the main one of a place, the other the quiet one.
 */
export function DarkButton({
  label,
  onPress,
  icon: Icon,
  fill = false,
  busy,
  disabled = false,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  icon?: LucideIcon;
  fill?: boolean;
  /** What it says while it works. */
  busy?: string | false;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  const off = disabled && !busy;
  const ink = off ? EDITOR.muted : EDITOR.text;
  return (
    <Pressable
      onPress={onPress}
      disabled={off || !!busy}
      accessibilityRole="button"
      accessibilityLabel={busy || accessibilityLabel || label}
      accessibilityState={{ disabled: off || !!busy, busy: !!busy }}
      style={({ pressed }) => ({
        minHeight: 44,
        paddingHorizontal: 20,
        borderRadius: 14,
        backgroundColor: fill && !off ? EDITOR.fill : EDITOR.raised,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      {busy ? <ActivityIndicator size="small" color={ink} /> : Icon ? <Icon size={17} color={ink} /> : null}
      <Text style={{ color: ink, fontSize: 15, fontWeight: '600', textAlign: 'center', flexShrink: 1 }}>{busy || label}</Text>
    </Pressable>
  );
}

/** A small one in a panel's head or on a row: 32 to look at, 44 to touch. */
export function SmallButton({
  label,
  icon: Icon,
  onPress,
  fill = false,
  disabled = false,
  accessibilityLabel,
}: {
  label: string;
  icon?: LucideIcon;
  onPress: () => void;
  fill?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      hitSlop={6}
      style={({ pressed }) => ({
        height: 32,
        paddingLeft: Icon ? 10 : 12,
        paddingRight: 12,
        borderRadius: 999,
        backgroundColor: fill && !disabled ? EDITOR.fill : EDITOR.raised,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      {Icon && <Icon size={15} color={disabled ? EDITOR.muted : EDITOR.text} />}
      <Text style={{ color: disabled ? EDITOR.muted : EDITOR.text, fontSize: 13, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

/** A round icon that stays on: white while it is. */
export function RoundToggle({
  icon: Icon,
  on,
  label,
  asSwitch = false,
  onPress,
}: {
  icon: LucideIcon;
  on: boolean;
  label: string;
  /** Read out as on or off, for a label that names the thing and not the tap. */
  asSwitch?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={asSwitch ? 'switch' : 'button'}
      accessibilityLabel={label}
      accessibilityState={asSwitch ? { checked: on } : { selected: on }}
      hitSlop={{ top: 6, bottom: 6, left: 2, right: 2 }}
      style={({ pressed }) => ({
        width: 40,
        height: 32,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: on ? '#FFFFFF' : EDITOR.raised,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Icon size={17} color={on ? EDITOR.panel : '#FFFFFF'} />
    </Pressable>
  );
}

/** The panels' on/off switch: dark in both themes, as everything on them is. */
export function EditorSwitch(props: Omit<SwitchProps, 'trackColor' | 'thumbColor' | 'ios_backgroundColor'>) {
  return (
    <Switch
      {...props}
      // Off, the platform's own track is dark grey: on this dark panel it
      // disappeared and only the knob showed.
      trackColor={{ false: '#57514C', true: EDITOR.accent }}
      ios_backgroundColor="#57514C"
      thumbColor="#FFFFFF"
    />
  );
}

export function Chip({ label, on, onPress, accessibilityLabel }: { label: string; on: boolean; onPress: () => void; accessibilityLabel?: string }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected: on }}
      hitSlop={{ top: 6, bottom: 6, left: 3, right: 3 }}
      style={({ pressed }) => ({
        height: 32,
        paddingHorizontal: 13,
        borderRadius: 999,
        justifyContent: 'center',
        backgroundColor: on ? '#FFFFFF' : EDITOR.raised,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Text style={{ color: on ? EDITOR.panel : EDITOR.soft, fontSize: 13, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

/** The mixer's eight colours: the photo's, and a mask's own. */
export function ColourSwatches({ value, onChange }: { value: MixerColour; onChange: (colour: MixerColour) => void }) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Colour" style={{ flexDirection: 'row', justifyContent: 'space-between', paddingTop: 6, paddingBottom: 10, paddingHorizontal: 2 }}>
      {MIXER_COLOURS.map((colour) => {
        const on = colour === value;
        return (
          <Pressable
            key={colour}
            className="active:opacity-60"
            onPress={() => onChange(colour)}
            accessibilityRole="radio"
            accessibilityLabel={colour}
            accessibilityState={{ checked: on }}
            // Eight across leave no more room than this between them.
            hitSlop={{ top: 7, bottom: 7, left: 3, right: 3 }}
            style={{
              width: 30,
              height: 30,
              borderRadius: 15,
              backgroundColor: MIXER_SWATCH[colour],
              borderWidth: on ? 3 : 0,
              borderColor: EDITOR.panel,
              outlineColor: '#FFFFFF',
              outlineWidth: on ? 2 : 0,
              outlineStyle: 'solid',
            }}
          />
        );
      })}
    </View>
  );
}

/** A row of chips that runs off the right edge and scrolls. The scroller cuts touches at its edge, so the room for them is inside it. */
export function ChipRow({ children }: { children: ReactNode }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ marginRight: -20, flexGrow: 0 }}
      contentContainerStyle={{ gap: 6, paddingVertical: 6, paddingRight: 20 }}
    >
      {children}
    </ScrollView>
  );
}

export function Segments<T extends string>({
  value,
  options,
  onChange,
  tight = false,
}: {
  value: T;
  options: readonly [T, string][];
  onChange: (value: T) => void;
  /** Three beside a button, on a narrow phone. */
  tight?: boolean;
}) {
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: 'row', padding: 3, borderRadius: 999, backgroundColor: EDITOR.raised }}>
      {options.map(([key, label]) => {
        const on = key === value;
        return (
          <Pressable
            key={key}
            className="active:opacity-60"
            onPress={() => onChange(key)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            hitSlop={{ top: 8, bottom: 8 }}
            style={{ height: 28, paddingHorizontal: tight ? 8 : 12, borderRadius: 999, justifyContent: 'center', backgroundColor: on ? '#FFFFFF' : 'transparent' }}
          >
            <Text style={{ color: on ? EDITOR.panel : EDITOR.soft, fontSize: 13, fontWeight: on ? '700' : '600' }}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Note({ icon: Icon, children, tone = 'plain' }: { icon: LucideIcon; children: ReactNode; tone?: 'plain' | 'warning' }) {
  return (
    <View style={{ flexDirection: 'row', gap: 10, padding: 12, borderRadius: 14, backgroundColor: EDITOR.raised, marginTop: 6, marginBottom: 4 }}>
      <Icon size={18} color={tone === 'warning' ? EDITOR.danger : EDITOR.accent} />
      <Text style={{ flex: 1, color: EDITOR.soft, fontSize: 13, lineHeight: 18 }}>{children}</Text>
    </View>
  );
}
