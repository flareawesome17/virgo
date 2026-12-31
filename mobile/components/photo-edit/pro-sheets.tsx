/**
 * ⋯ → History (board 256): every step to go back to, and the photo's saved
 * Versions, shared with the computer. And ⋯ → Copy edits (board 257): pick
 * which parts of the edit travel.
 */
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { Canvas, Picture } from '@shopify/react-native-skia';
import { BookmarkIcon, CheckIcon } from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { Button, TextButton } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { FormInput } from '@/components/Form';
import { LoadFailed } from '@/components/LoadFailed';
import { SectionHeading } from '@/components/SectionHeading';
import { PickRow } from '@/components/PickRow';
import { SheetHeader } from '@/components/SheetHeader';
import { useTheme } from '@/src/hooks';
import type { PhotoEditVersion } from '@/src/api/endpoints/photoEdits';
import { clockTime, dayLabel } from '@/src/lib/dates';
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
  onRetry: () => void;
  saving: boolean;
}

function VersionCard({ name, detail, thumb, onPress, onLongPress }: { name: string; detail: string; thumb: Thumb | null; onPress: () => void; onLongPress?: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityRole="button"
      accessibilityLabel={`Use ${name}, ${detail}`}
      accessibilityHint={onLongPress ? 'Hold to delete it' : undefined}
      className="active:opacity-60"
      style={{ width: 104, gap: 3 }}
    >
      <View style={{ width: 104, height: 70, borderRadius: 10, overflow: 'hidden', backgroundColor: '#1C1917', alignItems: 'center', justifyContent: 'center' }}>
        {thumb && (
          <Canvas style={{ width: thumb.width, height: thumb.height }} pointerEvents="none">
            <Picture picture={thumb.picture} />
          </Canvas>
        )}
      </View>
      <Text numberOfLines={1} className="text-foreground text-meta font-semibold">
        {name}
      </Text>
      <Text numberOfLines={1} className="text-muted-foreground text-eyebrow">
        {detail}
      </Text>
    </Pressable>
  );
}

/** "Today, 4:30 PM", then the day: "Sat, Dec 19". */
function when(iso: string): string {
  const day = dayLabel(iso);
  return day === 'Today' ? `Today, ${clockTime(iso)}` : day;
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
  onDeleteVersion: (version: PhotoEditVersion) => Promise<unknown>;
  onClose: () => void;
}) {
  const palette = usePalette();
  const [naming, setNaming] = useState<string | null>(null);
  const question = useConfirm();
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
      <SheetHeader
        title="Versions"
        right={
          versions.available && naming === null ? (
            <Button
              size="sm"
              icon={BookmarkIcon}
              label="Save this one"
              busy={versions.saving && 'Saving…'}
              onPress={() => setNaming(`Version ${(versions.list?.length ?? 0) + 1}`)}
              accessibilityLabel="Save this look as a version"
              className="mr-2"
            />
          ) : undefined
        }
      />
      <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 12 }} keyboardShouldPersistTaps="handled">
        {naming !== null && (
          <View className="flex-row items-center gap-2 pb-3">
            <View className="flex-1">
              <FormInput
                value={naming}
                onChangeText={setNaming}
                autoFocus
                selectTextOnFocus
                maxLength={VERSION_NAME_MAX}
                returnKeyType="done"
                onSubmitEditing={save}
                accessibilityLabel="Version name"
              />
            </View>
            <Button size="lg" label="Save" disabled={!naming.trim()} onPress={save} accessibilityLabel="Save the version" />
          </View>
        )}
        {versions.available ? (
          versions.loading ? (
            <ActivityIndicator style={{ paddingVertical: 24 }} color={palette.mutedForeground} />
          ) : versions.failed ? (
            // It brings its own margin.
            <View className="-mx-4">
              <LoadFailed inline what="this photo’s versions" onRetry={versions.onRetry} />
            </View>
          ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingBottom: 6 }}>
              {cards.map(({ version, thumb: picture }) => (
                <VersionCard
                  key={version.id}
                  name={version.name}
                  detail={when(version.updatedAt)}
                  thumb={picture}
                  onPress={() => onUseVersion(version)}
                  onLongPress={() =>
                    question.ask({
                      title: `Delete “${version.name}”?`,
                      message: 'It goes from the computer too. The photo’s edit stays as it is.',
                      onConfirm: () => onDeleteVersion(version),
                    })
                  }
                />
              ))}
              <VersionCard name="Original" detail="As shot" thumb={original} onPress={() => onUseVersion(null)} />
            </ScrollView>
          )
        ) : (
          <Text className="text-muted-foreground text-meta pb-2">{versions.why ?? 'Versions are for photos in an album.'}</Text>
        )}
        {versions.available && (cards.length > 0 || versions.list?.length === 0) && (
          <Text className="text-muted-foreground text-meta pt-1">
            {cards.length ? 'Tap one to use it, hold to delete it. On the computer too.' : 'A version keeps a whole look under a name, to swap between. On the computer too.'}
          </Text>
        )}

        <SectionHeading className="pt-5 pb-1" note="Tap a step to go back to it. The next change starts from there.">
          History
        </SectionHeading>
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
              className="flex-row items-center gap-3 min-h-[44px] border-b border-border/40 active:opacity-60"
            >
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: current ? palette.primary : palette.border }} />
              <Text numberOfLines={1} className={`flex-1 text-body ${current ? 'text-foreground font-bold' : undone ? 'text-muted-foreground' : 'text-foreground'}`}>
                {step.label}
              </Text>
              {current && <CheckIcon size={16} color={palette.primary} />}
            </Pressable>
          );
        })}
      </ScrollView>
      {question.element}
    </BottomSheet>
  );
}

/** Parts that belong to the photo they were made on: they start unticked (board 257). */
const THIS_PHOTO: readonly GroupKey[] = ['crop', 'geometry', 'masks', 'spots'];

export function CopySheet({ visible, recipe, onCopy, onClose }: { visible: boolean; recipe: Recipe; onCopy: (groups: GroupKey[]) => void; onClose: () => void }) {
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
      <SheetHeader
        title="Copy edits"
        note="Pick what travels. Paste from ⋯ on another photo, or on many from the album."
        right={
          <TextButton
            small
            label={all ? 'None' : 'All'}
            onPress={() => setChosen(all ? [] : groups)}
            accessibilityLabel={all ? 'Choose none' : 'Choose all'}
            className="px-2 min-w-[44px]"
          />
        }
      />
      <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: 13, paddingBottom: 12 }}>
        {groups.map((key) => {
          const on = chosen.includes(key);
          return (
            <PickRow
              bare
              className="px-2"
              key={key}
              many
              title={groupSpec(key).label}
              value={detail(key)}
              on={on}
              onPress={() => setChosen((now) => (on ? now.filter((k) => k !== key) : [...now, key]))}
            />
          );
        })}
      </ScrollView>
      <View style={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: 12 }}>
        <Button
          size="lg"
          label={chosen.length ? `Copy ${chosen.length} ${chosen.length === 1 ? 'part' : 'parts'}` : 'Choose what to copy'}
          disabled={!chosen.length}
          onPress={() => onCopy(chosen)}
        />
      </View>
    </BottomSheet>
  );
}

