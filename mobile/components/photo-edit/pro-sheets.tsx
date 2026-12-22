/**
 * ⋯ → History (board 256): every step to go back to, and the photo's saved
 * Versions, shared with the computer. And ⋯ → Copy edits (board 257): pick
 * which parts of the edit travel.
 */
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Canvas, Picture } from '@shopify/react-native-skia';
import { BookmarkIcon, CheckIcon } from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { useTheme } from '@/src/hooks';
import type { PhotoEditVersion } from '@/src/api/endpoints/photoEdits';
import { changedGroups, groupSpec, type GroupKey } from '@/src/lib/photo-edit/presets';
import type { Recipe } from '@/src/lib/photo-edit/recipe';
import type { HistoryStep } from '@/src/lib/photo-edit/use-edit-history';
import { PALETTES } from '@/theme';
import type { Thumb } from './presets-panel';

function usePalette() {
  const { isDark } = useTheme();
  return isDark ? PALETTES.dark : PALETTES.light;
}

const VERSION_NAME_MAX = 60;

export interface VersionsUi {
  /** Whether this photo can have versions: one in an album, online. */
  available: boolean;
  /** Why not, when it can't. */
  why?: string;
  list: PhotoEditVersion[] | null;
  loading: boolean;
  failed: boolean;
  saving: boolean;
}

function VersionCard({ name, detail, thumb, onPress, onLongPress }: { name: string; detail: string; thumb: Thumb | null; onPress: () => void; onLongPress?: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityRole="button"
      accessibilityLabel={`Use ${name}`}
      accessibilityHint={onLongPress ? 'Hold to delete it' : undefined}
      className="active:opacity-75"
      style={{ width: 104, gap: 3 }}
    >
      <View style={{ width: 104, height: 70, borderRadius: 10, overflow: 'hidden', backgroundColor: '#1C1917', alignItems: 'center', justifyContent: 'center' }}>
        {thumb && (
          <Canvas style={{ width: thumb.width, height: thumb.height }} pointerEvents="none">
            <Picture picture={thumb.picture} />
          </Canvas>
        )}
      </View>
      <Text numberOfLines={1} className="text-foreground text-[13px] font-bold">
        {name}
      </Text>
      <Text numberOfLines={1} className="text-muted-foreground text-[11px]">
        {detail}
      </Text>
    </Pressable>
  );
}

function when(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const today = new Date();
  const time = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  if (date.toDateString() === today.toDateString()) return `Today ${time}`;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function HistorySheet({
  visible,
  steps,
  at,
  versions,
  thumb,
  onGoTo,
  onSaveVersion,
  onUseVersion,
  onDeleteVersion,
  onClose,
}: {
  visible: boolean;
  steps: readonly HistoryStep[];
  /** The step on screen. */
  at: number;
  versions: VersionsUi;
  /** A small picture of a recipe, for the version cards. */
  thumb: (recipe: Recipe | null) => Thumb | null;
  onGoTo: (id: number) => void;
  onSaveVersion: (name: string) => void;
  onUseVersion: (version: PhotoEditVersion | null) => void;
  onDeleteVersion: (version: PhotoEditVersion) => void;
  onClose: () => void;
}) {
  const palette = usePalette();
  const [naming, setNaming] = useState<string | null>(null);
  useEffect(() => {
    if (!visible) setNaming(null);
  }, [visible]);
  const original = useMemo(() => (visible ? thumb(null) : null), [visible, thumb]);
  const cards = useMemo(
    () => (visible && versions.list ? versions.list.map((version) => ({ version, thumb: thumb(version.recipe as unknown as Recipe) })) : []),
    [visible, versions.list, thumb],
  );
  const shown = steps.map((step, index) => ({ step, index })).reverse();
  const save = () => {
    const name = naming?.trim();
    if (!name) return;
    onSaveVersion(name.slice(0, VERSION_NAME_MAX));
    setNaming(null);
  };
  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 12 }} keyboardShouldPersistTaps="handled">
        <View className="flex-row items-center justify-between pt-1 pb-2">
          <Text accessibilityRole="header" className="text-foreground text-[19px] font-extrabold">
            Versions
          </Text>
          {versions.available && naming === null && (
            <Pressable
              onPress={() => setNaming(`Version ${(versions.list?.length ?? 0) + 1}`)}
              disabled={versions.saving}
              accessibilityRole="button"
              accessibilityLabel="Save this look as a version"
              className="flex-row items-center gap-1.5 h-8 pl-2.5 pr-3 rounded-full bg-foreground active:opacity-80"
            >
              {versions.saving ? <ActivityIndicator size="small" color={palette.background} /> : <BookmarkIcon size={15} color={palette.background} />}
              <Text className="text-background text-[13px] font-bold">Save this one</Text>
            </Pressable>
          )}
        </View>
        {naming !== null && (
          <View className="flex-row items-center gap-2 pb-3">
            <TextInput
              value={naming}
              onChangeText={setNaming}
              autoFocus
              selectTextOnFocus
              maxLength={VERSION_NAME_MAX}
              returnKeyType="done"
              onSubmitEditing={save}
              accessibilityLabel="Version name"
              placeholderTextColor={palette.mutedForeground}
              className="flex-1 rounded-[12px] border border-input bg-background px-3 h-11 text-foreground text-[15px]"
            />
            <Pressable onPress={save} accessibilityRole="button" accessibilityLabel="Save the version" className="h-11 px-4 rounded-[12px] bg-action items-center justify-center active:opacity-85">
              <Text className="text-action-foreground text-[14px] font-bold">Save</Text>
            </Pressable>
          </View>
        )}
        {versions.available ? (
          versions.loading ? (
            <ActivityIndicator style={{ paddingVertical: 24 }} color={palette.mutedForeground} />
          ) : versions.failed ? (
            <Text className="text-muted-foreground text-[13px] pb-2">Couldn’t get this photo’s versions. Check the connection.</Text>
          ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingBottom: 6 }}>
              {cards.map(({ version, thumb: picture }) => (
                <VersionCard
                  key={version.id}
                  name={version.name}
                  detail={when(version.updatedAt)}
                  thumb={picture}
                  onPress={() => onUseVersion(version)}
                  onLongPress={() => onDeleteVersion(version)}
                />
              ))}
              <VersionCard name="Original" detail="As shot" thumb={original} onPress={() => onUseVersion(null)} />
            </ScrollView>
          )
        ) : (
          <Text className="text-muted-foreground text-[13px] leading-[18px] pb-2">{versions.why ?? 'Versions are for photos in an album.'}</Text>
        )}
        {versions.available && (cards.length > 0 || versions.list?.length === 0) && (
          <Text className="text-muted-foreground text-[12px] leading-4 pt-1">
            {cards.length ? 'Tap one to use it, hold to delete it. On the computer too.' : 'A version keeps a whole look under a name, to swap between. On the computer too.'}
          </Text>
        )}

        <Text accessibilityRole="header" className="text-foreground text-[19px] font-extrabold pt-4 pb-1">
          History
        </Text>
        <Text className="text-muted-foreground text-[12px] leading-4 pb-1">Tap a step to go back to it. The next change starts from there.</Text>
        {shown.map(({ step, index }) => {
          const current = index === at;
          const undone = index > at;
          return (
            <Pressable
              key={step.id}
              onPress={() => onGoTo(step.id)}
              accessibilityRole="button"
              accessibilityState={{ selected: current }}
              accessibilityLabel={`${step.label}${current ? ', on screen now' : undone ? ', undone' : ''}`}
              className="flex-row items-center gap-3 min-h-[44px] border-b border-border active:opacity-70"
            >
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: current ? palette.primary : palette.border }} />
              <Text numberOfLines={1} className={`flex-1 text-[14px] ${current ? 'text-foreground font-bold' : undone ? 'text-muted-foreground' : 'text-foreground'}`}>
                {step.label}
              </Text>
              {current && <CheckIcon size={16} color={palette.primary} />}
            </Pressable>
          );
        })}
      </ScrollView>
    </BottomSheet>
  );
}

/** Parts that belong to the photo they were made on: they start unticked (board 257). */
const THIS_PHOTO: readonly GroupKey[] = ['crop', 'geometry', 'masks', 'spots'];

export function CopySheet({ visible, recipe, onCopy, onClose }: { visible: boolean; recipe: Recipe; onCopy: (groups: GroupKey[]) => void; onClose: () => void }) {
  const palette = usePalette();
  const groups = useMemo(() => changedGroups(recipe), [recipe]);
  const [chosen, setChosen] = useState<GroupKey[]>([]);
  useEffect(() => {
    if (visible) setChosen(groups.filter((key) => !THIS_PHOTO.includes(key)));
  }, [visible, groups]);
  const all = chosen.length === groups.length;
  const detail = (key: GroupKey) => {
    if (key === 'masks') return `${recipe.masks.length} ${recipe.masks.length === 1 ? 'mask' : 'masks'}`;
    if (key === 'spots') return `${recipe.spots.length} ${recipe.spots.length === 1 ? 'spot' : 'spots'}`;
    if (THIS_PHOTO.includes(key)) return 'this photo only';
    return '';
  };
  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 12 }}>
        <View className="flex-row items-center justify-between pt-1 pb-1">
          <Text accessibilityRole="header" className="text-foreground text-[19px] font-extrabold">
            Copy edits
          </Text>
          <Pressable onPress={() => setChosen(all ? [] : groups)} accessibilityRole="button" className="min-h-[32px] justify-center active:opacity-70">
            <Text className="text-primary text-[13px] font-bold">{all ? 'None' : 'All'}</Text>
          </Pressable>
        </View>
        <Text className="text-muted-foreground text-[12px] leading-4 pb-1">Pick what travels. Paste from ⋯ on another photo, or on many from the album.</Text>
        {groups.map((key) => {
          const on = chosen.includes(key);
          return (
            <Pressable
              key={key}
              onPress={() => setChosen((now) => (on ? now.filter((k) => k !== key) : [...now, key]))}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              accessibilityLabel={groupSpec(key).label}
              className="flex-row items-center gap-3 min-h-[44px] border-b border-border active:opacity-60"
            >
              <View className={`w-5 h-5 rounded-md items-center justify-center ${on ? 'bg-primary' : 'border-2 border-input'}`}>
                {on && <CheckIcon size={14} color={palette.primaryForeground} strokeWidth={3} />}
              </View>
              <Text className="flex-1 text-foreground text-[15px] font-semibold">{groupSpec(key).label}</Text>
              <Text className="text-muted-foreground text-[12px]">{detail(key)}</Text>
            </Pressable>
          );
        })}
        <Pressable
          onPress={() => onCopy(chosen)}
          disabled={!chosen.length}
          accessibilityRole="button"
          accessibilityState={{ disabled: !chosen.length }}
          className="h-[50px] mt-4 rounded-[14px] bg-action items-center justify-center active:opacity-85"
          style={{ opacity: chosen.length ? 1 : 0.45 }}
        >
          <Text className="text-action-foreground text-[15px] font-bold">
            {chosen.length ? `Copy ${chosen.length} ${chosen.length === 1 ? 'part' : 'parts'}` : 'Choose what to copy'}
          </Text>
        </Pressable>
      </ScrollView>
    </BottomSheet>
  );
}

