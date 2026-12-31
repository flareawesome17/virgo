import { ScrollView, Text, View } from 'react-native';
import { useRef, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { Button } from '@/components/Button';
import { ListRow } from '@/components/ListRow';
import { PersonFace } from '@/components/PersonFace';
import { PickRow } from '@/components/PickRow';
import { SheetHeader } from '@/components/SheetHeader';
import { INK_ROOM } from '@/src/lib/ink-room';


/**
 * A workspace's letter on its colour: the mark that stands for it on cards,
 * headers and pickers. The colour is the owner's choice, so it is data.
 */
export function WorkspaceTile({
  name,
  color,
  size = 48,
}: {
  name: string;
  color: string;
  size?: number;
}) {
  return (
    <View
      accessible={false}
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.27),
        backgroundColor: color,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text className="text-white font-bold" style={{ fontSize: Math.round(size * 0.42) }}>
        {name.trim().charAt(0).toUpperCase() || '·'}
      </Text>
    </View>
  );
}

/** PersonFace, with a ring around it for the faces that overlap. */
export function PersonAvatar({
  name,
  url,
  size = 36,
  ring,
}: {
  name: string;
  url?: string | null;
  size?: number;
  /** A border in this colour, for faces that overlap. */
  ring?: string;
}) {
  if (!ring) return <PersonFace name={name} url={url} size={size} />;
  return (
    <View
      className="rounded-full items-center justify-center"
      style={{ width: size, height: size, backgroundColor: ring }}
    >
      <PersonFace name={name} url={url} size={size - 4} />
    </View>
  );
}

/** Overlapping faces for the people in a workspace. */
export function PeopleStack({
  people,
  ring,
  size = 22,
  max = 4,
}: {
  people: { name: string; avatar_url: string | null }[];
  /** The surface behind them, which each face is ringed in. */
  ring: string;
  size?: number;
  max?: number;
}) {
  if (people.length === 0) return null;
  const shown = people.slice(0, max);
  const more = people.length - shown.length;
  return (
    <View
      className="flex-row items-center"
      accessible
      accessibilityLabel={people.map((p) => p.name).join(', ')}
    >
      {shown.map((person, i) => (
        <View key={`${person.name}-${i}`} style={{ marginLeft: i === 0 ? 0 : -Math.round(size * 0.3) }}>
          <PersonAvatar name={person.name} url={person.avatar_url} size={size} ring={ring} />
        </View>
      ))}
      {more > 0 && <Text className="text-muted-foreground text-meta ml-1">+{more}</Text>}
    </View>
  );
}

/** A small rounded label: "Waiting", "Hired", "You can upload". */
export function Pill({
  children,
  tone = 'primary',
  icon: Icon,
}: {
  children: ReactNode;
  icon?: LucideIcon;
  tone?: 'primary' | 'success' | 'warning' | 'danger' | 'muted' | 'info';
}) {
  const tones = {
    primary: ['bg-primary/10', 'text-primary'],
    success: ['bg-success/10', 'text-success'],
    warning: ['bg-warning/10', 'text-warning'],
    danger: ['bg-destructive/10', 'text-destructive'],
    muted: ['bg-muted', 'text-muted-foreground'],
    info: ['bg-info/10', 'text-info'],
  } as const;
  const [bg, fg] = tones[tone];
  return (
    <View className={`flex-row items-center gap-1 rounded-full px-2 py-0.5 ${bg}`}>
      {Icon ? <Icon size={11} strokeWidth={2.6} className={fg} /> : null}
      <Text className={`text-eyebrow font-bold ${fg}`}>
        {children}
        {INK_ROOM}
      </Text>
    </View>
  );
}

/**
 * A bottom sheet of actions. Alert cannot stand in: Android shows at most
 * three buttons, and a workspace's options are more than that.
 *
 * The chosen action runs once the sheet has finished closing. Most of these
 * open something else — a confirmation, another screen — and iOS will not
 * present an alert over a modal that is still on its way out.
 */
export function ActionSheet({
  visible,
  title,
  actions,
  onClose,
}: {
  visible: boolean;
  title: string;
  actions: { label: string; destructive?: boolean; onPress: () => void }[];
  onClose: () => void;
}) {
  const chosen = useRef<(() => void) | null>(null);
  const runChosen = () => {
    const run = chosen.current;
    chosen.current = null;
    run?.();
  };

  return (
    <BottomSheet visible={visible} onClose={onClose} onClosed={runChosen}>
      <SheetHeader title={title} />
      {actions.map((action) => (
        <ListRow
          key={action.label}
          sheet
          title={action.label}
          danger={action.destructive}
          onPress={() => {
            chosen.current = action.onPress;
            onClose();
          }}
        />
      ))}
      <Button size="lg" tone="quiet" label="Cancel" onPress={onClose} className="mx-5 mt-3 mb-3" />
    </BottomSheet>
  );
}

/**
 * Radio rows, the current one ticked.
 *
 * On their own so a sheet that asks for more than the one choice — a report,
 * which also takes a note — can list its options the same way ChoiceSheet
 * does without closing the moment one is picked.
 */
export function ChoiceRows<T extends string>({
  options,
  value,
  onChoose,
}: {
  options: { value: T; label: string; description?: string }[];
  value: T | null;
  onChoose: (value: T) => void;
}) {
  return (
    <>
      {options.map((option) => {
        const on = option.value === value;
        return (
          <PickRow
            key={option.value}
            bare
            title={option.label}
            note={option.description}
            on={on}
            onPress={() => onChoose(option.value)}
          />
        );
      })}
    </>
  );
}

/**
 * A bottom sheet of choices, the current one ticked. For picking one of a few
 * short options on a phone, where a dropdown costs a modal anyway.
 */
export function ChoiceSheet<T extends string>({
  visible,
  title,
  hint,
  options,
  value,
  onChoose,
  onClose,
}: {
  visible: boolean;
  title: string;
  hint?: string;
  options: { value: T; label: string; description?: string }[];
  value: T | null;
  onChoose: (value: T) => void;
  onClose: () => void;
}) {
  return (
    <BottomSheet visible={visible} onClose={onClose}>
      {/* The title stays; the choices scroll once there are more than the
          screen holds. They ran off the bottom of a small phone, out of
          reach, because nothing here could scroll. */}
      <View className="pb-3" style={{ flexShrink: 1 }}>
        <SheetHeader title={title} note={hint} />
        <ScrollView
          style={{ flexShrink: 1 }}
          contentContainerClassName="px-5"
          bounces={false}
          keyboardShouldPersistTaps="handled"
        >
          <ChoiceRows
            options={options}
            value={value}
            onChoose={(chosen) => {
              onChoose(chosen);
              onClose();
            }}
          />
        </ScrollView>
      </View>
    </BottomSheet>
  );
}
