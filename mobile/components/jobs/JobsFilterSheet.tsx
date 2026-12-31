import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { LocateFixedIcon, MapPinIcon, XIcon } from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { Button, IconButton } from '@/components/Button';
import { ChoiceChip, ChoiceChips, FormField, FormInput, FormLabel } from '@/components/Form';
import { RolePicker } from '@/components/RolePicker';
import { SheetHeader } from '@/components/SheetHeader';
import { useTheme } from '@/src/hooks';
import { PAGE_MARGIN, SECTION_GAP } from '@/src/lib/layout';
import { PALETTES } from '@/theme';

/** The places most jobs are, to pick with a tap. */
const PLACES = ['Manila', 'Cebu', 'Davao'];

export interface JobFilters {
  place: string;
  roles: string[];
}

/**
 * Where, and which roles: the board's filters, with room to choose.
 *
 * The row above the list holds the same two things as chips; this is where a
 * place is typed and where more than one role is picked. Nothing changes on
 * the board until the button, so a half-typed town does not empty the list
 * behind the sheet.
 */
export function JobsFilterSheet({
  visible,
  filters,
  myRoles,
  myTown,
  onApply,
  onClose,
}: {
  visible: boolean;
  filters: JobFilters;
  /** The roles on your profile: what "For you" means. */
  myRoles: string[];
  /** Your own town, from your profile, offered as "Near me". */
  myTown: string | null;
  onApply: (next: JobFilters) => void;
  onClose: () => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const [place, setPlace] = useState(filters.place);
  const [roles, setRoles] = useState(filters.roles);
  useEffect(() => {
    if (!visible) return;
    setPlace(filters.place);
    setRoles(filters.roles);
    // As it opens only: the board refetching must not undo what was picked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const typed = place.trim();
  const changed = typed.length > 0 || roles.length > 0;
  // Done on the keyboard shows the jobs, as the button does (board 328).
  const show = () => {
    onApply({ place: typed, roles });
    onClose();
  };

  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <SheetHeader
        title="Filter jobs"
        right={
          changed ? (
            <Button
              size="sm"
              tone="quiet"
              label="Clear all"
              onPress={() => {
                setPlace('');
                setRoles([]);
              }}
              className="mr-2"
            />
          ) : undefined
        }
      />
      <ScrollView
        keyboardShouldPersistTaps="handled"
        bounces={false}
        contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN, paddingBottom: 12, gap: SECTION_GAP }}
      >
        <FormField label="Where">
          <View>
            <FormInput
              value={place}
              onChangeText={setPlace}
              placeholder="Anywhere"
              accessibilityLabel="Town or city"
              returnKeyType="done"
              onSubmitEditing={show}
              autoCorrect={false}
              lead={<MapPinIcon size={18} color={palette.mutedForeground} />}
              // Clear of the cross at its right.
              style={{ paddingRight: 32 }}
            />
            {place.length > 0 ? (
              <IconButton
                icon={XIcon}
                tone="muted"
                label="Clear the place"
                onPress={() => setPlace('')}
                className="absolute right-0 top-[4px]"
              />
            ) : null}
          </View>
          <ChoiceChips>
            {myTown ? (
              <ChoiceChip
                label="Near me"
                icon={LocateFixedIcon}
                selected={typed.toLowerCase() === myTown.toLowerCase()}
                onPress={() => setPlace(myTown)}
              />
            ) : null}
            <ChoiceChip label="Anywhere" selected={typed.length === 0} onPress={() => setPlace('')} />
            {PLACES.filter((p) => p.toLowerCase() !== myTown?.toLowerCase()).map((p) => (
              <ChoiceChip
                key={p}
                label={p}
                selected={typed.toLowerCase() === p.toLowerCase()}
                onPress={() => setPlace(p)}
              />
            ))}
          </ChoiceChips>
        </FormField>

        <View className="gap-2">
          <View className="flex-row flex-wrap items-baseline justify-between gap-x-3">
            <FormLabel>Roles</FormLabel>
            <Text className="text-muted-foreground text-meta">Pick as many as you do</Text>
          </View>
          {/* Says so, with a way to try again, when the roles did not load:
              there was nothing under the heading. */}
          <RolePicker selected={roles} onChange={setRoles} />
          {myRoles.length > 0 ? (
            <Text className="text-muted-foreground text-meta">
              “For you” is the roles on your profile: {myRoles.join(', ')}.
            </Text>
          ) : null}
        </View>

        <Button size="lg" label="Show jobs" onPress={show} />
      </ScrollView>
    </BottomSheet>
  );
}
