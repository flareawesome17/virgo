import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import { KeyboardFrame, KeyboardScroll } from '@/components/KeyboardForm';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import {
  useOpenTicket,
  useReplyToTicket,
  useSupportThread,
  useSupportTickets,
  useTheme,
} from '@/src/hooks';
import { ApiError } from '@/src/api';
import { usePlaceholderColor } from '@/components/Form';
import { ScreenHeader } from '@/components/ScreenHeader';
import { PALETTES } from '@/theme';
import { toast } from '@/src/lib/toast';
import { errorLine } from '@/src/lib/say-error';
import { useDiscardGuard } from '@/src/lib/discard-guard';
import { RateTicket } from '@/components/RateTicket';
import {
  AttachButton,
  AttachFiles,
  MessageFiles,
  PendingFiles,
  useSupportUploads,
} from '@/components/SupportFiles';

/**
 * What each status means to the person who raised the request.
 *
 * `pending` is what a support reply sets, so it is the customer's move, not
 * ours — it read "Waiting on us" while support was waiting on them.
 */
const STATUS_LABEL: Record<string, string> = {
  open: 'Open',
  pending: 'Waiting on you',
  resolved: 'Resolved',
  closed: 'Closed',
};

/**
 * Contact support, from the phone.
 *
 * The API existed before anything could reach it — tickets could be answered
 * from the console but never raised. Threaded rather than a one-way form: a
 * request people cannot see the state of gets sent three more times.
 *
 * One screen holding both the list and the open thread, rather than a second
 * route. Going back from a thread — the header's arrow or Android's back
 * button — returns to the list rather than leaving Support. A "support
 * replied" notification opens straight onto its thread (`?ticket=`).
 */
export default function SupportScreen() {
  const { ticket } = useLocalSearchParams<{ ticket?: string }>();
  const [openId, setOpenId] = useState<string | null>(ticket ?? null);

  useEffect(() => {
    if (!openId) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setOpenId(null);
      return true;
    });
    return () => sub.remove();
  }, [openId]);

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top', 'bottom']}>
      <ScreenHeader
        title={openId ? 'Request' : 'Support'}
        onBack={openId ? () => setOpenId(null) : undefined}
      />
      <KeyboardFrame>
        {openId ? (
          <Thread id={openId} />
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
  const [composing, setComposing] = useState(false);
  // Something written in the request below: Cancel threw it away without a
  // word (board 333).
  const [written, setWritten] = useState(false);
  const toggle = () => {
    if (!composing) return setComposing(true);
    if (!written) return setComposing(false);
    Alert.alert('Discard this request?', 'What you wrote will be lost.', [
      { text: 'Keep writing', style: 'cancel' },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: () => {
          setWritten(false);
          setComposing(false);
        },
      },
    ]);
  };

  return (
    <KeyboardScroll keyboardDismissMode="on-drag" contentContainerClassName="p-5 pb-16">
      <Pressable
        onPress={toggle}
        accessibilityRole="button"
        className="mb-4 min-h-11 items-center justify-center rounded-xl bg-action py-3 active:opacity-60"
      >
        <Text className="text-body font-bold text-action-foreground">
          {composing ? 'Cancel' : 'New request'}
        </Text>
      </Pressable>

      {composing && (
        <Compose
          onWritten={setWritten}
          onDone={() => {
            setWritten(false);
            setComposing(false);
            toast('Sent. Our reply will show here.');
          }}
        />
      )}

      {isLoading ? (
        <ActivityIndicator color={palette.primary} className="mt-10" />
      ) : loadFailed ? (
        <View className="mt-10 items-center">
          <Text className="text-body font-semibold text-foreground">
            Couldn’t load your requests
          </Text>
          <Text className="mt-1 text-center text-meta text-muted-foreground">
            This is a connection problem, not an empty list.
          </Text>
          <Pressable
            onPress={() => void refetch()}
            accessibilityRole="button"
            className="mt-1 min-h-11 justify-center px-3 active:opacity-60"
          >
            <Text className="text-meta font-semibold text-primary">
              Try again
            </Text>
          </Pressable>
        </View>
      ) : tickets.length === 0 ? (
        <View className="mt-10 items-center px-6">
          <Text className="text-body font-semibold text-foreground">
            No requests yet
          </Text>
          <Text className="mt-1 text-center text-meta leading-5 text-muted-foreground">
            If something is broken or confusing, tell us here. Every request
            is read, and you will hear back in this screen.
          </Text>
        </View>
      ) : (
        <View className="gap-2">
          {tickets.map((t) => (
            <Pressable
              key={t.id}
              onPress={() => onOpen(t.id)}
              accessibilityRole="button"
              className="flex-row items-center gap-3 rounded-xl border border-border p-4 active:opacity-60"
            >
              <View className="min-w-0 flex-1">
                <Text className="text-body font-semibold text-foreground" numberOfLines={1}>
                  {t.subject}
                </Text>
                <Text className="mt-0.5 text-meta text-muted-foreground">
                  {t.messages ?? 0} message{(t.messages ?? 0) === 1 ? '' : 's'}
                </Text>
              </View>
              {/* Semantic colours: the grey chip's text had none, so it drew
                  black on the dark theme's card and vanished. */}
              <View
                className={`rounded-full px-2 py-1 ${t.status === 'open' ? 'bg-action' : 'bg-muted'}`}
              >
                <Text
                  className={`text-eyebrow font-bold ${t.status === 'open' ? 'text-action-foreground' : 'text-muted-foreground'}`}
                >
                  {STATUS_LABEL[t.status] ?? t.status}
                </Text>
              </View>
            </Pressable>
          ))}
        </View>
      )}
    </KeyboardScroll>
  );
}

function Compose({ onDone, onWritten }: { onDone: () => void; onWritten: (written: boolean) => void }) {
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const open = useOpenTicket();
  const uploads = useSupportUploads();
  const placeholder = usePlaceholderColor();
  const tooShort = body.trim().length < 10 || subject.trim().length < 3;
  const blocked = open.isPending || tooShort || uploads.busy || uploads.failed;
  // Leaving the screen asks too, as Cancel does.
  const { dirty } = useDiscardGuard({ subject: subject.trim(), body: body.trim(), files: uploads.ids.length });
  useEffect(() => onWritten(dirty), [dirty, onWritten]);
  // What Send waits for, said above it: a greyed button gave no reason.
  const waitingFor = open.isPending || uploads.busy
    ? null
    : subject.trim().length < 3
      ? 'Say in a few words what this is about.'
      : body.trim().length < 10
        ? 'A few more words, so we can help: what you were doing and what happened.'
        : uploads.failed
          ? 'Take off the file that didn’t upload, or try it again.'
          : null;

  return (
    <View className="mb-5 gap-3 rounded-xl border border-border p-4">
      <View className="gap-1.5">
        <Text className="text-meta font-semibold text-muted-foreground">
          What is this about?
        </Text>
        <TextInput
          value={subject}
          onChangeText={setSubject}
          maxLength={200}
          placeholder="Uploads failing on my wedding album"
          placeholderTextColor={placeholder}
          className="rounded-lg border border-input px-3 py-2.5 text-body text-foreground"
        />
      </View>
      <View className="gap-1.5">
        <Text className="text-meta font-semibold text-muted-foreground">
          Tell us what happened
        </Text>
        <TextInput
          value={body}
          onChangeText={setBody}
          multiline
          numberOfLines={5}
          maxLength={5000}
          placeholder="What you were doing, what you expected, and what happened instead."
          placeholderTextColor={placeholder}
          className="min-h-24 rounded-lg border border-input px-3 py-2.5 text-body text-foreground"
          style={{ textAlignVertical: 'top' }}
        />
      </View>
      <AttachFiles uploads={uploads} disabled={open.isPending} />
      {open.isError ? (
        <Text className="text-meta text-destructive" accessibilityLiveRegion="polite">
          {`Couldn’t send. Your request is still here. ${errorLine(open.error)}`}
        </Text>
      ) : waitingFor ? (
        <Text className="text-meta text-muted-foreground">{waitingFor}</Text>
      ) : null}
      <Pressable
        disabled={blocked}
        accessibilityRole="button"
        accessibilityState={{ disabled: blocked, busy: open.isPending }}
        style={{ opacity: blocked ? 0.5 : 1 }}
        className="min-h-11 items-center justify-center rounded-xl bg-action py-3 active:opacity-60"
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
      >
        <Text className="text-body font-bold text-action-foreground">
          {open.isPending ? 'Sending…' : uploads.busy ? 'Uploading…' : 'Send request'}
        </Text>
      </Pressable>
    </View>
  );
}

function Thread({ id }: { id: string }) {
  const { ticket, messages, isLoading, loadFailed } = useSupportThread(id);
  const reply = useReplyToTicket(id);
  const [body, setBody] = useState('');
  const uploads = useSupportUploads();
  const placeholder = usePlaceholderColor();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const blocked = reply.isPending || !body.trim() || uploads.busy || uploads.failed;

  return (
    <View className="flex-1">
      <KeyboardScroll keyboardDismissMode="on-drag" contentContainerClassName="p-5 pb-4" keyboardShouldPersistTaps="handled">
        {isLoading ? (
          <ActivityIndicator color={palette.primary} className="mt-10" />
        ) : loadFailed ? (
          <Text className="mt-10 text-center text-meta text-muted-foreground">
            Couldn’t load this conversation.
          </Text>
        ) : (
          <>
            <Text className="mb-4 text-heading font-bold text-foreground">
              {ticket?.subject}
            </Text>
            <View className="gap-3">
              {messages.map((m) => (
                <View
                  key={m.id}
                  className="rounded-xl border p-4"
                  style={{
                    borderColor: m.author_type === 'admin' ? palette.primary + '55' : undefined,
                    backgroundColor:
                      m.author_type === 'admin' ? palette.primary + '0f' : undefined,
                  }}
                >
                  <Text className="mb-1 text-eyebrow font-bold text-foreground">
                    {m.author_type === 'admin' ? 'Virgo Support' : 'You'}
                  </Text>
                  <Text className="text-body leading-5 text-foreground">
                    {m.body}
                  </Text>
                  <MessageFiles files={m.attachments} />
                  <Text className="mt-1.5 text-eyebrow text-muted-foreground">
                    {new Date(m.created_at).toLocaleString()}
                  </Text>
                </View>
              ))}
            </View>
            {ticket && <RateTicket ticket={ticket} />}
          </>
        )}
      </KeyboardScroll>

      {!loadFailed && !isLoading && reply.isError && (
        // The text stays in the box, so trying again is one tap.
        <Text className="px-4 pt-2 text-meta text-destructive">
          {reply.error instanceof ApiError && reply.error.status === 400
            ? reply.error.message
            : 'That did not send. Check your connection and try again.'}
        </Text>
      )}
      {!loadFailed && !isLoading && (uploads.files.length > 0 || uploads.note) && (
        <View className="border-t border-border px-3 pt-3">
          <PendingFiles uploads={uploads} />
        </View>
      )}
      {!loadFailed && !isLoading && (
        <View
          className={`flex-row items-end gap-2 p-3 ${uploads.files.length > 0 || uploads.note ? '' : 'border-t border-border'}`}
        >
          <AttachButton uploads={uploads} disabled={reply.isPending} />
          <TextInput
            value={body}
            onChangeText={setBody}
            multiline
            maxLength={5000}
            placeholder="Add to this request…"
            placeholderTextColor={placeholder}
            className="max-h-28 flex-1 rounded-xl border border-input px-3 py-2.5 text-body text-foreground"
            style={{ textAlignVertical: 'top' }}
          />
          <Pressable
            disabled={blocked}
            accessibilityRole="button"
            accessibilityState={{ disabled: blocked, busy: reply.isPending }}
            style={{ opacity: blocked ? 0.5 : 1 }}
            className="min-h-11 justify-center rounded-xl bg-action px-4 py-3 active:opacity-60"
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
          >
            <Text className="text-meta font-bold text-action-foreground">Send</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}
