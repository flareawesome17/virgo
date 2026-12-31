import {
  View,
  Text,
  Pressable,
  TextInput,
  Alert,
  useWindowDimensions,
} from 'react-native';
import { AppSwitch } from '@/components/AppSwitch';
import { KeyboardFrame, KeyboardScroll, useFooterInset } from '@/components/KeyboardForm';
import { KEYBOARD_DONE } from '@/src/lib/keyboard-done';
import { RemoteImage } from '@/components/RemoteImage';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useDiscardGuard } from '@/src/lib/discard-guard';
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth, useTheme, useUpdateProfileFlags } from '@/src/hooks';
import { COVER_ASPECT, queryKeys, titleFromRoles, type AuthUser } from '@/src/api';
import { RolePicker } from '@/components';
import { CustomRolesField } from '@/components/auth/CustomRolesField';
import { CitySuggestions } from '@/components/LocationField';
import { useAvatarEditor, useCoverEditor } from '@/components/ProfilePhotoEditors';
import { profileActionMessage } from '@/src/lib/profile-media';
import { CHART_COLORS, PALETTES, type Palette } from '@/theme';
import { usePlaceholderColor } from '@/components/Form';
import { ScreenHeader } from '@/components/ScreenHeader';
import {
  CameraIcon, UserIcon, MailIcon, BriefcaseIcon, PhoneIcon,
  GlobeIcon, MapPinIcon, ChevronRightIcon, CheckIcon,
  Building2Icon, AtSignIcon,
  type LucideIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';

cssInterop(CameraIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(UserIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(MailIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(BriefcaseIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(PhoneIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(GlobeIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(MapPinIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(ChevronRightIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(CheckIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(Building2Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(AtSignIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

export default function ProfileSettingsScreen() {
  const footerInset = useFooterInset();
  const { width } = useWindowDimensions();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const placeholderColor = usePlaceholderColor();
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

  const [saved, setSaved] = useState(false);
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

  const handleSave = () => {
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
          setSaved(true);
          setTimeout(() => setSaved(false), 2000);
        },
        onError: (err) => Alert.alert('Couldn’t save', profileActionMessage(err, 'setting')),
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
        Alert.alert("Couldn't save that setting", profileActionMessage(err, 'setting'));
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
  const busy = updateProfile.isPending || avatar.busy;
  const blocked = rolesEmptied || addressMissing.length > 0;
  const coverUrl = profile?.coverUrl ?? null;
  const coverWidth = width - 40;

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      {/* Lifts the form above the keyboard. Without this the fields nearest
          the bottom sat underneath it on iOS with no way to scroll to them. */}
      <KeyboardFrame>

      <KeyboardScroll keyboardDismissMode="on-drag"
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 24 }}
        keyboardShouldPersistTaps="handled"
      >
        {/* Header */}
        <ScreenHeader title="Edit profile" />

        {/* Cover. Chosen and framed on the phone — the crop is baked in
            before upload, so what shows here is exactly what visitors get. */}
        <View className="px-5 mt-4">
          <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-2 ml-1">
            Cover photo
          </Text>
          <View
            className="rounded-2xl overflow-hidden bg-primary/10"
            style={{ width: coverWidth, height: coverWidth / COVER_ASPECT }}
          >
            {coverUrl ? (
              <RemoteImage
                source={{ uri: coverUrl }}
                style={{ width: coverWidth, height: coverWidth / COVER_ASPECT }}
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
          <View className="flex-row items-center gap-4 mt-2.5">
            <Pressable
              onPress={() => void cover.choose()}
              disabled={cover.busy}
              accessibilityRole="button"
              accessibilityState={{ busy: cover.busy, disabled: cover.busy }}
              className="bg-muted rounded-xl px-4 py-2.5 flex-row items-center gap-2 active:opacity-60"
              style={{ opacity: cover.busy ? 0.6 : 1 }}
            >
              <CameraIcon size={14} className="text-foreground" />
              <Text className="text-foreground text-meta font-semibold">
                {cover.busy ? 'Uploading…' : coverUrl ? 'Change cover' : 'Add cover'}
              </Text>
            </Pressable>
            {coverUrl && (
              <Pressable className="active:opacity-60"
                onPress={cover.confirmRemove}
                disabled={cover.busy}
                accessibilityRole="button"
                accessibilityLabel="Remove cover"
                hitSlop={13}
                style={{ opacity: cover.busy ? 0.6 : 1 }}
              >
                <Text className="text-destructive text-meta font-semibold">Remove</Text>
              </Pressable>
            )}
          </View>
        </View>

        {/* Avatar */}
        <View className="items-center mt-6 mb-6">
          <View className="relative">
            {profile?.avatarUrl ? (
              <RemoteImage
                source={{ uri: profile.avatarUrl }}
                style={{ width: 88, height: 88, borderRadius: 44 }}
              />
            ) : (
              <View
                style={{ width: 88, height: 88, borderRadius: 44, backgroundColor: `${palette.primary}18`, alignItems: 'center', justifyContent: 'center' }}
              >
                <Text style={{ color: palette.primary, fontSize: 32, fontWeight: '700' }}>
                  {(profile?.displayName || user?.email || '?').charAt(0).toUpperCase()}
                </Text>
              </View>
            )}
            <Pressable hitSlop={8}
              onPress={() => void avatar.choose()}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="Change profile photo"
              className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full bg-action items-center justify-center active:scale-[0.97]"
              style={{ shadowColor: palette.primary, shadowOpacity: 0.3, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 4 }}
            >
              <CameraIcon size={14} className="text-action-foreground" />
            </Pressable>
          </View>
          <Text className="text-muted-foreground text-meta mt-3">
            {avatar.busy ? 'Uploading…' : 'Tap to change photo'}
          </Text>
        </View>

        {/* Form fields */}
        <View className="px-5 gap-4">
          <FieldRow icon={UserIcon} label="Name" value={name} onChange={setName} color={palette.primary} maxLength={120} />
          {/* Typing takes ownership: it stops tracking the roles from here. */}
          <FieldRow
            icon={BriefcaseIcon}
            label="Title"
            value={title}
            onChange={(v) => {
              setTitleFollowsRoles(false);
              setOwnTitle(v);
            }}
            placeholder={derivedTitle || 'Wedding photographer'}
            color={palette.accent}
            maxLength={160}
          />
          {/* Read-only: changing the login address needs a verification flow
              that does not exist yet, so editing it here would be a lie. */}
          <View>
            <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-2 ml-1">Email</Text>
            <View className="bg-card rounded-2xl px-4 py-3.5 flex-row items-center gap-3" style={{ shadowColor: '#000', shadowOpacity: 0.03, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}>
              <MailIcon size={15} color={palette.warning} />
              <Text className="text-muted-foreground text-control flex-1">{user?.email ?? ''}</Text>
            </View>
          </View>
          <FieldRow icon={PhoneIcon} label="Phone" value={phone} onChange={setPhone} color={palette.success} keyboardType="phone-pad" maxLength={40} />
          <FieldRow icon={GlobeIcon} label="Website" value={website} onChange={setWebsite} color={palette.info} maxLength={255} autoCapitalize="none" keyboardType="url" />
          {/* Both collected at sign-up and both optional there, so they are
              optional here too — plenty of people freelance under the name on
              their passport. */}
          <View>
            <FieldRow icon={Building2Icon} label="Studio name" value={studioName} onChange={setStudioName} color={CHART_COLORS.brown} maxLength={120} />
            <Text className="text-muted-foreground text-meta ml-1 mt-1.5">
              Private unless Show studio on profile is on.
            </Text>
          </View>
          <FieldRow icon={AtSignIcon} label="Social" value={socialHandle} onChange={setSocialHandle} color={palette.info} maxLength={200} autoCapitalize="none" />

          {/* Bio */}
          <View>
            <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-2 ml-1">Bio</Text>
            <TextInput
              value={bio}
              onChangeText={setBio}
              maxLength={1000}
              multiline
              numberOfLines={4}
              textAlignVertical="top"
              placeholder="Tell us about yourself..."
              placeholderTextColor={placeholderColor}
              className="bg-card rounded-2xl px-4 py-3.5 text-foreground text-body"
              style={{ shadowColor: '#000', shadowOpacity: 0.03, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2, minHeight: 100 }}
            />
          </View>

          {/* Roles */}
          <View>
            <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-1 ml-1">
              What you do{' '}
              <Text className="text-destructive">· required</Text>
            </Text>
            <Text className="text-muted-foreground text-meta mb-2.5 ml-1 leading-4">
              This is what people search for in Nearby. Somebody looking to hire
              a photographer finds you by this and nothing else, so an account
              with none is invisible to them.
            </Text>
            <RolePicker selected={roles} onChange={setRoles} />
            <View className="mt-4">
              <CustomRolesField
                value={customRoles}
                onChange={setCustomRoles}
                listed={roles}
                onListed={setRoles}
              />
            </View>
            {rolesEmptied && (
              <Text className="text-destructive text-meta font-semibold mt-2 ml-1">
                Choose at least one.
              </Text>
            )}
          </View>

          {/* Each switch saves on its own the moment it moves, never with the
              form: an older API refuses a key it does not know with a 400,
              and inside Save that would lose every other field with it. */}
          <View className="gap-2.5">
            <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] ml-1">
              On your profile
            </Text>
            <FlagCard
              title="Available for bookings"
              detail="Shows a badge on your profile. People can send enquiries either way."
              value={availableForBookings}
              onChange={(next) => saveFlag('availableForBookings', next)}
              palette={palette}
            />
            {/* Off can always be reached, even with the name cleared: a
                switch stuck on would publish whatever name is typed next. */}
            <FlagCard
              title="Show studio on profile"
              detail={
                savedStudio
                  ? `Shows "${savedStudio}" on your public profile.`
                  : showStudio
                    ? 'Add a studio name above to show it.'
                    : 'Add a studio name above and save, then turn this on.'
              }
              value={showStudio}
              disabled={!savedStudio && !showStudio}
              onChange={(next) => saveFlag('showStudio', next)}
              palette={palette}
            />
          </View>

          {/* Where you work: the city and province show as the location on
              your profile and place you in Nearby. No street (board 313). */}
          <View className="mt-2">
            <View className="h-px bg-border mb-4" />
            <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] ml-1">
              Where you work
            </Text>
            <Text className="text-muted-foreground text-meta mt-1.5 ml-1 leading-4">
              Shown on your profile and used by Nearby to place you. You can
              hide from Nearby in Privacy.
            </Text>
          </View>

          {/* Suggestions so the city is spelt the way Nearby knows it, but
              still free text: a municipality the list lacks is placed by
              its province instead. */}
          <View>
            <FieldRow
              icon={MapPinIcon}
              label="City or municipality"
              value={city}
              onChange={setCity}
              color={palette.accent}
              maxLength={120}
              onFocus={() => setCityFocused(true)}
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
            {nearbyHint && (
              <Text
                className="text-meta ml-1 mt-1.5 leading-4"
                style={{ color: nearbyHint.warn ? palette.destructive : palette.mutedForeground }}
              >
                {nearbyHint.text}
              </Text>
            )}
          </View>
          <FieldRow icon={MapPinIcon} label="Province" value={province} onChange={setProvince} color={palette.accent} maxLength={120} />

          {addressMissing.length > 0 && (
            <Text className="text-destructive text-meta ml-1 leading-4">
              Where you work still needs {addressMissing.join(', ')}.
            </Text>
          )}
        </View>
      </KeyboardScroll>

      {/* Save, under the form rather than over it, so the field being typed
          in scrolls clear of the button as well as the keyboard. */}
      <View className="px-5 pt-4 bg-background" style={{ paddingBottom: footerInset + 16 }}>
        <Pressable
          onPress={handleSave}
          // Emptied roles and a half-filled place would not save, so that is
          // said before the round trip rather than bounced back after it.
          disabled={busy || blocked}
          accessibilityRole="button"
          accessibilityState={{ disabled: busy || blocked }}
          className={`rounded-2xl py-3.5 items-center active:scale-[0.97] ${
            blocked ? 'bg-muted' : saved ? 'bg-success' : 'bg-action'
          }`}
        >
          <Text
            className={`text-control font-bold ${
              blocked ? 'text-muted-foreground' : saved ? 'text-background' : 'text-action-foreground'
            }`}
          >
            {rolesEmptied
              ? 'Choose a role to save'
              : addressMissing.length > 0
                ? 'Add a city and province to save'
                : saved
                  ? '✓  Saved'
                  : updateProfile.isPending
                    ? 'Saving…'
                    : 'Save changes'}
          </Text>
        </Pressable>
      </View>
          </KeyboardFrame>
      {cover.dialog}
    </SafeAreaView>
  );
}

/** One profile switch: what it is, what it does, and the switch. */
function FlagCard({
  title, detail, value, onChange, disabled = false, palette,
}: {
  title: string;
  detail: string;
  value: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  palette: Palette;
}) {
  return (
    <View
      className="bg-card rounded-2xl px-4 py-3.5 flex-row items-center gap-3"
      style={{ shadowColor: '#000', shadowOpacity: 0.03, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}
    >
      <View className="flex-1">
        <Text className="text-foreground text-body font-semibold">{title}</Text>
        <Text className="text-muted-foreground text-meta leading-4 mt-0.5">{detail}</Text>
      </View>
      <AppSwitch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        accessibilityLabel={title}
      />
    </View>
  );
}

function FieldRow({
  icon: IconComp, label, value, onChange, color, keyboardType, maxLength,
  placeholder,
  autoCapitalize = 'words',
  onFocus,
  onBlur,
}: {
  icon: LucideIcon; label: string; value: string;
  onChange: (v: string) => void; color: string; keyboardType?: string;
  maxLength?: number;
  /**
   * Words by default: every field here was "none", so a name, a city or a
   * studio came out lower case unless typed otherwise. Links and handles pass
   * "none"; the country code passes "characters".
   */
  autoCapitalize?: 'none' | 'words' | 'sentences' | 'characters';
  /** Shown when the field is empty. Used by Title to suggest the roles. */
  placeholder?: string;
  /** For a field with suggestions under it, which open while it has focus. */
  onFocus?: () => void;
  onBlur?: () => void;
}) {
  const placeholderColor = usePlaceholderColor();
  return (
    <View>
      <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-2 ml-1">
        {label}
      </Text>
      <View
        className="bg-card rounded-2xl px-4 py-3.5 flex-row items-center gap-3"
        style={{ shadowColor: '#000', shadowOpacity: 0.03, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}
      >
        <View style={{ width: 28, height: 28, borderRadius: 9, backgroundColor: `${color}18`, alignItems: 'center', justifyContent: 'center' }}>
          <IconComp size={13} color={color} />
        </View>
        <TextInput
          value={value}
          onChangeText={onChange}
          placeholder={placeholder}
          placeholderTextColor={placeholderColor}
          className="text-foreground text-body flex-1"
          keyboardType={keyboardType as any}
          // The phone and number pads have no return key on iOS.
          inputAccessoryViewButtonLabel={keyboardType === 'number-pad' || keyboardType === 'phone-pad' ? KEYBOARD_DONE : undefined}
          maxLength={maxLength}
          autoCapitalize={autoCapitalize}
          onFocus={onFocus}
          onBlur={onBlur}
        />
      </View>
    </View>
  );
}
