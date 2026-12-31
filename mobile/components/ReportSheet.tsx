import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { AppSwitch } from '@/components/AppSwitch';
import { BottomSheet } from '@/components/BottomSheet';
import { Button } from '@/components/Button';
import { FormInput } from '@/components/Form';
import { PickMark } from '@/components/PickMark';
import { SheetHeader } from '@/components/SheetHeader';

const NOTE_LIMIT = 500;

/**
 * A reason, an optional note, and Send.
 *
 * A sheet rather than an Alert because Android shows at most three buttons: the
 * job report used to be an Alert of Cancel and four reasons, and on Android
 * only Cancel, Spam and Scam ever appeared. A report about a person has six.
 *
 * It never raises an Alert itself. What follows a report — thanks, an offer to
 * block — belongs to the caller, which passes it to `onClosed`: iOS will not
 * present an alert over a modal that is still sliding away, and one raised in
 * that window is simply never shown. A failure stays in the sheet as `error`,
 * with the reason and the note still filled in, so sending again is one tap.
 *
 * `include` offers to send something along with the report — a chat's latest
 * messages — on by default, and the choice comes back as onSubmit's third
 * argument.
 */
export function ReportSheet<T extends string>({
  visible,
  title,
  hint,
  reasons,
  pending = false,
  error,
  onSubmit,
  onClose,
  onClosed,
  include,
}: {
  visible: boolean;
  title: string;
  hint?: string;
  reasons: { value: T; label: string }[];
  pending?: boolean;
  /** Shown under the note. Already worded for people, never a raw message. */
  error?: string | null;
  onSubmit: (reason: T, note: string, included: boolean) => void;
  onClose: () => void;
  /** Once the sheet has fully gone, which is when an Alert can follow it. */
  onClosed?: () => void;
  /** Something to send along, which the person can switch off. */
  include?: { label: string; detail: string } | null;
}) {

  const [reason, setReason] = useState<T | null>(null);
  const [note, setNote] = useState('');
  const [included, setIncluded] = useState(true);

  // Cleared as it opens rather than as it closes, so the sheet does not
  // visibly empty itself on its way down. State set during render rather than
  // in an effect, so the first frame of a fresh sheet is already clear.
  const [shown, setShown] = useState(visible);
  if (visible !== shown) {
    setShown(visible);
    if (visible) {
      setReason(null);
      setNote('');
      setIncluded(true);
    }
  }

  // A failure is said out loud as well as shown. Focus is still on Send, which
  // only goes from "Sending…" back to "Send report", so a VoiceOver user
  // otherwise hears nothing to say the report did not go. Android is told by
  // the live region round the message instead; announcing there as well would
  // read it twice.
  useEffect(() => {
    if (error && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(error);
  }, [error]);

  // Nothing closes it while a report is on its way: the result is what decides
  // what comes next, and a sheet already gone has nowhere to say it failed.
  const close = () => {
    if (!pending) onClose();
  };

  return (
    <BottomSheet visible={visible} onClose={close} onClosed={onClosed} dismissible={!pending}>
      {/* Scrollable: six reasons, a note and the keyboard do not fit on a small
          phone at once. */}
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 12 }}>
        <SheetHeader title={title} note={hint} />
        <View className="px-5">
        {/* The reasons, in one card. The chosen one is dark, not terracotta:
            terracotta is Send's, and a terracotta tick put a second "do this"
            above the real one. */}
        <View
          className="rounded-[20px] border border-border/40 bg-card overflow-hidden"
          accessibilityRole="radiogroup"
        >
          {reasons.map((option, index) => {
            const on = option.value === reason;
            return (
              <Pressable
                key={option.value}
                accessibilityRole="radio"
                accessibilityState={{ checked: on, disabled: pending }}
                disabled={pending}
                onPress={() => setReason(option.value)}
                className={`min-h-[52px] px-4 py-2 flex-row items-center gap-3 active:opacity-60 ${
                  index > 0 ? 'border-t border-border/40' : ''
                }`}
              >
                <Text
                  className={`flex-1 text-foreground text-body ${on ? 'font-semibold' : ''}`}
                >
                  {option.label}
                </Text>
                <PickMark on={on} />
              </Pressable>
            );
          })}
        </View>

        <View className="mt-3.5">
          <FormInput
            value={note}
            onChangeText={setNote}
            placeholder="Add details (optional)"
            accessibilityLabel="Details, optional"
            maxLength={NOTE_LIMIT}
            multiline
            minHeight={76}
            editable={!pending}
            style={{ maxHeight: 160 }}
          />
        </View>
        <Text className="text-muted-foreground text-meta text-right mt-1.5">
          {`${note.length} of ${NOTE_LIMIT}`}
        </Text>

        {include ? (
          <View className="mt-2 flex-row items-center gap-3 rounded-[20px] border border-border/40 bg-card px-4 py-3">
            <View className="flex-1">
              <Text className="text-foreground text-body font-semibold">
                {include.label}
              </Text>
              <Text className="text-muted-foreground text-meta mt-0.5">
                {include.detail}
              </Text>
            </View>
            <AppSwitch
              value={included}
              onValueChange={setIncluded}
              disabled={pending}
              accessibilityLabel={include.label}
            />
          </View>
        ) : null}

        {/* The live region is the wrapper, which is always there, rather
            than the message, which comes and goes: TalkBack reads a live
            region when what is inside it changes, and one that has only
            just appeared has nothing earlier to have changed from. */}
        <View accessibilityLiveRegion="polite">
          {error ? (
            <Text className="text-destructive text-meta mt-1">{error}</Text>
          ) : null}
        </View>

        <Button
          size="lg"
          label="Send report"
          busy={pending && 'Sending…'}
          disabled={reason === null}
          onPress={() => {
            if (reason !== null) onSubmit(reason, note, !!include && included);
          }}
          className="mt-2.5"
        />
        <Button size="lg" tone="quiet" label="Cancel" disabled={pending} onPress={close} className="mt-2" />
        </View>
      </ScrollView>
    </BottomSheet>
  );
}
