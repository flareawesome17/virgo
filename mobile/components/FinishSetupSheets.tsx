import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { BriefcaseIcon, ChevronRightIcon, MapPinIcon, UserIcon } from 'lucide-react-native';
import { useAuth, useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';
import { BottomSheet } from '@/components/BottomSheet';
import { RolePicker } from '@/components/RolePicker';
import { CustomRolesField } from '@/components/auth/CustomRolesField';
import { CitySuggestions } from '@/components/LocationField';
import { FormField, FormInput, FormNotice } from '@/components/Form';
import { setupLeft, type SetupStep } from '@/src/lib/setup-left';
import { closeFinishSetup, useFinishSetup, useFinishSetupRequest } from '@/src/lib/finish-setup';
import { toast } from '@/src/lib/toast';

/**
 * The Finish setting up sheets (board 310), mounted once in the signed-in
 * layout and opened from anywhere with openFinishSetup(): the banner on Home,
 * the item pinned in Notifications, Nearby's "Add your city", Apply's role
 * question (board 312).
 *
 * Each step is one sheet, saved on its own: stop after one and the banner
 * says what is left. From the list, a saved step comes back to the list;
 * opened straight at a step, it closes and carries on (`onSaved`). After the
 * last one: "You're all set up", and the banner is gone.
 *
 * Replaces the roles sheet older accounts got at launch (RolesRequired) and
 * the "Almost there" steps after an Apple or Google sign-up.
 */

const ROWS: Record<SetupStep, { title: string; body: string; Icon: typeof UserIcon }> = {
  name: { title: 'Your name', body: 'As clients and other photographers see it', Icon: UserIcon },
  roles: { title: 'What you do on a shoot', body: 'So jobs that need you find you', Icon: BriefcaseIcon },
  city: { title: 'Where you work', body: 'Your city and province. Never your street.', Icon: MapPinIcon },
};

export function FinishSetupSheets() {
  const request = useFinishSetupRequest();
  const { profile, updateProfile } = useAuth();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { left, total, done } = useFinishSetup(profile);

  // 'list', or the step on show. Set from each new request.
  const [view, setView] = useState<'list' | SetupStep>('list');
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [roles, setRoles] = useState<string[]>([]);
  const [customRoles, setCustomRoles] = useState<string[]>([]);
  const [city, setCity] = useState('');
  const [cityFocused, setCityFocused] = useState(false);
  const [province, setProvince] = useState('');

  useEffect(() => {
    if (!request) return;
    setError('');
    setView(request.step ?? (left.length === 1 ? left[0] : 'list'));
    setName(profile?.displayName ?? '');
    setRoles(profile?.roles ?? []);
    setCustomRoles(profile?.customRoles ?? []);
    setCity(profile?.addressCity ?? '');
    setProvince(profile?.addressProvince ?? '');
    // Only as a request arrives: typing must not be reset by a profile refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  const visible = !!request && !!profile;
  const direct = !!request?.step;

  const save = (step: SetupStep) => {
    if (updateProfile.isPending) return;
    setError('');
    const input =
      step === 'name'
        ? { displayName: name.trim() }
        : step === 'roles'
          ? { roles, customRoles }
          : { addressCity: city.trim(), addressProvince: province.trim(), addressCountry: 'PH' };
    updateProfile.mutate(input, {
      onSuccess: (updated) => {
        const stillLeft = setupLeft(updated);
        if (direct) {
          const then = request?.onSaved;
          closeFinishSetup();
          if (stillLeft.length === 0) toast('You’re all set up');
          then?.();
          return;
        }
        if (stillLeft.length === 0) {
          closeFinishSetup();
          toast('You’re all set up');
          return;
        }
        setView(stillLeft.length === 1 ? stillLeft[0] : 'list');
      },
      onError: (err: any) => setError(err?.reason || err?.message || 'That did not save. Try again.'),
    });
  };

  const ready =
    view === 'name'
      ? !!name.trim()
      : view === 'roles'
        ? roles.length + customRoles.length > 0
        : view === 'city'
          ? city.trim().length >= 2 && province.trim().length >= 2
          : false;

  const saveButton = (step: SetupStep) => (
    <>
      {error ? <FormNotice title="That did not save" body={error} /> : null}
      <Pressable
        onPress={() => save(step)}
        disabled={!ready || updateProfile.isPending}
        accessibilityRole="button"
        accessibilityState={{ disabled: !ready || updateProfile.isPending }}
        className={`h-[52px] rounded-[14px] items-center justify-center active:opacity-80 ${
          ready ? 'bg-action' : 'bg-muted'
        }`}
      >
        <Text className={`text-control font-semibold ${ready ? 'text-action-foreground' : 'text-muted-foreground'}`}>
          {updateProfile.isPending ? 'Saving…' : direct && request?.saveLabel ? request.saveLabel : 'Save'}
        </Text>
      </Pressable>
    </>
  );

  const title = (text: string, sub?: string) => (
    <View className="mb-4">
      <Text accessibilityRole="header" className="text-foreground text-title font-bold tracking-tight">
        {text}
      </Text>
      {sub ? <Text className="text-muted-foreground text-meta leading-5 mt-1">{sub}</Text> : null}
    </View>
  );

  return (
    <BottomSheet visible={visible} onClose={closeFinishSetup} closeLabel="Close Finish setting up">
      <View className="px-5 pt-2 pb-4">
        {view === 'list' ? (
          <>
            {title('Finish setting up', `${done} of ${total} done`)}
            {left.map((step, i) => {
              const { title: rowTitle, body, Icon } = ROWS[step];
              return (
                <Pressable
                  key={step}
                  onPress={() => {
                    setError('');
                    setView(step);
                  }}
                  accessibilityRole="button"
                  className={`min-h-[64px] flex-row items-center gap-3 active:opacity-60 ${
                    i > 0 ? 'border-t border-border/40' : ''
                  }`}
                >
                  <View className="w-8 h-8 rounded-[10px] bg-primary/10 items-center justify-center">
                    <Icon size={17} color={palette.primary} />
                  </View>
                  <View className="flex-1">
                    <Text className="text-foreground text-body font-semibold">{rowTitle}</Text>
                    <Text className="text-muted-foreground text-meta leading-[18px]">{body}</Text>
                  </View>
                  <ChevronRightIcon size={18} color={palette.mutedForeground} />
                </Pressable>
              );
            })}
          </>
        ) : null}

        {view === 'name' ? (
          <View className="gap-4">
            {title('What should we call you?', 'Apple kept your name private. Clients see this on your albums.')}
            <FormField label="Your name">
              <FormInput
                value={name}
                onChangeText={setName}
                placeholder="Your name"
                autoCapitalize="words"
                textContentType="name"
                autoComplete="name"
                maxLength={120}
              />
            </FormField>
            {saveButton('name')}
          </View>
        ) : null}

        {view === 'roles' ? (
          <View className="gap-4">
            {title(
              'What do you do on a shoot?',
              request?.saveLabel === 'Save and apply'
                ? 'Whoever posted it sees your roles with your application.'
                : 'Pick everything you do. You can change it in Settings.',
            )}
            <ScrollView style={{ maxHeight: 300 }} showsVerticalScrollIndicator={false}>
              <RolePicker selected={roles} onChange={setRoles} />
              <View className="mt-4">
                <CustomRolesField value={customRoles} onChange={setCustomRoles} listed={roles} onListed={setRoles} />
              </View>
            </ScrollView>
            {saveButton('roles')}
          </View>
        ) : null}

        {view === 'city' ? (
          <View className="gap-4">
            {title('Where do you work?')}
            <FormField label="City or municipality">
              <View>
                <FormInput
                  value={city}
                  onChangeText={setCity}
                  placeholder="Cebu City"
                  maxLength={120}
                  onFocus={() => setCityFocused(true)}
                  // A beat late, so a tap on a suggestion lands first.
                  onBlur={() => setTimeout(() => setCityFocused(false), 200)}
                />
                <CitySuggestions
                  query={city}
                  visible={cityFocused}
                  onPick={(picked) => {
                    setCity(picked);
                    setCityFocused(false);
                  }}
                />
              </View>
            </FormField>
            <FormField
              label="Province"
              hint="Your profile shows the city. Nearby uses it to place you. Virgo doesn’t ask for your street."
            >
              <FormInput value={province} onChangeText={setProvince} placeholder="Cebu" maxLength={120} />
            </FormField>
            {saveButton('city')}
          </View>
        ) : null}
      </View>
    </BottomSheet>
  );
}
