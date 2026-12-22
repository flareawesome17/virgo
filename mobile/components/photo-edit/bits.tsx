/** Small parts the editor's panels share: heads, buttons, chips, notes. */
import type { ReactNode } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Pressable } from '@/components/pressable';
import type { LucideIcon } from 'lucide-react-native';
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
        backgroundColor: fill ? EDITOR.fill : EDITOR.raised,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        opacity: disabled ? 0.4 : pressed ? 0.7 : 1,
      })}
    >
      {Icon && <Icon size={15} color="#FFFFFF" />}
      <Text style={{ color: EDITOR.text, fontSize: 13, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

export function Chip({ label, on, onPress, accessibilityLabel }: { label: string; on: boolean; onPress: () => void; accessibilityLabel?: string }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected: on }}
      style={({ pressed }) => ({
        height: 32,
        paddingHorizontal: 13,
        borderRadius: 999,
        justifyContent: 'center',
        backgroundColor: on ? '#FFFFFF' : EDITOR.raised,
        opacity: pressed ? 0.75 : 1,
      })}
    >
      <Text style={{ color: on ? EDITOR.panel : EDITOR.soft, fontSize: 13, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

/** A row of chips that runs off the right edge and scrolls. */
export function ChipRow({ children }: { children: ReactNode }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ marginRight: -20, flexGrow: 0 }}
      contentContainerStyle={{ gap: 6, paddingTop: 2, paddingBottom: 8, paddingRight: 20 }}
    >
      {children}
    </ScrollView>
  );
}

export function Segments<T extends string>({ value, options, onChange }: { value: T; options: readonly [T, string][]; onChange: (value: T) => void }) {
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: 'row', padding: 3, borderRadius: 999, backgroundColor: EDITOR.raised }}>
      {options.map(([key, label]) => {
        const on = key === value;
        return (
          <Pressable className="active:opacity-60"
            key={key}
            onPress={() => onChange(key)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            style={{ height: 28, paddingHorizontal: 12, borderRadius: 999, justifyContent: 'center', backgroundColor: on ? '#FFFFFF' : 'transparent' }}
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
