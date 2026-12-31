/**
 * The presets' sheets (boards 215–217): the list of groups, with Bring in and
 * Show or hide; the menu a held preset opens; renaming and moving one; and
 * New preset, which asks what the preset carries, as Lightroom's Create
 * Preset does.
 */
import { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import {
  CheckIcon,
  DownloadIcon,
  EyeIcon,
  EyeOffIcon,
  FolderInputIcon,
  PencilIcon,
  RefreshCwIcon,
  Trash2Icon,
  type LucideIcon,
} from 'lucide-react-native';
import { BottomSheet, useShade } from '@/components/BottomSheet';
import { useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';
import { changedGroups, type GroupKey, type Preset } from '@/src/lib/photo-edit/presets';
import type { PresetGroup } from '@/src/lib/photo-edit/preset-groups';
import type { Recipe } from '@/src/lib/photo-edit/recipe';

const NAME_MAX = 80;
const GROUP_MAX = 120;

function usePalette() {
  const { isDark } = useTheme();
  return isDark ? PALETTES.dark : PALETTES.light;
}

function SectionLabel({ children }: { children: string }) {
  return <Text className="text-muted-foreground text-xs font-bold uppercase tracking-wider px-2 pt-3 pb-1">{children}</Text>;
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
      <View style={{ flexShrink: 1, paddingHorizontal: 12, paddingBottom: 12 }}>
        <Text accessibilityRole="header" className="text-foreground text-[19px] font-bold px-2 pt-1 pb-1">
          {editing ? 'Show or hide groups' : 'Preset groups'}
        </Text>
        {editing && <Text className="text-muted-foreground text-[13px] leading-[18px] px-2 pb-1">Hidden here only: the computer still shows them.</Text>}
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
                {label && <SectionLabel>{label}</SectionLabel>}
                <Pressable
                  onPress={() => (editing ? onToggleHidden(group.name) : onChoose(group.name))}
                  accessibilityRole={editing ? 'switch' : 'button'}
                  accessibilityState={editing ? { checked: !isHidden } : { selected: on }}
                  accessibilityLabel={editing ? `${group.name}: ${isHidden ? 'hidden' : 'shown'}` : `${group.name}, ${group.presets.length} presets`}
                  className={`flex-row items-center gap-2.5 min-h-[46px] px-2 rounded-xl active:opacity-70 ${on && !editing ? 'bg-muted' : ''}`}
                >
                  <View className="flex-1 py-1.5" style={{ opacity: editing && isHidden ? 0.45 : 1 }}>
                    <Text numberOfLines={1} className={`text-foreground text-[15px] leading-5 ${on && !editing ? 'font-bold' : 'font-medium'}`}>
                      {group.name}
                    </Text>
                    {sub && <Text className="text-muted-foreground text-xs leading-4">{sub}</Text>}
                  </View>
                  <Text className="text-muted-foreground text-[13px]" style={{ fontVariant: ['tabular-nums'] }}>
                    {group.presets.length}
                  </Text>
                  {editing ? (
                    isHidden ? (
                      <EyeOffIcon size={19} color={palette.mutedForeground} />
                    ) : (
                      <EyeIcon size={19} color={palette.foreground} />
                    )
                  ) : (
                    on && <CheckIcon size={18} color={palette.primary} strokeWidth={2.6} />
                  )}
                </Pressable>
              </View>
            );
          })}
        </ScrollView>
        <View className="flex-row gap-2 pt-2">
          {editing ? (
            <Pressable onPress={() => setEditing(false)} accessibilityRole="button" className="flex-1 h-[46px] rounded-[14px] bg-action items-center justify-center active:opacity-85">
              <Text className="text-action-foreground text-[15px] font-bold">Done</Text>
            </Pressable>
          ) : (
            <>
              <Pressable
                onPress={onBringIn}
                disabled={!!bringing}
                accessibilityRole="button"
                accessibilityLabel="Bring in presets from Files"
                className="flex-1 h-[46px] rounded-[14px] bg-muted flex-row items-center justify-center gap-2 active:opacity-70"
              >
                {bringing ? <ActivityIndicator color={palette.foreground} /> : <DownloadIcon size={17} color={palette.foreground} />}
                <Text numberOfLines={1} className="text-foreground text-sm font-bold">
                  {bringing ?? 'Bring in presets'}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setEditing(true)}
                disabled={!!bringing}
                accessibilityRole="button"
                className="flex-1 h-[46px] rounded-[14px] bg-muted flex-row items-center justify-center gap-2 active:opacity-70"
              >
                <EyeOffIcon size={17} color={palette.foreground} />
                <Text className="text-foreground text-sm font-bold">Show or hide</Text>
              </Pressable>
            </>
          )}
        </View>
        {!editing && (
          <Text className="text-muted-foreground text-xs leading-4 px-1 pt-2">
            Bring in .xmp, .lrtemplate or a .zip of them from Files, as on the computer. They go to your account and show there too.
          </Text>
        )}
      </View>
    </BottomSheet>
  );
}

// ---------------------------------------------------------------- holding a preset (216)

export type PresetAction = 'update' | 'rename' | 'move' | 'delete' | 'hide';

export function PresetMenu({ preset, onPick, onClose }: { preset: Preset | null; onPick: (action: PresetAction) => void; onClose: () => void }) {
  const shade = useShade();
  const palette = usePalette();
  const rows: { action: PresetAction; label: string; icon: LucideIcon; danger?: boolean }[] = preset?.builtIn
    ? [{ action: 'hide', label: `Hide this group`, icon: EyeOffIcon }]
    : [
        { action: 'update', label: 'Update with these edits', icon: RefreshCwIcon },
        { action: 'rename', label: 'Rename', icon: PencilIcon },
        { action: 'move', label: 'Move to another group', icon: FolderInputIcon },
        { action: 'delete', label: 'Delete', icon: Trash2Icon, danger: true },
      ];
  return (
    <Modal visible={!!preset} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" style={{ flex: 1, backgroundColor: shade, justifyContent: 'center', paddingHorizontal: 40 }}>
        <Pressable accessibilityRole="menu" accessibilityLabel={preset?.name} onPress={() => {}} className="bg-card rounded-2xl p-1.5 border border-border">
          <Text numberOfLines={1} className="text-muted-foreground text-[13px] font-bold px-2.5 pt-2 pb-1.5">
            {preset?.name}
            {preset?.builtIn ? ` · ${preset.group}` : ''}
          </Text>
          {preset?.builtIn && (
            <Text className="text-muted-foreground text-xs leading-4 px-2.5 pb-1.5">Virgo’s own presets can’t be changed. Hidden here only.</Text>
          )}
          {rows.map(({ action, label, icon: Icon, danger }) => (
            <Pressable
              key={action}
              onPress={() => onPick(action)}
              accessibilityRole="menuitem"
              className="flex-row items-center gap-3 min-h-[46px] px-2.5 rounded-xl active:bg-muted"
            >
              <Icon size={19} color={danger ? palette.destructive : palette.foreground} />
              <Text className={`text-[15px] ${danger ? 'text-destructive' : 'text-foreground'}`}>{label}</Text>
            </Pressable>
          ))}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

// ---------------------------------------------------------------- rename, move

function Buttons({ busy, ready, label, onCancel, onDone }: { busy: boolean; ready: boolean; label: string; onCancel: () => void; onDone: () => void }) {
  const palette = usePalette();
  return (
    <View className="flex-row gap-3 mt-5">
      <Pressable onPress={onCancel} disabled={busy} accessibilityRole="button" className="flex-1 h-11 rounded-[14px] bg-muted items-center justify-center active:opacity-70">
        <Text className="text-foreground text-[15px] font-semibold">Cancel</Text>
      </Pressable>
      <Pressable
        onPress={onDone}
        disabled={!ready || busy}
        accessibilityRole="button"
        accessibilityState={{ disabled: !ready, busy }}
        className={`flex-[2] h-11 rounded-[14px] items-center justify-center active:opacity-85 ${ready ? 'bg-action' : 'bg-muted'}`}
      >
        {busy ? (
          <ActivityIndicator color={palette.actionForeground} />
        ) : (
          <Text className={`text-[15px] font-semibold ${ready ? 'text-action-foreground' : 'text-muted-foreground'}`}>{label}</Text>
        )}
      </Pressable>
    </View>
  );
}

async function attempt(run: () => Promise<void>, setBusy: (busy: boolean) => void, setProblem: (problem: string | null) => void, onDone: () => void) {
  setBusy(true);
  setProblem(null);
  try {
    await run();
    onDone();
  } catch (err) {
    setProblem(err instanceof Error && err.message ? err.message : 'Check your connection and try again.');
  } finally {
    setBusy(false);
  }
}

export function RenameSheet({ preset, onSave, onClose }: { preset: Preset | null; onSave: (preset: Preset, name: string) => Promise<void>; onClose: () => void }) {
  const palette = usePalette();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!preset) return;
    setName(preset.name);
    setProblem(null);
  }, [preset]);
  const ready = !!preset && name.trim().length > 0 && name.trim() !== preset.name;
  const submit = () => preset && ready && void attempt(() => onSave(preset, name.trim()), setBusy, setProblem, onClose);
  return (
    <BottomSheet visible={!!preset} onClose={onClose} dismissible={!busy}>
      <View style={{ paddingHorizontal: 20, paddingBottom: 12 }}>
        <Text accessibilityRole="header" className="text-foreground text-[17px] leading-6 font-bold pt-1 pb-3">
          Rename preset
        </Text>
        <TextInput
          value={name}
          onChangeText={setName}
          autoFocus
          selectTextOnFocus
          maxLength={NAME_MAX}
          placeholderTextColor={palette.mutedForeground}
          returnKeyType="done"
          onSubmitEditing={submit}
          accessibilityLabel="Name"
          className="rounded-[14px] border border-input bg-background px-4 h-12 text-foreground text-[15px]"
        />
        {problem && <Text className="text-destructive text-[13px] mt-2">Couldn’t rename it. {problem}</Text>}
        <Buttons busy={busy} ready={ready} label="Rename" onCancel={onClose} onDone={submit} />
      </View>
    </BottomSheet>
  );
}

/** A choice of the person's groups, or a new one typed in. */
function GroupPicker({ groups, value, onChange }: { groups: readonly string[]; value: string; onChange: (group: string) => void }) {
  const palette = usePalette();
  // Only where it starts. After that the person says which it is: working it
  // out from the text again blanked "Wedding" at "Wed" for anyone with a group
  // called Wed.
  const [writing, setWriting] = useState(!groups.includes(value));
  return (
    <View className="gap-1">
      {groups.map((group) => {
        const on = !writing && group === value;
        return (
          <Pressable
            key={group}
            onPress={() => {
              setWriting(false);
              onChange(group);
            }}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            className={`flex-row items-center gap-3 min-h-[44px] px-3 rounded-xl ${on ? 'bg-muted' : ''}`}
          >
            <View className={`w-5 h-5 rounded-full items-center justify-center border-2 ${on ? 'border-primary' : 'border-input'}`}>
              {on && <View className="w-2.5 h-2.5 rounded-full bg-primary" />}
            </View>
            <Text numberOfLines={1} className="flex-1 text-foreground text-[15px]">
              {group}
            </Text>
          </Pressable>
        );
      })}
      {writing ? (
        <TextInput
          value={value}
          onChangeText={onChange}
          autoFocus
          maxLength={GROUP_MAX}
          placeholder="New group name"
          placeholderTextColor={palette.mutedForeground}
          accessibilityLabel="New group name"
          className="rounded-[14px] border border-input bg-background px-4 h-12 text-foreground text-[15px] mt-1"
        />
      ) : (
        <Pressable
          onPress={() => {
            setWriting(true);
            onChange('');
          }}
          accessibilityRole="button"
          className="min-h-[44px] px-3 justify-center rounded-xl active:bg-muted"
        >
          <Text className="text-primary text-[15px] font-semibold">+ New group</Text>
        </Pressable>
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
      <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 12 }}>
        <Text accessibilityRole="header" className="text-foreground text-[17px] leading-6 font-bold pt-1 pb-3">
          Move “{preset?.name}” to
        </Text>
        {preset && <GroupPicker key={preset.id} groups={groups} value={group} onChange={setGroup} />}
        {problem && <Text className="text-destructive text-[13px] mt-2">Couldn’t move it. {problem}</Text>}
        <Buttons busy={busy} ready={ready} label="Move" onCancel={onClose} onDone={submit} />
      </ScrollView>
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
  const palette = usePalette();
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

  return (
    <BottomSheet visible={visible} onClose={onClose} dismissible={!busy}>
      <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 12 }}>
        <View className="flex-row items-center pt-1 pb-2">
          <Text accessibilityRole="header" className="flex-1 text-foreground text-[19px] font-bold">
            New preset
          </Text>
          <Pressable
            onPress={submit}
            disabled={!ready || busy}
            accessibilityRole="button"
            accessibilityState={{ disabled: !ready, busy }}
            className={`h-[34px] px-4 rounded-full items-center justify-center ${ready ? 'bg-action' : 'bg-muted'}`}
          >
            {busy ? (
              <ActivityIndicator color={palette.actionForeground} />
            ) : (
              <Text className={`text-sm font-bold ${ready ? 'text-action-foreground' : 'text-muted-foreground'}`}>Save</Text>
            )}
          </Pressable>
        </View>
        {changed.size === 0 ? (
          <Text className="text-foreground text-[15px] mt-2">Make an edit first: there’s nothing to keep in a preset yet.</Text>
        ) : (
          <>
            <TextInput
              value={name}
              onChangeText={setName}
              autoFocus
              maxLength={NAME_MAX}
              placeholder="Name, like Golden wedding"
              placeholderTextColor={palette.mutedForeground}
              returnKeyType="done"
              accessibilityLabel="Name"
              className="rounded-[14px] border border-input bg-background px-4 h-12 text-foreground text-[15px]"
            />
            <SectionLabel>Group</SectionLabel>
            <GroupPicker key={visible ? 'open' : 'shut'} groups={groups} value={group} onChange={setGroup} />
            <SectionLabel>It carries</SectionLabel>
            {CARRY.map((choice) => {
              const available = has(choice);
              const on = available && chosen.has(choice.key);
              return (
                <Pressable
                  key={choice.key}
                  disabled={!available}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on, disabled: !available }}
                  onPress={() =>
                    setChosen((now) => {
                      const next = new Set(now);
                      if (next.has(choice.key)) next.delete(choice.key);
                      else next.add(choice.key);
                      return next;
                    })
                  }
                  className="flex-row items-center gap-3 py-2 px-1 active:opacity-70"
                  style={{ opacity: available ? 1 : 0.45 }}
                >
                  <View className={`w-[22px] h-[22px] rounded-md items-center justify-center ${on ? 'bg-primary' : 'border-2 border-input'}`}>
                    {on && <CheckIcon size={15} color={palette.primaryForeground} strokeWidth={3} />}
                  </View>
                  <View className="flex-1">
                    <Text className="text-foreground text-[15px] leading-5">{choice.label}</Text>
                    <Text className="text-muted-foreground text-xs leading-4">{available ? choice.detail : 'Not in this edit'}</Text>
                  </View>
                </Pressable>
              );
            })}
            <Text className="text-muted-foreground text-xs leading-4 pt-2.5 px-1">
              Kept in your account: it shows on the computer and the website too. The same choices as Lightroom’s Create Preset.
            </Text>
          </>
        )}
        {problem && <Text className="text-destructive text-[13px] mt-2">Couldn’t save the preset. {problem}</Text>}
      </ScrollView>
    </BottomSheet>
  );
}
