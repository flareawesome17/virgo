/**
 * The presets' sheets (boards 215–217): the list of groups, with Bring in and
 * Show or hide; the menu a held preset opens; moving one (renaming one is
 * RenameSheet, in sheet-parts.tsx); and New preset, which asks what the preset
 * carries, as Lightroom's Create Preset does.
 */
import { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import {
  DownloadIcon,
  EyeIcon,
  EyeOffIcon,
  FolderInputIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
  type LucideIcon,
} from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { Button, TextButton } from '@/components/Button';
import { FormInput } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { SectionHeading } from '@/components/SectionHeading';
import { PickMark } from '@/components/PickMark';
import { PickRow } from '@/components/PickRow';
import { SheetHeader } from '@/components/SheetHeader';
import { useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';
import { changedGroups, type GroupKey, type Preset } from '@/src/lib/photo-edit/presets';
import type { PresetGroup } from '@/src/lib/photo-edit/preset-groups';
import type { Recipe } from '@/src/lib/photo-edit/recipe';
import { SheetButtons, attempt } from './sheet-parts';

/** A preset's name, at most what the API keeps. */
export const PRESET_NAME_MAX = 80;
const GROUP_MAX = 120;

function usePalette() {
  const { isDark } = useTheme();
  return isDark ? PALETTES.dark : PALETTES.light;
}

// ---------------------------------------------------------------- groups (215)

const SECTION: Record<PresetGroup['kind'], string | null> = { recent: null, yours: 'Yours', brought: 'Brought in', virgo: 'Virgo' };

export function GroupsSheet({
  visible,
  groups,
  hidden,
  current,
  bringing,
  onChoose,
  onToggleHidden,
  onBringIn,
  onClose,
  onClosed,
}: {
  visible: boolean;
  /** Every group, hidden ones too. */
  groups: readonly PresetGroup[];
  hidden: readonly string[];
  current: string | null;
  /** Reading or sending presets that were brought in. */
  bringing: string | null;
  onChoose: (name: string) => void;
  onToggleHidden: (name: string) => void;
  onBringIn: () => void;
  onClose: () => void;
  onClosed?: () => void;
}) {
  const palette = usePalette();
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (visible) setEditing(false);
  }, [visible]);
  const shown = editing ? groups.filter((group) => group.kind !== 'recent') : groups.filter((group) => !hidden.includes(group.name));
  let lastKind: PresetGroup['kind'] | null = null;

  return (
    <BottomSheet visible={visible} onClose={onClose} onClosed={onClosed} dismissible={!bringing}>
      <SheetHeader title={editing ? 'Show or hide groups' : 'Preset groups'} note={editing ? 'Hidden here only: the computer still shows them.' : undefined} />
      <View style={{ flexShrink: 1, paddingHorizontal: 13, paddingBottom: 12 }}>
        <ScrollView style={{ flexShrink: 1 }}>
          {shown.map((group) => {
            const label = lastKind !== group.kind ? SECTION[group.kind] : null;
            lastKind = group.kind;
            const on = group.name === current;
            const isHidden = hidden.includes(group.name);
            const sub =
              group.kind === 'brought' ? `From Lightroom${group.approximate ? ' · some settings drawn close, not exact' : ''}` : null;
            return (
              <View key={`${group.kind}:${group.name}`}>
                {label && <SectionHeading quiet className="px-2 pt-3 pb-1">{label}</SectionHeading>}
                <Pressable
                  onPress={() => (editing ? onToggleHidden(group.name) : onChoose(group.name))}
                  accessibilityRole={editing ? 'switch' : 'button'}
                  accessibilityState={editing ? { checked: !isHidden } : { selected: on }}
                  accessibilityLabel={editing ? `${group.name}: ${isHidden ? 'hidden' : 'shown'}` : `${group.name}, ${group.presets.length} presets`}
                  className={`flex-row items-center gap-3 min-h-[52px] px-2 rounded-[14px] active:opacity-60`}
                >
                  <View className={`flex-1 py-2.5 ${editing && isHidden ? 'opacity-50' : ''}`}>
                    <Text numberOfLines={1} className="text-foreground text-body font-semibold">
                      {group.name}
                    </Text>
                    {sub && <Text className="text-muted-foreground text-meta">{sub}</Text>}
                  </View>
                  <Text className="text-muted-foreground text-meta" style={{ fontVariant: ['tabular-nums'] }}>
                    {group.presets.length}
                  </Text>
                  {editing ? (
                    isHidden ? (
                      <EyeOffIcon size={19} color={palette.mutedForeground} />
                    ) : (
                      <EyeIcon size={19} color={palette.foreground} />
                    )
                  ) : (
                    <PickMark on={on} />
                  )}
                </Pressable>
              </View>
            );
          })}
        </ScrollView>
        <View className="flex-row gap-3 pt-3 px-2">
          {editing ? (
            <Button size="lg" label="Done" onPress={() => setEditing(false)} className="flex-1" />
          ) : (
            <>
              <Button tone="quiet" icon={DownloadIcon} label="Bring in" busy={bringing} onPress={onBringIn} accessibilityLabel="Bring in presets from Files" className="flex-1" />
              <Button tone="quiet" icon={EyeOffIcon} label="Show or hide" disabled={!!bringing} onPress={() => setEditing(true)} className="flex-1" />
            </>
          )}
        </View>
        {!editing && (
          <Text className="text-muted-foreground text-meta px-2 pt-2">
            Bring in .xmp, .lrtemplate or a .zip of them from Files, as on the computer. They go to your account and show there too.
          </Text>
        )}
      </View>
    </BottomSheet>
  );
}

// ---------------------------------------------------------------- holding a preset (216)

export type PresetAction = 'update' | 'rename' | 'move' | 'delete' | 'hide';

export function PresetMenu({
  preset,
  onPick,
  onClose,
  onClosed,
}: {
  preset: Preset | null;
  onPick: (action: PresetAction) => void;
  onClose: () => void;
  /** Once the menu has fully gone: the time to open what was picked. */
  onClosed?: () => void;
}) {
  const rows: { action: PresetAction; label: string; icon: LucideIcon; danger?: boolean }[] = preset?.builtIn
    ? [{ action: 'hide', label: `Hide this group`, icon: EyeOffIcon }]
    : [
        { action: 'update', label: 'Update with these edits', icon: RefreshCwIcon },
        { action: 'rename', label: 'Rename', icon: PencilIcon },
        { action: 'move', label: 'Move to another group', icon: FolderInputIcon },
        { action: 'delete', label: 'Delete', icon: Trash2Icon, danger: true },
      ];
  return (
    <BottomSheet visible={!!preset} onClose={onClose} onClosed={onClosed}>
      <SheetHeader
        title={preset ? `${preset.name}${preset.builtIn ? ` · ${preset.group}` : ''}` : ''}
        note={preset?.builtIn ? 'Virgo’s own presets can’t be changed. Hidden here only.' : undefined}
      />
      {rows.map(({ action, label, icon, danger }) => (
        <ListRow key={action} sheet icon={icon} title={label} danger={danger} onPress={() => onPick(action)} />
      ))}
    </BottomSheet>
  );
}

// ---------------------------------------------------------------- moving one

/** A choice of the person's groups, or a new one typed in. */
function GroupPicker({ groups, value, onChange }: { groups: readonly string[]; value: string; onChange: (group: string) => void }) {
  // Only where it starts. After that the person says which it is: working it
  // out from the text again blanked "Wedding" at "Wed" for anyone with a group
  // called Wed.
  const [writing, setWriting] = useState(!groups.includes(value));
  return (
    <View className="gap-1" accessibilityRole="radiogroup">
      {groups.map((group) => (
        <PickRow
          bare
          className="px-2"
          key={group}
          title={group}
          on={!writing && group === value}
          onPress={() => {
            setWriting(false);
            onChange(group);
          }}
        />
      ))}
      {writing ? (
        <View className="px-2 pt-1">
          <FormInput value={value} onChangeText={onChange} autoFocus maxLength={GROUP_MAX} placeholder="New group name" accessibilityLabel="New group name" />
        </View>
      ) : (
        <TextButton
          label="New group"
          icon={PlusIcon}
          onPress={() => {
            setWriting(true);
            onChange('');
          }}
          className="self-start px-2"
        />
      )}
    </View>
  );
}

export function MoveSheet({
  preset,
  groups,
  onMove,
  onClose,
}: {
  preset: Preset | null;
  groups: readonly string[];
  onMove: (preset: Preset, group: string) => Promise<void>;
  onClose: () => void;
}) {
  const [group, setGroup] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // While drawing, not after: the picker decides once, as it appears, whether
  // the group is one of the person's own, so it has to be the right one by then.
  const [opened, setOpened] = useState<Preset | null>(null);
  if (preset !== opened) {
    setOpened(preset);
    if (preset) {
      setGroup(preset.group);
      setProblem(null);
    }
  }
  const ready = !!preset && group.trim().length > 0 && group.trim() !== preset.group;
  const submit = () => preset && ready && void attempt(() => onMove(preset, group.trim()), setBusy, setProblem, onClose);
  return (
    <BottomSheet visible={!!preset} onClose={onClose} dismissible={!busy}>
      <SheetHeader title={`Move “${preset?.name ?? ''}” to`} />
      <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 13 }}>
        {preset && <GroupPicker key={preset.id} groups={groups} value={group} onChange={setGroup} />}
        {problem && <Text className="text-destructive text-meta mt-2 px-2">Couldn’t move it. {problem}</Text>}
      </ScrollView>
      <SheetButtons
        label="Move"
        busyLabel="Moving…"
        busy={busy}
        ready={ready}
        missing={group.trim() ? 'It’s in this group now. Choose another.' : 'Give the new group a name.'}
        onCancel={onClose}
        onDone={submit}
      />
    </BottomSheet>
  );
}

// ---------------------------------------------------------------- new preset (217)

export interface CarryChoice {
  key: string;
  label: string;
  detail: string;
  groups: readonly GroupKey[];
  /** Ticked unless the person says otherwise, when the edit has it. */
  usual: boolean;
}

/** What a preset can carry, as Lightroom's Create Preset groups it. */
export const CARRY: readonly CarryChoice[] = [
  { key: 'light', label: 'Profile and Light', detail: 'Exposure to blacks, the curve, and the look it starts from', groups: ['profile', 'light', 'curve'], usual: true },
  { key: 'balance', label: 'White balance', detail: 'Off: each photo keeps its own', groups: ['whiteBalance'], usual: false },
  { key: 'colour', label: 'Colour, mixer and grading', detail: 'Vibrance, saturation, black and white, the mixer, grading', groups: ['colour', 'mixer', 'grading', 'calibration'], usual: true },
  { key: 'effects', label: 'Effects', detail: 'Texture, clarity, dehaze, vignette, grain, sharpening', groups: ['effects', 'detail'], usual: true },
  { key: 'lens', label: 'Lens corrections', detail: 'Turns them on for each photo’s own lens', groups: ['optics', 'geometry'], usual: true },
  { key: 'masks', label: 'Masks', detail: 'Fitted to each photo’s size', groups: ['masks'], usual: false },
  { key: 'crop', label: 'Crop', detail: 'The same shape and straightening on each photo', groups: ['crop'], usual: false },
  { key: 'spots', label: 'Removed spots', detail: 'At the same places on each photo', groups: ['spots'], usual: false },
];

export function NewPresetSheet({
  visible,
  recipe,
  groups,
  defaultGroup,
  onSave,
  onClose,
}: {
  visible: boolean;
  recipe: Recipe;
  /** The person's own groups. */
  groups: readonly string[];
  defaultGroup: string;
  onSave: (name: string, group: string, parts: GroupKey[], withLens: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [group, setGroup] = useState(defaultGroup);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const changed = new Set(changedGroups(recipe));
  const has = (choice: CarryChoice) => choice.groups.some((key) => changed.has(key));

  // The group as it opens, while drawing: see MoveSheet.
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) setGroup(defaultGroup);
  }
  useEffect(() => {
    if (!visible) return;
    setName('');
    setProblem(null);
    setChosen(new Set(CARRY.filter((choice) => choice.usual && choice.groups.some((key) => changed.has(key))).map((choice) => choice.key)));
    // Only when it opens: the edit doesn't change while it is up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const parts = CARRY.filter((choice) => chosen.has(choice.key) && has(choice)).flatMap((choice) => choice.groups.filter((key) => changed.has(key)));
  const ready = name.trim().length > 0 && group.trim().length > 0 && parts.length > 0;
  const submit = () => ready && void attempt(() => onSave(name.trim(), group.trim(), parts, chosen.has('lens')), setBusy, setProblem, onClose);

  const missing = !changed.size
    ? null
    : !name.trim()
      ? 'Give it a name to save it.'
      : !group.trim()
        ? 'Give the new group a name.'
        : 'Choose at least one thing for it to carry.';

  /** Asks before a typed name goes, as every form does (useDiscardGuard). */
  const close = () => {
    if (!name.trim()) {
      onClose();
      return;
    }
    Alert.alert('Discard this preset?', 'What you have typed here will be lost.', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: onClose },
    ]);
  };

  return (
    <BottomSheet visible={visible} onClose={close} dismissible={!busy}>
      <SheetHeader title="New preset" />
      <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 13, paddingBottom: 4 }}>
        {changed.size === 0 ? (
          <Text className="text-foreground text-body px-2">Make an edit first: there’s nothing to keep in a preset yet.</Text>
        ) : (
          <>
            <View className="px-2">
              <FormInput
                value={name}
                onChangeText={setName}
                autoFocus
                maxLength={PRESET_NAME_MAX}
                placeholder="Name, like Golden wedding"
                returnKeyType="done"
                accessibilityLabel="Name"
              />
            </View>
            <SectionHeading quiet className="px-2 pt-4 pb-1">Group</SectionHeading>
            <GroupPicker key={visible ? 'open' : 'shut'} groups={groups} value={group} onChange={setGroup} />
            <SectionHeading quiet className="px-2 pt-4 pb-1">It carries</SectionHeading>
            {CARRY.map((choice) => {
              const available = has(choice);
              return (
                <PickRow
                  bare
                  className="px-2"
                  key={choice.key}
                  many
                  title={choice.label}
                  note={available ? choice.detail : 'Not in this edit'}
                  on={available && chosen.has(choice.key)}
                  disabled={!available}
                  onPress={() =>
                    setChosen((now) => {
                      const next = new Set(now);
                      if (next.has(choice.key)) next.delete(choice.key);
                      else next.add(choice.key);
                      return next;
                    })
                  }
                />
              );
            })}
            <Text className="text-muted-foreground text-meta pt-2.5 px-2">
              Kept in your account: it shows on the computer and the website too. The same choices as Lightroom’s Create Preset.
            </Text>
          </>
        )}
        {problem && <Text className="text-destructive text-meta mt-2 px-2">Couldn’t save the preset. {problem}</Text>}
      </ScrollView>
      <SheetButtons label="Save" busyLabel="Saving…" busy={busy} ready={ready} missing={missing} onCancel={close} onDone={submit} />
    </BottomSheet>
  );
}
