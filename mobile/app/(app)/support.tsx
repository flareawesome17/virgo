import { useEffect, useState } from 'react';
import { RefreshControl, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { ChevronRightIcon, LifeBuoyIcon } from 'lucide-react-native';
import {
  useOpenTicket,
  useReplyToTicket,
  useSupportThread,
  useSupportTickets,
  useTheme,
} from '@/src/hooks';
import type { SupportMessage, TicketStatus } from '@/src/api';
import { Button } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { EmptyState } from '@/components/EmptyState';
import { FormCard, FormField, FormHint, FormInput, FormSaveError } from '@/components/Form';
import { KeyboardFrame, KeyboardScroll, useFooterInset } from '@/components/KeyboardForm';
import { ListRow } from '@/components/ListRow';
import { LoadFailed } from '@/components/LoadFailed';
import { RateTicket } from '@/components/RateTicket';
import { ScreenHeader } from '@/components/ScreenHeader';
import { SectionHeading } from '@/components/SectionHeading';
import { CardListSkeleton, Skeleton } from '@/components/Skeleton';
import {
  AttachButton,
  AttachFiles,
  MessageFiles,
  PendingFiles,
  useSupportUploads,
} from '@/components/SupportFiles';
import { Pill } from '@/components/WorkspaceBits';
import { askDiscard } from '@/src/lib/ask-discard';
import { dateAndTime } from '@/src/lib/dates';
import { useDiscardGuard } from '@/src/lib/discard-guard';
import { CARD_GAP, PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import { sayErrorLine } from '@/src/lib/say-error';
import { useStepBack } from '@/src/lib/step-back';
import { toast } from '@/src/lib/toast';
import { PALETTES } from '@/theme';

/**
 * What each status means to the person who raised the request.
 *
 * `pending` is what a support reply sets, so it is the customer's move, not
 * ours — it read "Waiting on us" while support was waiting on them. It is the
 * one that asks for something, so it is the one in the waiting colour.
 */
const STATUS: Record<TicketStatus, { label: string; tone: 'info' | 'warning' | 'success' | 'muted' }> = {
  open: { label: 'Open', tone: 'info' },
  pending: { label: 'Waiting on you', tone: 'warning' },
  resolved: { label: 'Resolved', tone: 'success' },
  closed: { label: 'Closed', tone: 'muted' },
};

/**
 * Contact support, from the phone.
 *
 * The API existed before anything could reach it — tickets could be answered
 * from the console but never raised. Threaded rather than a one-way form: a
 * request people cannot see the state of gets sent three more times.
 *
 * One screen holding both the list and the open thread, rather than a second
 * route. Going back from a thread — the header's arrow, Android's back button
 * or the iOS swipe — returns to the list rather than leaving Support, and
 * asks first when a reply is typed and not sent. A "support
 * replied" notification opens straight onto its thread (`?ticket=`).
 */
export default function SupportScreen() {
  const { ticket } = useLocalSearchParams<{ ticket?: string }>();
  const [openId, setOpenId] = useState<string | null>(ticket ?? null);

  // A reply typed in the open thread and not sent.
  const [written, setWritten] = useState(false);

  const closeThread = () => {
    const leave = () => {
      setWritten(false);
      setOpenId(null);
    };
    if (written) askDiscard(leave, 'Discard this reply?');
    else leave();
  };
  useStepBack(openId !== null, closeThread);

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      <ScreenHeader
        title={openId ? 'Request' : 'Support'}
        onBack={openId ? closeThread : undefined}
      />
      <KeyboardFrame>
        {openId ? (
          <Thread id={openId} onWritten={setWritten} />
        ) : (
          <TicketList onOpen={setOpenId} />
        )}
      </KeyboardFrame>
    </SafeAreaView>
  );
}

function TicketList({ onOpen }: { onOpen: (id: string) => void }) {
  const { tickets, isLoading, loadFailed, refetch } = useSupportTickets();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const pageBottom = usePageBottom();
  const confirm = useConfirm();
  const [refreshing, setRefreshing] = useState(false);
  const [composing, setComposing] = useState(false);
  // Something written in the request below: Cancel threw it away without a
  // word (board 333).
  const [written, setWritten] = useState(false);

  // Before `go`, when it would take what is written with it: Cancel, and a
  // request opened from the list below.
  const leaveDraft = (go: () => void) => {
    if (!composing || !written) return go();
    confirm.ask({
      title: 'Discard this request?',
      message: 'What you wrote will be lost.',
      confirmLabel: 'Discard',
      busyLabel: 'Discarding…',
      cancelLabel: 'Keep writing',
      onConfirm: () => {},
      onDone: go,
    });
  };
  const cancel = () =>
    leaveDraft(() => {
      setWritten(false);
      setComposing(false);
    });

  const onRefresh = async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  };

  return (
    <>
      <KeyboardScroll
        keyboardDismissMode="on-drag"
        contentContainerStyle={{
          paddingHorizontal: PAGE_MARGIN,
          paddingTop: CARD_GAP,
          paddingBottom: pageBottom,
          gap: CARD_GAP,
        }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.primary} />
        }
      >
        {composing ? (
          <>
            {/* Quiet: the filled button here is the one that sends, at the
                foot of the form. */}
            <Button tone="quiet" label="Cancel" accessibilityLabel="Cancel this request" onPress={cancel} />
            <Compose
              onWritten={setWritten}
              onDone={() => {
                setWritten(false);
                setComposing(false);
                toast('Sent. Our reply will show here.');
              }}
            />
          </>
        ) : (
          <Button label="New request" onPress={() => setComposing(true)} />
        )}

        {isLoading ? (
          // The skeleton brings its own margin.
          <View className="-mx-5 -mt-3">
            <CardListSkeleton count={3} />
          </View>
        ) : loadFailed && tickets.length === 0 ? (
          <FormCard>
            <LoadFailed compact what="your requests" onRetry={() => void refetch()} />
          </FormCard>
        ) : tickets.length === 0 ? (
          <FormCard>
            <EmptyState
              compact
              icon={LifeBuoyIcon}
              title="No requests yet"
              body="If something is broken or confusing, tell us here. Every request is read, and you will hear back in this screen."
            />
          </FormCard>
        ) : (
          <FormCard>
            {tickets.map((t, i) => {
              const status = STATUS[t.status] ?? { label: t.status, tone: 'muted' };
              const count = t.messages ?? 0;
              const note = `${count} message${count === 1 ? '' : 's'}`;
              return (
                <ListRow
                  key={t.id}
                  first={i === 0}
                  title={t.subject}
                  note={note}
                  trailing={
                    <View className="flex-row items-center gap-2">
                      <Pill tone={status.tone}>{status.label}</Pill>
                      <ChevronRightIcon size={16} color={palette.mutedForeground} />
                    </View>
                  }
                  onPress={() => leaveDraft(() => onOpen(t.id))}
                  accessibilityLabel={`${t.subject}, ${status.label}, ${note}`}
                />
              );
            })}
          </FormCard>
        )}
      </KeyboardScroll>
      {confirm.element}
    </>
  );
}

function Compose({ onDone, onWritten }: { onDone: () => void; onWritten: (written: boolean) => void }) {
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const open = useOpenTicket();
  const uploads = useSupportUploads();
  const tooShort = body.trim().length < 10 || subject.trim().length < 3;
  const blocked = open.isPending || tooShort || uploads.busy || uploads.failed;
  // Leaving the screen asks too, as Cancel does.
  const { dirty } = useDiscardGuard({ subject: subject.trim(), body: body.trim(), files: uploads.ids.length });
  useEffect(() => onWritten(dirty), [dirty, onWritten]);
  // What Send waits for, said above it: a greyed button gave no reason.
  const waitingFor = open.isPending
    ? null
    : subject.trim().length < 3
      ? 'Say in a few words what this is about.'
      : body.trim().length < 10
        ? 'A few more words, so we can help: what you were doing and what happened.'
        : uploads.failed
          ? 'Take off the file that didn’t upload, or try it again.'
          : null;

  return (
    <FormCard>
      <View className="p-4 gap-5">
        <FormField label="What is this about?">
          <FormInput
            value={subject}
            onChangeText={setSubject}
            maxLength={200}
            placeholder="Uploads failing on my wedding album"
          />
        </FormField>
        <FormField label="Tell us what happened">
          <FormInput
            value={body}
            onChangeText={setBody}
            multiline
            minHeight={120}
            maxLength={5000}
            placeholder="What you were doing, what you expected, and what happened instead."
          />
        </FormField>
        <AttachFiles uploads={uploads} disabled={open.isPending} />
        {open.isError ? <FormSaveError error={open.error} title="Couldn’t send" /> : null}
        <View className="gap-2">
          {waitingFor ? (
            <Text className="text-muted-foreground text-meta text-center">{waitingFor}</Text>
          ) : null}
          <Button
            size="lg"
            label="Send request"
            busy={open.isPending ? 'Sending…' : uploads.busy && !waitingFor && 'Uploading…'}
            disabled={blocked}
            accessibilityHint={waitingFor ?? undefined}
            onPress={() =>
              open.mutate(
                { subject, body, attachments: uploads.ids },
                {
                  onSuccess: () => {
                    uploads.clear();
                    onDone();
                  },
                },
              )
            }
          />
        </View>
      </View>
    </FormCard>
  );
}

function Thread({ id, onWritten }: { id: string; onWritten: (written: boolean) => void }) {
  const { ticket, messages, isLoading, loadFailed, refetch } = useSupportThread(id);
  const reply = useReplyToTicket(id);
  const [body, setBody] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const uploads = useSupportUploads();
  const footerInset = useFooterInset();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const blocked = reply.isPending || !body.trim() || uploads.busy || uploads.failed;
  const written = body.trim() !== '' || uploads.ids.length > 0 || uploads.busy;
  useEffect(() => onWritten(written), [written, onWritten]);

  const onRefresh = async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  };

  if (isLoading) return <ThreadLoading />;
  // Not while the conversation is on screen: a refresh that failed took it away.
  if (loadFailed && !ticket) {
    return <LoadFailed what="this conversation" onRetry={() => void refetch()} />;
  }

  return (
    <View className="flex-1">
      <KeyboardScroll
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: PAGE_MARGIN,
          paddingTop: CARD_GAP,
          paddingBottom: SECTION_GAP,
        }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.primary} />
        }
      >
        {ticket ? <SectionHeading className="mb-4">{ticket.subject}</SectionHeading> : null}
        <View className="gap-3">
          {messages.map((m) => (
            <Message key={m.id} message={m} />
          ))}
        </View>
        {ticket && <RateTicket ticket={ticket} />}
      </KeyboardScroll>

      <View
        className="border-t border-border/40 bg-background px-5 pt-2 gap-2"
        style={{ paddingBottom: footerInset + 8 }}
      >
        {/* The text stays in the box, so trying again is one tap. */}
        {reply.isError ? <FormHint wrong>{sayErrorLine(reply.error, 'Couldn’t send')}</FormHint> : null}
        <PendingFiles uploads={uploads} />
        <View className="flex-row items-end gap-2">
          <AttachButton uploads={uploads} disabled={reply.isPending} />
          <View className="flex-1">
            <FormInput
              value={body}
              onChangeText={setBody}
              multiline
              // As tall as the buttons beside it, and growing to about five lines.
              minHeight={44}
              style={{ paddingVertical: 10, maxHeight: 120 }}
              maxLength={5000}
              placeholder="Add to this request…"
              accessibilityLabel="Add to this request"
            />
          </View>
          <Button
            label="Send"
            busy={reply.isPending && 'Sending…'}
            disabled={blocked}
            onPress={() =>
              reply.mutate(
                { body, attachments: uploads.ids },
                {
                  onSuccess: () => {
                    setBody('');
                    uploads.clear();
                  },
                },
              )
            }
          />
        </View>
      </View>
    </View>
  );
}

/** One message, drawn as Messages draws them: yours in terracotta on the right, ours on a card on the left. */
function Message({ message }: { message: SupportMessage }) {
  const mine = message.author_type !== 'admin';
  return (
    <View className={mine ? 'items-end' : 'items-start'}>
      {mine ? null : <Text className="mb-0.5 ml-1 text-muted-foreground text-meta">Virgo Support</Text>}
      <View
        className={`rounded-[20px] px-3.5 py-2.5 ${mine ? 'bg-action' : 'bg-card border border-border/40'}`}
        style={{ maxWidth: '84%' }}
      >
        <Text
          className={`text-body ${mine ? 'text-action-foreground' : 'text-foreground'}`}
          // The side it is on says whose it is, to whoever can see it.
          accessibilityLabel={mine ? `You: ${message.body}` : undefined}
        >
          {message.body}
        </Text>
        <MessageFiles files={message.attachments} />
        <Text className={`mt-1 text-meta ${mine ? 'text-action-foreground' : 'text-muted-foreground'}`}>
          {dateAndTime(message.created_at)}
        </Text>
      </View>
    </View>
  );
}

/** A conversation in outline: its subject and three messages. */
function ThreadLoading() {
  return (
    <View
      className="px-5 pt-4 gap-3"
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Loading this conversation"
    >
      <Skeleton style={{ width: '60%', height: 18 }} />
      <Skeleton className="rounded-[20px]" style={{ width: '72%', height: 84, alignSelf: 'flex-end' }} />
      <Skeleton className="rounded-[20px]" style={{ width: '78%', height: 104 }} />
      <Skeleton className="rounded-[20px]" style={{ width: '54%', height: 64, alignSelf: 'flex-end' }} />
    </View>
  );
}
