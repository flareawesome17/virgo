import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CameraIcon } from 'lucide-react-native';
import { useQueryClient } from '@tanstack/react-query';
import { COVER_ASPECT, queryKeys, titleFromRoles, type AuthUser } from '@/src/api';
import { useAuth, useUpdateProfileFlags } from '@/src/hooks';
import { CustomRolesField } from '@/components/auth/CustomRolesField';
import { Button, TextButton } from '@/components/Button';
import {
  FormCard, FormField, FormFooter, FormHint, FormInput, FormSaveError, FormSection, FormSwitchRow,
} from '@/components/Form';
import { FormHeader } from '@/components/FormHeader';
import { KeyboardFrame, KeyboardScroll } from '@/components/KeyboardForm';
import { CitySuggestions } from '@/components/LocationField';
import { ProfileAvatar } from '@/components/ProfileParts';
import { useAvatarEditor, useCoverEditor } from '@/components/ProfilePhotoEditors';
import { RemoteImage } from '@/components/RemoteImage';
import { RolePicker } from '@/components/RolePicker';
import { SectionHeading } from '@/components/SectionHeading';
import { useDiscardGuard } from '@/src/lib/discard-guard';
import { KEYBOARD_DONE } from '@/src/lib/keyboard-done';
import { PAGE_MARGIN, SECTION_GAP } from '@/src/lib/layout';
import { toast, toastError } from '@/src/lib/toast';

/** The ring ProfileAvatar draws is inside its size: this leaves 88 of photo. */
const PHOTO = 96;

/** What fits on one line of the Title field on a small phone. */
const TITLE_HINT_MAX = 30;

export default function ProfileSettingsScreen() {
  const queryClient = useQueryClient();
  const { user, profile, updateProfile } = useAuth();
  // The photo and the cover each upload and save on their own, so neither
  // puts the form's Save into "Saving…" nor the other into "Uploading…".
  const avatar = useAvatarEditor();
  const cover = useCoverEditor();
  // One per switch: two quick toggles on a shared mutation would only report
  // the second's outcome, and a failed first would never be put back.
  const availabilityFlag = useUpdateProfileFlags();
  const studioFlag = useUpdateProfileFlags();

  // Seeded from the real profile once it loads. Every field was previously
  // hardcoded and Save only raised an alert — nothing persisted.
  const [name, setName] = useState('');
  // What somebody typed. The field shows `title`, worked out below, which is
  // this unless the title is still following the roles.
  const [ownTitle, setOwnTitle] = useState('');
  const [phone, setPhone] = useState('');
  const [website, setWebsite] = useState('');
  const [bio, setBio] = useState('');
  const [roles, setRoles] = useState<string[]>([]);
  const [customRoles, setCustomRoles] = useState<string[]>([]);
  const [studioName, setStudioName] = useState('');
  const [socialHandle, setSocialHandle] = useState('');
  // Where you work: a city and a province, and nothing else (Round 6, board
  // 313). No street, postal code or country: Virgo no longer keeps a street,
  // and the country stays the Philippines without a field.
  const [city, setCity] = useState('');
  const [cityFocused, setCityFocused] = useState(false);
  const [province, setProvince] = useState('');
  const [availableForBookings, setAvailableForBookings] = useState(false);
  const [showStudio, setShowStudio] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  /*
   * Whether Title is still tracking the roles.
   *
   * True until somebody types their own. Leaving Title blank is the common
   * case, and a profile with no title reads as unfinished when the person has
   * already said exactly what they do one field below.
   */
  const [titleFollowsRoles, setTitleFollowsRoles] = useState(true);

  useEffect(() => {
    if (!profile || hydrated) return;
    setName(profile.displayName ?? '');
    setOwnTitle(profile.title ?? '');
    setPhone(profile.phone ?? '');
    setWebsite(profile.website ?? '');
    setBio(profile.bio ?? '');
    setRoles(profile.roles ?? []);
    setCustomRoles(profile.customRoles ?? []);

    /*
     * Does the saved title look like one the roles produced?
     *
     * If it does — or there is none — Title keeps tracking the roles, so adding
     * Videographer later updates it. Anything else was written deliberately and
     * stays: changing a role must not rewrite "Wedding & lifestyle
     * photographer".
     */
    const savedTitle = (profile.title ?? '').trim();
    setTitleFollowsRoles(
      savedTitle === '' ||
        savedTitle ===
          titleFromRoles([...(profile.roles ?? []), ...(profile.customRoles ?? [])]),
    );

    setStudioName(profile.studioName ?? '');
    setSocialHandle(profile.socialHandle ?? '');
    setCity(profile.addressCity ?? '');
    setProvince(profile.addressProvince ?? '');
    // Off unless the API says otherwise: an older one sends neither key.
    setAvailableForBookings(profile.availableForBookings ?? false);
    setShowStudio(profile.showStudio ?? false);
    setHydrated(true);
  }, [profile, hydrated]);

  /** "Photographer & Videographer", from whatever is selected below. */
  const derivedTitle = titleFromRoles([...roles, ...customRoles]);
  const noRoles = roles.length + customRoles.length === 0;
  // Roles can be changed but not emptied once chosen. An account with none
  // yet can still save the rest; Finish setting up asks for them (Round 6).
  const hadRoles = (profile?.roles ?? []).length + (profile?.customRoles ?? []).length > 0;
  const rolesEmptied = noRoles && hadRoles;

  /*
   * Keeps Title in step with the roles until somebody writes their own.
   *
   * Worked out here, as on the web, and never copied into the field by an
   * effect. An effect did that until December 2026, and it ran in the same
   * pass that filled the form in, while it still believed the title followed
   * the roles: every title somebody had written opened as an empty field, and
   * Save then removed it from the account.
   */
  const title = titleFollowsRoles ? derivedTitle : ownTitle;

  // Why the last Save failed, said above the button (boards 262, 263).
  const [saveError, setSaveError] = useState<unknown>(null);
  // The switches save as they move, so they are not changes to lose. A title
  // still following the roles is the roles' doing, not typing.
  const { markSaved } = useDiscardGuard(
    {
      name,
      title: titleFollowsRoles ? null : title,
      phone,
      website,
      bio,
      roles,
      customRoles,
      studioName,
      socialHandle,
      city,
      province,
    },
    hydrated,
  );

  // Empty string means "cleared", which the API models as null.
  const orNull = (v: string) => (v.trim() ? v.trim() : null);

  /*
   * Where you work is both or neither.
   *
   * Untouched, it is left out of the save entirely, so an account with no
   * city yet can edit the rest of its profile; Finish setting up asks for it.
   * Touched, it needs both: a city with no province places nobody.
   */
  const address = {
    addressCity: city.trim(),
    addressProvince: province.trim(),
    // Kept as it is, or the Philippines for a first city.
    addressCountry: profile?.addressCountry || 'PH',
  };
  // A city already on the account counts as started even when both fields
  // have been emptied: it can be changed but not removed (Nearby runs on it).
  const addressStarted = Boolean(profile?.addressCity) || !!address.addressCity || !!address.addressProvince;
  const addressMissing = !addressStarted
    ? []
    : ([
        // The server's own minimums, so Save is refused here with the reason.
        address.addressCity.length < 2 && 'a city or municipality',
        address.addressProvince.length < 2 && 'a province or region',
      ].filter(Boolean) as string[]);

  /*
   * It stays open after a save, unlike the other forms, because two things on
   * it only follow one: "Show studio on profile" can be turned on once the
   * studio's name is saved, and only a saved city can say whether Nearby knew
   * where it is.
   */
  const handleSave = () => {
    setSaveError(null);
    updateProfile.mutate(
      {
        displayName: orNull(name),
        title: orNull(title),
        phone: orNull(phone),
        website: orNull(website),
        // No location: the API sets it from the address — "Cebu City, Cebu".
        bio: orNull(bio),
        studioName: orNull(studioName),
        socialHandle: orNull(socialHandle),
        // Omitted when empty: the API requires at least one, and an empty
        // array would fail the whole save rather than just leaving roles be.
        // The two kinds are sent together: the API reads them as a pair and
        // refuses only when both would be empty.
        ...(noRoles ? {} : { roles, customRoles }),
        ...(addressStarted ? address : {}),
      },
      {
        onSuccess: () => {
          markSaved();
          toast('Saved');
        },
        onError: (err) => setSaveError(err),
      },
    );
  };

  /**
   * A switch saves the moment it moves, in a request of its own.
   *
   * Shown moved straight away and put back if the save fails — to what the
   * session holds, not simply to the opposite, so a failure after an earlier
   * toggle that did save lands on the value the server actually has.
   */
  const saveFlag = (key: 'availableForBookings' | 'showStudio', next: boolean) => {
    const set = key === 'availableForBookings' ? setAvailableForBookings : setShowStudio;
    const mutation = key === 'availableForBookings' ? availabilityFlag : studioFlag;
    set(next);
    mutation.mutate(key === 'availableForBookings' ? { availableForBookings: next } : { showStudio: next }, {
      onError: (err) => {
        const saved = queryClient.getQueryData<AuthUser | null>(queryKeys.auth.session);
        set(saved?.[key] ?? false);
        toastError("Couldn't save that setting", err, () => saveFlag(key, next));
      },
    });
  };

  /*
   * Where the saved address put them in Nearby, said under the city — but
   * only while the city and province on screen are the saved ones, or it
   * would describe an address that is not there any more. Nothing from an
   * API too old to say.
   */
  const addressSaved =
    !!profile?.addressCity &&
    city.trim() === profile.addressCity.trim() &&
    province.trim() === (profile.addressProvince ?? '').trim();
  const nearbyHint: { text: string; warn: boolean } | null = !addressSaved
    ? null
    : profile?.addressPlace
      ? { text: `Shown in Nearby as ${profile.addressPlace}.`, warn: false }
      : profile?.addressPlace === null
        ? { text: "We couldn't place this city — check the spelling.", warn: true }
        : null;

  const savedStudio = profile?.studioName?.trim() || null;
  const saving = updateProfile.isPending;
  const coverUrl = profile?.coverUrl ?? null;
  // Emptied roles and a half-filled place would not save, so that is said
  // before the round trip rather than bounced back after it.
  const stillNeeds = rolesEmptied
    ? 'Choose a role to save.'
    : addressMissing.length > 0
      ? 'Add a city and province to save.'
      : avatar.busy
        ? 'Your photo is still uploading.'
        : undefined;

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <FormHeader title="Edit profile" />
      <KeyboardFrame>
        <KeyboardScroll
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerStyle={{ padding: PAGE_MARGIN, paddingBottom: 32, gap: SECTION_GAP }}
        >
          {/* Chosen and framed on the phone — the crop is baked in before
              upload, so what shows here is exactly what visitors get. */}
          <FormField label="Cover photo">
            <View
              className="rounded-[14px] overflow-hidden bg-primary/10"
              style={{ width: '100%', aspectRatio: COVER_ASPECT }}
            >
              {coverUrl ? (
                <RemoteImage
                  source={{ uri: coverUrl }}
                  style={{ width: '100%', height: '100%' }}
                  contentFit="cover"
                />
              ) : (
                <View className="flex-1 items-center justify-center px-6">
                  <Text className="text-muted-foreground text-meta text-center">
                    No cover yet. Your work shows here instead.
                  </Text>
                </View>
              )}
            </View>
            <View className="flex-row items-center gap-3">
              <Button
                tone="quiet"
                icon={CameraIcon}
                label={coverUrl ? 'Change cover' : 'Add cover'}
                busy={cover.busy && 'Uploading…'}
                onPress={() => void cover.choose()}
              />
              {coverUrl ? (
                <TextButton
                  tone="danger"
                  icon={null}
                  label="Remove"
                  accessibilityLabel="Remove cover"
                  disabled={cover.busy}
                  onPress={cover.confirmRemove}
                  className="px-2"
                />
              ) : null}
            </View>
          </FormField>

          <View className="items-center gap-2">
            <ProfileAvatar
              url={profile?.avatarUrl ?? null}
              name={profile?.displayName || user?.email || '?'}
              size={PHOTO}
              busy={avatar.busy}
              onEdit={() => {
                // The form and the photo both write the profile: one at a time.
                if (!saving) void avatar.choose();
              }}
            />
            <Text className="text-muted-foreground text-meta">
              {avatar.busy ? 'Uploading…' : 'Tap to change photo'}
            </Text>
          </View>

          <FormField label="Name">
            <FormInput value={name} onChangeText={setName} maxLength={120} autoCapitalize="words" />
          </FormField>

          <FormField label="Title">
            <FormInput
              value={title}
              // Typing takes ownership: it stops tracking the roles from here.
              onChangeText={(v) => {
                setTitleFollowsRoles(false);
                setOwnTitle(v);
              }}
              // One line of it: Android wraps a longer one, and cuts the
              // second line in half.
              placeholder={
                derivedTitle && derivedTitle.length <= TITLE_HINT_MAX ? derivedTitle : 'Wedding photographer'
              }
              maxLength={160}
              autoCapitalize="words"
            />
          </FormField>

          {/* Not typed here: the address somebody signs in with is changed on
              a page of its own, which asks for the password and sends a link
              to the new one. This opens it. It looked like a field that took
              no typing, and never said where the change is made. */}
          <FormField label="Email">
            <Pressable
              onPress={() => router.push('/settings/email')}
              accessibilityRole="button"
              accessibilityLabel={`Change your email, ${user?.email ?? ''}`}
              className="min-h-[52px] px-4 py-3 rounded-[14px] bg-muted flex-row items-center gap-3 active:opacity-60"
            >
              <Text className="flex-1 text-foreground text-control">{user?.email ?? ''}</Text>
              <Text className="text-primary text-meta font-semibold">Change</Text>
            </Pressable>
          </FormField>

          <FormField label="Phone">
            <FormInput
              value={phone}
              onChangeText={setPhone}
              keyboardType="phone-pad"
              // The phone pad has no return key on iOS.
              inputAccessoryViewButtonLabel={KEYBOARD_DONE}
              maxLength={40}
              autoCapitalize="words"
            />
          </FormField>

          <FormField label="Website">
            <FormInput
              value={website}
              onChangeText={setWebsite}
              keyboardType="url"
              maxLength={255}
              autoCapitalize="none"
            />
          </FormField>

          {/* Both collected at sign-up and both optional there, so they are
              optional here too — plenty of people freelance under the name on
              their passport. */}
          <FormField label="Studio name" hint="Private unless Show studio on profile is on.">
            <FormInput value={studioName} onChangeText={setStudioName} maxLength={120} autoCapitalize="words" />
          </FormField>

          <FormField label="Social">
            <FormInput value={socialHandle} onChangeText={setSocialHandle} maxLength={200} autoCapitalize="none" />
          </FormField>

          <FormField label="Bio">
            <FormInput
              value={bio}
              onChangeText={setBio}
              multiline
              maxLength={1000}
              placeholder="Tell us about yourself"
            />
          </FormField>

          <View className="gap-2.5">
            <SectionHeading note="Required. This is what people search for in Nearby. Somebody looking to hire a photographer finds you by this and nothing else, so an account with none is invisible to them.">
              What you do
            </SectionHeading>
            <RolePicker selected={roles} onChange={setRoles} />
            <View className="mt-2">
              <CustomRolesField
                value={customRoles}
                onChange={setCustomRoles}
                listed={roles}
                onListed={setRoles}
              />
            </View>
            {rolesEmptied ? (
              <FormHint wrong field="What you do">
                Choose at least one.
              </FormHint>
            ) : null}
          </View>

          {/* Each switch saves on its own the moment it moves, never with the
              form: an older API refuses a key it does not know with a 400,
              and inside Save that would lose every other field with it. */}
          <FormSection title="On your profile">
            <FormCard>
              <FormSwitchRow
                first
                label="Available for bookings"
                hint="Shows a badge on your profile. People can send enquiries either way."
                value={availableForBookings}
                onValueChange={(next) => saveFlag('availableForBookings', next)}
              />
              {/* Off can always be reached, even with the name cleared: a
                  switch stuck on would publish whatever name is typed next. */}
              <FormSwitchRow
                label="Show studio on profile"
                hint={
                  savedStudio
                    ? `Shows "${savedStudio}" on your public profile.`
                    : showStudio
                      ? 'Add a studio name above to show it.'
                      : 'Add a studio name above and save, then turn this on.'
                }
                value={showStudio}
                disabled={!savedStudio && !showStudio}
                onValueChange={(next) => saveFlag('showStudio', next)}
              />
            </FormCard>
          </FormSection>

          {/* The city and province show as the location on your profile and
              place you in Nearby. No street (board 313). */}
          <View className="gap-4">
            <SectionHeading note="Shown on your profile and used by Nearby to place you. You can hide from Nearby in Privacy.">
              Where you work
            </SectionHeading>

            {/* Suggestions so the city is spelt the way Nearby knows it, but
                still free text: a municipality the list lacks is placed by
                its province instead. */}
            <FormField label="City or municipality" hint={nearbyHint?.text} wrong={nearbyHint?.warn}>
              <View>
                <FormInput
                  value={city}
                  onChangeText={setCity}
                  maxLength={120}
                  autoCapitalize="words"
                  wrong={nearbyHint?.warn}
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

            <FormField label="Province">
              <FormInput value={province} onChangeText={setProvince} maxLength={120} autoCapitalize="words" />
            </FormField>

            {addressMissing.length > 0 ? (
              <FormHint wrong>{`Where you work still needs ${addressMissing.join(', ')}.`}</FormHint>
            ) : null}
          </View>
        </KeyboardScroll>

        <FormFooter
          label={saving ? 'Saving…' : 'Save changes'}
          onPress={handleSave}
          disabled={!!stillNeeds}
          busy={saving}
          note={stillNeeds}
          notice={saveError ? <FormSaveError error={saveError} title="Couldn’t save" /> : undefined}
        />
      </KeyboardFrame>
      {cover.dialog}
    </SafeAreaView>
  );
}
