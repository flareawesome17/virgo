import { Pressable, Text, View } from 'react-native';
import { PinIcon, UserCheckIcon } from 'lucide-react-native';
import { Button } from '@/components/Button';
import { FormCard } from '@/components/Form';
import { SectionHeading } from '@/components/SectionHeading';
import { useAuth, useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';
import { LATER_DAYS, setupLeft, setupLeftLine } from '@/src/lib/setup-left';
import { openFinishSetup, useFinishSetup } from '@/src/lib/finish-setup';
import { toast } from '@/src/lib/toast';

/**
 * "Finish setting up" (board 309): the top of Home, above Get started, for an
 * account still missing a role or a city — a new one, or an older Apple,
 * Google or email account.
 *
 * It says what is left and why, in one sentence. Finish opens the sheets
 * (FinishSetupSheets). There is no ✕: Later hides it for three days, then it
 * comes back, and it goes for good once everything is filled in, on any
 * device. It never blocks anything.
 */
export function FinishSetupBanner() {
  const { profile } = useAuth();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { left, total, done, hidden, later, undoLater } = useFinishSetup(profile);

  if (!profile || left.length === 0 || hidden) return null;

  const onLater = () => {
    later();
    toast({
      text: `We’ll remind you in ${LATER_DAYS} days.`,
      icon: 'none',
      action: { label: 'Undo', onPress: undoLater },
    });
  };

  return (
    <View accessibilityRole="summary" accessibilityLabel="Finish setting up" className="mx-5 mt-4 mb-2">
      <FormCard>
        <View className="p-4 gap-3">
          <View className="flex-row items-start gap-3">
            <UserCheckIcon size={20} color={palette.primary} />
            <SectionHeading
              className="flex-1"
              note={`${setupLeftLine(left)} The job board and Nearby run on ${left.length === 1 ? 'it' : 'them'}.`}
            >
              Finish setting up
            </SectionHeading>
          </View>

          <View className="flex-row gap-1" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
            {Array.from({ length: total }, (_, i) => (
              <View key={i} className={`flex-1 h-1 rounded-full ${i < done ? 'bg-primary' : 'bg-muted'}`} />
            ))}
          </View>

          <View className="flex-row items-center gap-3">
            <Text className="flex-1 text-muted-foreground text-meta">
              {done} of {total} done
            </Text>
            <Button tone="quiet" label="Later" onPress={onLater} accessibilityHint={`Hides this for ${LATER_DAYS} days`} />
            <Button label="Finish" onPress={() => openFinishSetup()} />
          </View>
        </View>
      </FormCard>
    </View>
  );
}

/**
 * The same reminder pinned at the top of Notifications (board 311). It stays
 * the whole time, Later or not: Mark all read, the filters and Clear do not
 * touch it, because it is not a notification from the server but the profile
 * itself saying what is missing. Finishing is the one way to clear it. No push
 * and no email about it: it stays in the app, where it cannot become spam.
 */
export function FinishSetupPinned() {
  const { profile } = useAuth();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const left = setupLeft(profile);
  if (!profile || left.length === 0) return null;

  return (
    <Pressable
      onPress={() => openFinishSetup()}
      accessibilityRole="button"
      accessibilityLabel={`Finish setting up. ${setupLeftLine(left)} Pinned until it is done.`}
      className="mx-5 mb-2 rounded-[14px] bg-primary/10 p-4 flex-row items-center gap-3 active:opacity-60"
    >
      <UserCheckIcon size={20} color={palette.primary} />
      <View className="flex-1 min-w-0">
        <Text className="text-foreground text-body font-semibold">Finish setting up</Text>
        <Text className="text-secondary-foreground text-meta">
          {left.length} {left.length === 1 ? 'thing' : 'things'} left · stays here until it’s done
        </Text>
      </View>
      <PinIcon size={16} color={palette.primary} />
    </Pressable>
  );
}
