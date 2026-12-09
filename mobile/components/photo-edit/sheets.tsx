/** Save as preset, and saving the edited photo (board 192). */
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { CheckIcon } from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';
import { GROUPS, changedGroups, type GroupKey } from '@/src/lib/photo-edit/presets';
import type { Recipe } from '@/src/lib/photo-edit/recipe';

const NAME_MAX = 80;

export function SavePresetSheet({
  visible,
  recipe,
  onClose,
  onSave,
}: {
  visible: boolean;
  recipe: Recipe;
  onClose: () => void;
  onSave: (name: string, parts: GroupKey[]) => Promise<void>;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const changed = changedGroups(recipe);
  const offered = GROUPS.filter((group) => changed.includes(group.key));
  const [name, setName] = useState('');
  const [parts, setParts] = useState<Set<GroupKey>>(new Set());
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setName('');
    setProblem(null);
    // The crop and Remove's spots belong to this photo, not to a look.
    setParts(new Set(changedGroups(recipe).filter((key) => key !== 'crop' && key !== 'spots')));
    // Only when it opens: the recipe does not change while it is up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const ready = name.trim().length > 0 && parts.size > 0 && !saving;
  const submit = async () => {
    if (!ready) return;
    setSaving(true);
    setProblem(null);
    try {
      await onSave(name.trim(), GROUPS.map((group) => group.key).filter((key) => parts.has(key)));
      onClose();
    } catch (err) {
      setProblem(err instanceof Error && err.message ? err.message : 'Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheet visible={visible} onClose={onClose} dismissible={!saving}>
      <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 12 }}>
        <Text accessibilityRole="header" className="text-foreground text-[17px] leading-6 font-bold pt-1">
          Save as preset
        </Text>
        <Text className="text-muted-foreground text-[13px] leading-[18px] mt-0.5">In your presets on this phone and on the computer.</Text>
        {offered.length === 0 ? (
          <Text className="text-foreground text-[15px] mt-4">Make an edit first: there’s nothing to save yet.</Text>
        ) : (
          <>
            <Text className="text-foreground text-[13px] font-semibold mt-4 mb-1.5">Name</Text>
            <TextInput
              value={name}
              onChangeText={setName}
              autoFocus
              maxLength={NAME_MAX}
              placeholder="Warm and soft"
              placeholderTextColor={palette.mutedForeground}
              returnKeyType="done"
              onSubmitEditing={() => void submit()}
              accessibilityLabel="Name"
              className="rounded-[14px] border border-input bg-background px-4 h-12 text-foreground text-[15px]"
            />
            <Text className="text-foreground text-[13px] font-semibold mt-4 mb-1">What it sets</Text>
            {offered.map((group) => {
              const on = parts.has(group.key);
              return (
                <Pressable
                  key={group.key}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  onPress={() =>
                    setParts((now) => {
                      const next = new Set(now);
                      if (on) next.delete(group.key);
                      else next.add(group.key);
                      return next;
                    })
                  }
                  className="flex-row items-center gap-3 py-2.5 active:opacity-70"
                >
                  <View
                    className={`w-[22px] h-[22px] rounded-md items-center justify-center ${on ? 'bg-primary' : 'border border-input'}`}
                  >
                    {on && <CheckIcon size={15} color={palette.primaryForeground} />}
                  </View>
                  <View className="flex-1">
                    <Text className="text-foreground text-[15px]">{group.label}</Text>
                    <Text className="text-muted-foreground text-xs">{group.detail}</Text>
                  </View>
                </Pressable>
              );
            })}
          </>
        )}
        {problem && <Text className="text-destructive text-[13px] mt-2">Couldn’t save the preset. {problem}</Text>}
        <View className="flex-row gap-3 mt-5">
          <Pressable onPress={onClose} disabled={saving} accessibilityRole="button" className="flex-1 h-11 rounded-[14px] bg-muted items-center justify-center active:opacity-70">
            <Text className="text-foreground text-[15px] font-semibold">Cancel</Text>
          </Pressable>
          <Pressable
            onPress={() => void submit()}
            disabled={!ready}
            accessibilityRole="button"
            accessibilityState={{ disabled: !ready, busy: saving }}
            className={`flex-[2] h-11 rounded-[14px] items-center justify-center active:opacity-85 ${ready ? 'bg-action' : 'bg-muted'}`}
          >
            {saving ? (
              <ActivityIndicator color={palette.actionForeground} />
            ) : (
              <Text className={`text-[15px] font-semibold ${ready ? 'text-action-foreground' : 'text-muted-foreground'}`}>Save preset</Text>
            )}
          </Pressable>
        </View>
      </ScrollView>
    </BottomSheet>
  );
}

export type SaveWhere = 'album' | 'phone';

export interface SaveProgress {
  /** What it is doing, for the button. */
  label: string;
  /** 0–1, or null while it can't tell. */
  share: number | null;
}

export function SavePhotoSheet({
  visible,
  albumName,
  canAddToAlbum,
  size,
  progress,
  problem,
  onClose,
  onSave,
}: {
  visible: boolean;
  albumName: string | null;
  canAddToAlbum: boolean;
  /** The copy's size in pixels. */
  size: { width: number; height: number };
  progress: SaveProgress | null;
  problem: string | null;
  onClose: () => void;
  onSave: (where: SaveWhere) => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const [where, setWhere] = useState<SaveWhere>(canAddToAlbum ? 'album' : 'phone');
  const busy = progress !== null;
  const options: { value: SaveWhere; label: string; detail: string }[] = [
    ...(canAddToAlbum
      ? [{ value: 'album' as const, label: `Add to ${albumName ?? 'the album'} as a new photo`, detail: 'Next to the original. Counts toward your storage.' }]
      : []),
    { value: 'phone', label: 'Save to this phone', detail: 'Into Photos. Nothing changes in Virgo.' },
  ];
  const grouped = (n: number) => n.toLocaleString('en-US').replace(/,/g, ' ');

  return (
    <BottomSheet visible={visible} onClose={onClose} dismissible={!busy}>
      <View style={{ paddingHorizontal: 16, paddingBottom: 12, gap: 8 }}>
        <Text accessibilityRole="header" className="text-foreground text-[19px] font-bold px-1 pt-1">
          Save the edited photo
        </Text>
        <Text className="text-muted-foreground text-[13px] leading-[18px] px-1 pb-1">Your edit is already kept in Virgo. This makes the JPEG.</Text>
        {options.map((option) => {
          const on = option.value === where;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="radio"
              accessibilityState={{ checked: on, disabled: busy }}
              disabled={busy}
              onPress={() => setWhere(option.value)}
              className={`flex-row items-start gap-3 px-3.5 py-3 rounded-[14px] border ${on ? 'bg-muted border-input' : 'border-border'}`}
            >
              <View className={`w-5 h-5 mt-0.5 rounded-full items-center justify-center border-2 ${on ? 'border-primary' : 'border-input'}`}>
                {on && <View className="w-2.5 h-2.5 rounded-full bg-primary" />}
              </View>
              <View className="flex-1">
                <Text className="text-foreground text-[15px] font-semibold leading-5">{option.label}</Text>
                <Text className="text-muted-foreground text-[13px] leading-[18px] mt-0.5">{option.detail}</Text>
              </View>
            </Pressable>
          );
        })}
        <View className="flex-row items-center justify-between min-h-[44px] px-1 border-t border-border mt-1">
          <Text className="text-muted-foreground text-[15px]">Size</Text>
          <Text className="text-foreground text-[15px] font-semibold">
            Full · {grouped(size.width)} × {grouped(size.height)}
          </Text>
        </View>
        {problem && <Text className="text-destructive text-[13px] leading-[18px] px-1">{problem}</Text>}
        <Pressable
          onPress={() => onSave(where)}
          disabled={busy}
          accessibilityRole="button"
          accessibilityState={{ busy }}
          className="h-[50px] rounded-full bg-action items-center justify-center flex-row gap-2 active:opacity-85"
        >
          {busy && <ActivityIndicator color={palette.actionForeground} />}
          <Text className="text-action-foreground text-base font-bold">
            {progress ? `${progress.label}${progress.share !== null ? ` ${Math.round(progress.share * 100)}%` : ''}` : 'Save'}
          </Text>
        </Pressable>
      </View>
    </BottomSheet>
  );
}
