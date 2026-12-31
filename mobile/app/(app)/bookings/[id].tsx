import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { CalendarXIcon } from 'lucide-react-native';
import {
  useBooking,
  useCancelBooking,
  useConfirmBooking,
  useUpdateBooking,
} from '@/src/hooks';
import { ApiError, rateLabel, type Booking } from '@/src/api';
import { bookingStanding } from '@/components/BookingsList';
import { Button, TextButton } from '@/components/Button';
import { ConfirmSheet } from '@/components/ConfirmSheet';
import { DateTimeField } from '@/components/DateTimeField';
import { DetailFallback } from '@/components/DetailFallback';
import { FormCard, FormField, FormFooter, FormInput, FormSaveError } from '@/components/Form';
import { FormHeader } from '@/components/FormHeader';
import { KeyboardFrame, KeyboardScroll } from '@/components/KeyboardForm';
import { BookingMoney } from '@/components/money/BookingMoney';
import { BookingPayCard } from '@/components/money/BookingPayCard';
import { ScreenHeader } from '@/components/ScreenHeader';
import { Pill } from '@/components/WorkspaceBits';
import { askDiscard } from '@/src/lib/ask-discard';
import { dateToKey, parseDateKey } from '@/src/lib/calendar';
import { shortDate } from '@/src/lib/dates';
import { MAX_ROLE_BUDGET_MINOR } from '@/src/lib/job-form';
import { KEYBOARD_DONE } from '@/src/lib/keyboard-done';
import { CARD_GAP, PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import { useStepBack } from '@/src/lib/step-back';
import { toast, toastError } from '@/src/lib/toast';

/**
 * One booking, and the two things you can do to it.
 *
 * The screen says plainly that this is a record rather than a contract —
 * somebody reading "Agreed" over a rate and a date could reasonably assume
 * more legal weight than there is, and the honest framing costs one line.
 */
export default function BookingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { booking, loadFailed, error, refetch } = useBooking(id);
  const [editing, setEditing] = useState(false);
  // Gone for good, as opposed to not reachable right now: said even over a
  // copy of it that is still on the phone.
  const missing = error instanceof ApiError && error.status === 404;

  if (!booking || missing) {
    return (
      <DetailFallback
        title="Booking"
        what="this booking"
        gone="It may have been removed along with its job post."
        error={error}
        failed={loadFailed}
        onRetry={() => void refetch()}
      />
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      {editing && booking.yourSide === 'poster' ? (
        /* `editing` is only ever set by a button the creative does not get,
           but the check is here too — a form that 403s on save is a worse
           way to learn this than not being offered it. */
        <EditForm booking={booking} onDone={() => setEditing(false)} />
      ) : (
        <>
          <ScreenHeader title="Booking" />
          <Details booking={booking} onEdit={() => setEditing(true)} />
        </>
      )}
    </SafeAreaView>
  );
}

/** What the label beside the title means. The label itself is bookingStanding, the list's own. */
function standingDetail(booking: Booking): string {
  if (booking.cancelledAt) return booking.cancelReason ?? 'This booking was cancelled.';
  if (booking.confirmed) {
    return booking.yourSide === 'poster'
      ? 'They confirmed these terms.'
      : 'You confirmed these terms.';
  }
  // Unconfirmed says different things to the two sides now: the poster is
  // waiting on somebody, the creative is the somebody.
  return booking.yourSide === 'poster'
    ? 'They have not confirmed these terms yet.'
    : 'They set these terms. Confirm them, or say so in the chat.';
}

function Details({ booking, onEdit }: { booking: Booking; onEdit: () => void }) {
  const standing = bookingStanding(booking);
  const confirm = useConfirmBooking(booking.id);
  const cancel = useCancelBooking(booking.id);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const pageBottom = usePageBottom();
  const rate = rateLabel(booking.rateMinor, booking.currency);
  const done = !!booking.cancelledAt;
  /*
   * Only the poster sets the terms.
   *
   * They are hiring and paying, so the booking is their offer; the creative's
   * answer is to confirm it or not. Negotiating by editing a form at each
   * other is a worse way to argue about a rate than the chat next to it.
   *
   * The server refuses either way — this only decides whether to offer a
   * button that would be rejected.
   */
  const canEdit = booking.yourSide === 'poster';

  // The terms this screen is showing, so ones changed since are refused
  // rather than agreed to unseen.
  const agree = () =>
    confirm.mutate(booking.updatedAt, {
      onError: (e) =>
        // Changed since: the new terms are on their way to this screen, and
        // trying again would only send the old ones.
        toastError('Couldn’t confirm', e, e instanceof ApiError && e.status === 409 ? undefined : agree),
    });

  return (
    <>
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: PAGE_MARGIN,
          paddingTop: CARD_GAP,
          paddingBottom: pageBottom,
          gap: SECTION_GAP,
        }}
      >
        <View>
          <View className="flex-row items-start gap-3">
            <Text accessibilityRole="header" className="flex-1 text-foreground text-title font-bold tracking-tight">
              {booking.postTitle}
            </Text>
            <View className="pt-1">
              <Pill tone={standing.tone}>{standing.label}</Pill>
            </View>
          </View>
          <Text className="text-muted-foreground mt-1 text-meta">
            With {booking.otherParty.displayName} ·{' '}
            {booking.yourSide === 'poster' ? 'you posted this' : 'you were hired'}
          </Text>
        </View>

        <View className="gap-3">
          <FormCard>
            <View className="p-4 gap-3">
              <Row label="Role" value={booking.role} />
              <Row label="Date" value={booking.eventDate ? shortDate(booking.eventDate) : null} />
              <Row label="Location" value={booking.location} />
              <Row label="Rate" value={rate} strong />
              <Row label="Notes" value={booking.notes} />

              {/* One line, not two. The poster wrote these terms, so there was
                  never anything to say about whether they agreed with them.
                  And none on a cancelled one nobody confirmed: "Not yet" read
                  as if an answer were still awaited. */}
              {booking.confirmedAt || !done ? (
                <View className="border-border/40 mt-1 border-t pt-3">
                  <Confirmed
                    who={booking.yourSide === 'creative' ? 'You' : booking.otherParty.displayName}
                    at={booking.confirmedAt}
                  />
                </View>
              ) : null}
            </View>
          </FormCard>

          {/*
            Two different sentences, because the two sides can do different things.
            Telling somebody who has no Edit button that changing things clears the
            confirmations describes a control they cannot see.
          */}
          <Text className="text-muted-foreground text-meta">
            {standingDetail(booking)}
            {!done &&
              (canEdit
                ? ' Changing anything here clears their confirmation, so you cannot alter agreed terms on your own.'
                : ` Only ${booking.otherParty.displayName} can change these terms — they posted the job. If something is not right, say so in the chat.`)}
          </Text>
        </View>

        {/* How to pay them: for the poster, once the creative has confirmed.
            The server sends it only then; this draws nothing otherwise. */}
        <BookingPayCard booking={booking} />

        {/* What it earned or cost, in Money. The "Got paid?" notification
            opens this screen, so this is where it is answered. */}
        <BookingMoney bookingId={booking.id} cancelled={done} />

        {!done && (
          <View className="gap-3">
            {/* Only the person hired. The poster wrote the offer; agreeing
                with your own offer is a step with no decision in it. */}
            {!canEdit && !booking.confirmed && (
              <Button
                size="lg"
                label="Confirm these terms"
                busy={confirm.isPending && 'Confirming…'}
                onPress={agree}
              />
            )}

            {canEdit && (
              <Button
                size="lg"
                tone="quiet"
                label={booking.confirmed ? 'Change the terms' : 'Edit terms'}
                onPress={onEdit}
              />
            )}

            {booking.conversationId && (
              <Button
                size="lg"
                tone="quiet"
                label="Open chat"
                onPress={() => router.push(`/chat/${booking.conversationId}`)}
              />
            )}

            {/* Asks why. The reason was always stored and shown on the
                cancelled booking, but nothing ever asked for one, so every
                cancellation read "This booking was cancelled." */}
            <TextButton
              tone="danger"
              icon={CalendarXIcon}
              label="Cancel booking"
              onPress={() => {
                setReason('');
                setCancelling(true);
              }}
            />
          </View>
        )}

        <Text className="text-muted-foreground text-meta">
          A record of what you agreed, not a legal contract. It is here so neither
          of you has to rely on memory or scroll back through a chat.
        </Text>
      </ScrollView>

      {/* Stays open until it has gone through, so a refusal is said here with
          the reason still typed. The reason is optional and goes to the other
          person with the cancellation. */}
      <ConfirmSheet
        visible={cancelling}
        title="Cancel this booking?"
        message={`${booking.otherParty.displayName} will be told, with your reason if you give one.${
          canEdit && booking.role ? ` ${booking.role} opens again on the post, so you can hire someone else.` : ''
        }`}
        cancelLabel="Keep it"
        // Not "Cancel booking": half a dialog on a narrow phone has no room for it.
        confirmLabel="Cancel it"
        busyLabel="Cancelling…"
        onCancel={() => setCancelling(false)}
        onConfirm={() => cancel.mutateAsync(reason.trim() || undefined)}
        onDone={() => setCancelling(false)}
      >
        <FormInput
          value={reason}
          onChangeText={setReason}
          autoFocus
          multiline
          minHeight={76}
          maxLength={500}
          editable={!cancel.isPending}
          placeholder="Why, in a line (optional)"
          accessibilityLabel="Reason for cancelling"
        />
      </ConfirmSheet>
    </>
  );
}

function Row({
  label,
  value,
  strong,
}: {
  label: string;
  value: string | null;
  strong?: boolean;
}) {
  return (
    <View className="flex-row items-baseline justify-between gap-4">
      <Text className="text-muted-foreground text-meta">{label}</Text>
      <Text
        className={
          value
            ? strong
              ? 'text-foreground flex-1 text-right text-meta font-bold'
              : 'text-foreground flex-1 text-right text-meta'
            : 'text-muted-foreground flex-1 text-right text-meta'
        }
      >
        {value || 'Not set'}
      </Text>
    </View>
  );
}

function Confirmed({ who, at }: { who: string; at: string | null }) {
  return (
    <View className="flex-row items-center justify-between gap-4">
      <Text className="text-muted-foreground text-meta">{who}</Text>
      {/* "Not yet" had no colour of its own and fell back to black — invisible
          on the dark card. */}
      <Text className={`text-meta font-semibold ${at ? 'text-success' : 'text-muted-foreground'}`}>
        {at ? `Confirmed ${shortDate(at)}` : 'Not yet'}
      </Text>
    </View>
  );
}

/** The form is a step of this screen, not a screen of its own: its X goes back to the booking. */
function EditForm({ booking, onDone }: { booking: Booking; onDone: () => void }) {
  const update = useUpdateBooking(booking.id);
  const [role, setRole] = useState(booking.role ?? '');
  const [eventDate, setEventDate] = useState(booking.eventDate ?? '');
  const [location, setLocation] = useState(booking.location ?? '');
  // Shown in pesos, stored in centavos.
  const [rate, setRate] = useState(
    booking.rateMinor == null ? '' : String(booking.rateMinor / 100),
  );
  const [notes, setNotes] = useState(booking.notes ?? '');

  const typedIn = JSON.stringify([role, eventDate, location, rate, notes]);
  const [asOpened] = useState(typedIn);
  const close = () => (typedIn === asOpened ? onDone() : askDiscard(onDone));
  useStepBack(true, close);

  // "15,000" and "₱15,000" are how people write a rate; Number() read both
  // as not a number and refused them.
  const typed = rate.replace(/[^\d.]/g, '');
  const parsed = typed === '' ? null : Math.round(Number(typed) * 100);
  const rateProblem =
    rate.trim() !== '' && (parsed == null || !Number.isFinite(parsed) || parsed < 0)
      ? 'Give a number, or leave it blank.'
      : parsed != null && parsed > MAX_ROLE_BUDGET_MINOR
        ? 'A rate can be up to ₱500,000.'
        : null;

  const save = () => {
    // Said under the field, and Save is off until it is right.
    if (rateProblem) return;
    // Only what changed. Saving the form as it stood still sent every field,
    // which cleared the creative's confirmation for terms that had not moved.
    const next = {
      role: role.trim() || null,
      eventDate: eventDate.trim() || null,
      location: location.trim() || null,
      rateMinor: parsed,
      notes: notes.trim() || null,
    };
    const was = {
      role: booking.role ?? null,
      eventDate: booking.eventDate ?? null,
      location: booking.location ?? null,
      rateMinor: booking.rateMinor ?? null,
      notes: booking.notes ?? null,
    };
    const changed = Object.fromEntries(
      (Object.keys(next) as (keyof typeof next)[])
        .filter((key) => next[key] !== was[key])
        .map((key) => [key, next[key]]),
    );
    if (Object.keys(changed).length === 0) {
      onDone();
      return;
    }
    update.mutate(changed, {
      onSuccess: () => {
        toast('Saved');
        onDone();
      },
    });
  };

  return (
    <>
      <FormHeader title="Edit terms" onClose={close} />
      <KeyboardFrame>
        <KeyboardScroll
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: PAGE_MARGIN, paddingBottom: 32, gap: SECTION_GAP }}
        >
          <Text className="text-muted-foreground text-meta">
            {booking.confirmed
              ? 'They have agreed to these. Changing anything asks them to agree again.'
              : 'Yours to set — they confirm it.'}
          </Text>

          <FormField label="Role">
            <FormInput value={role} onChangeText={setRole} />
          </FormField>
          {/* The picker, not typed text: "2026-02-30" used to reach the server
              as a 500, and a date already gone by was accepted. */}
          <DateTimeField
            label="Date"
            mode="date"
            value={eventDate ? parseDateKey(eventDate) : null}
            minimumDate={new Date()}
            emptyLabel="Pick a date (optional)"
            clearable
            onChange={(picked) => setEventDate(picked ? dateToKey(picked) : '')}
          />
          <FormField label="Location">
            <FormInput value={location} onChangeText={setLocation} />
          </FormField>
          {/* What is wrong with it is said as you type, rather than on Save. */}
          <FormField label={`Rate (${booking.currency})`} hint={rateProblem} wrong={!!rateProblem}>
            <FormInput
              value={rate}
              onChangeText={setRate}
              keyboardType="numeric"
              inputAccessoryViewButtonLabel={KEYBOARD_DONE}
              wrong={!!rateProblem}
            />
          </FormField>
          <FormField label="What is included">
            <FormInput value={notes} onChangeText={setNotes} multiline />
          </FormField>
        </KeyboardScroll>

        <FormFooter
          label={update.isPending ? 'Saving…' : 'Save terms'}
          onPress={save}
          disabled={!!rateProblem}
          busy={update.isPending}
          notice={
            update.error ? (
              <FormSaveError error={update.error} title="Couldn’t save the terms" thing="booking" />
            ) : undefined
          }
        />
      </KeyboardFrame>
    </>
  );
}
