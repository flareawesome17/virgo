import { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { CheckIcon, CopyIcon, LinkIcon, MessageCircleIcon, PackageIcon, ShareIcon } from 'lucide-react-native';
import { formatMoney, payMethodName, type MoneyPackage, type MoneyPayMethod } from '@/src/api';
import { useMoneyPackages } from '@/src/hooks';
import { useConversations } from '@/src/hooks/useChat';
import { useSendPayCard } from '@/src/hooks/usePayCards';
import { BottomSheet } from '@/components/BottomSheet';
import { ChatAvatar } from '@/components/chat/ChatAvatar';
import { EmptyState } from '@/components/EmptyState';
import { FormCard } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { LoadFailed } from '@/components/LoadFailed';
import { PayQr } from '@/components/money/PayQr';
import { SearchField } from '@/components/SearchField';
import { SectionHeading } from '@/components/SectionHeading';
import { SheetHeader } from '@/components/SheetHeader';
import { RowsSkeleton } from '@/components/Skeleton';
import { copyPayDetails, payDetailsLine, sendPayMethod } from '@/src/lib/pay-method-actions';
import { useShareStatement } from '@/src/lib/share-statement';
import { toastError } from '@/src/lib/toast';

/**
 * Send how to pay: what the client gets, then where it goes — the phone's
 * share sheet (Messenger, Viber, a text), a Virgo chat as a pay card, a
 * package's statement, or copied to paste anywhere.
 *
 * A Virgo chat and a package's statement are a second step in the same sheet
 * (board 383): every chat, with a search, one tap to send the card, and the
 * chat opens with it; or your packages, one tap to share that one's link. The
 * statement used to leave you on the Money screen to find the package
 * yourself, and the chats stopped at thirty. Leaving the sheet before the
 * share sheet or another screen opens is done once it has fully closed,
 * since iOS will not present one over a sheet still on its way down.
 */
export function PaySendSheet({
  visible,
  method,
  packageId,
  onClose,
}: {
  visible: boolean;
  method: MoneyPayMethod | null;
  /** From a package's Show QR: the card says what is left on it. */
  packageId?: string;
  onClose: () => void;
}) {
  const [step, setStep] = useState<'how' | 'chat' | 'package'>('how');
  const [copied, setCopied] = useState(false);
  const after = useRef<(() => void) | null>(null);
  const sendCard = useSendPayCard();
  const statement = useShareStatement();

  const leave = (then: () => void) => {
    after.current = then;
    onClose();
  };

  const sendTo = (conversationId: string) => {
    if (!method || sendCard.isPending) return;
    sendCard.mutate(
      { conversationId, payMethodId: method.id, packageId },
      {
        onSuccess: () => leave(() => router.push(`/chat/${conversationId}`)),
        onError: (err) => toastError('Couldn’t send it', err, () => sendTo(conversationId)),
      },
    );
  };

  return (
    <BottomSheet
      visible={visible && !!method}
      onClose={onClose}
      onClosed={() => {
        setStep('how');
        setCopied(false);
        const next = after.current;
        after.current = null;
        next?.();
      }}
    >
      {method && step === 'how' ? (
        <View>
          <SheetHeader title="Send how to pay" />
          <View className="px-5 gap-4">
            <View className="gap-2">
              <SectionHeading quiet>What they get</SectionHeading>
              <FormCard>
                <View className="p-4 flex-row items-center gap-3">
                  <PayQr method={method} size={84} />
                  <View className="flex-1 min-w-0">
                    <Text className="text-foreground text-body font-semibold" numberOfLines={2}>
                      {[payMethodName(method), method.accountName].filter(Boolean).join(' · ')}
                    </Text>
                    {method.accountNumber ? (
                      <Text
                        className="text-foreground text-body font-semibold"
                        style={{ fontVariant: ['tabular-nums'] }}
                      >
                        {method.accountNumber}
                      </Text>
                    ) : null}
                    <Text className="text-muted-foreground text-meta mt-0.5">
                      {method.qr ? 'Scan this, or save it and upload it in your app to pay.' : 'Send to this number.'}
                    </Text>
                  </View>
                </View>
              </FormCard>
            </View>

            <FormCard>
              <ListRow
                first
                icon={ShareIcon}
                title="Messenger, Viber, a text…"
                note={method.qr ? 'The QR picture and the details' : 'The details'}
                arrow={false}
                onPress={() => leave(() => void sendPayMethod(method))}
              />
              <ListRow
                icon={MessageCircleIcon}
                title="A Virgo chat"
                note="As a pay card they can open full size"
                onPress={() => setStep('chat')}
              />
              <ListRow
                icon={LinkIcon}
                title="A package statement"
                note="A link with what's paid and what's left"
                onPress={() => setStep('package')}
              />
              <ListRow
                icon={copied ? CheckIcon : CopyIcon}
                title={copied ? 'Copied' : 'Copy the details'}
                note={payDetailsLine(method)}
                arrow={false}
                onPress={async () => {
                  await copyPayDetails(method);
                  setCopied(true);
                }}
              />
            </FormCard>
          </View>
        </View>
      ) : method && step === 'chat' ? (
        <View style={{ flexShrink: 1 }}>
          <SheetHeader
            title="Send to a chat"
            note={`${payMethodName(method)} goes as a card. Tap a chat to send it.`}
            onBack={() => setStep('how')}
          />
          <ChatList
            sendingTo={sendCard.isPending ? sendCard.variables?.conversationId : undefined}
            onPick={sendTo}
          />
        </View>
      ) : method ? (
        <View style={{ flexShrink: 1 }}>
          <SheetHeader
            title="Which package?"
            note="Your client gets a link with what’s paid, what’s left, and how to pay."
            onBack={() => setStep('how')}
          />
          <PackageList
            only={packageId}
            making={statement.sharing}
            onPick={(pkg) => void statement.share(pkg, leave)}
            onAdd={() => leave(() => router.push('/money/packages/new'))}
          />
        </View>
      ) : null}
    </BottomSheet>
  );
}

/**
 * Every chat, by name: the rest of the list comes as it is scrolled, and the
 * search asks the server, so one far down is found without scrolling to it.
 * Mounted with its step, so a sheet nobody sends from asks for nothing.
 */
function ChatList({ sendingTo, onPick }: { sendingTo: string | undefined; onPick: (conversationId: string) => void }) {
  const [search, setSearch] = useState('');
  const [asked, setAsked] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setAsked(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const all = useConversations();
  const found = useConversations(asked);
  const term = search.trim().toLowerCase();
  const chats = useMemo(() => {
    if (!term) return all.conversations;
    // By name only: the server also finds a chat by what was said in it, and
    // this is to somebody, not to something somebody said.
    const seen = new Set<string>();
    return [...all.conversations, ...found.conversations].filter((c) => {
      if (seen.has(c.id) || !c.title.toLowerCase().includes(term)) return false;
      seen.add(c.id);
      return true;
    });
  }, [term, all.conversations, found.conversations]);
  const looking = term !== '' && (term !== asked.toLowerCase() || found.isFetching);

  if (all.loadingFirst) return <RowsSkeleton count={4} label="Loading your chats" />;
  if (all.loadFailed && all.conversations.length === 0) {
    return <LoadFailed what="your chats" onRetry={() => void all.refetch()} compact />;
  }
  if (all.conversations.length === 0) {
    return (
      <EmptyState compact icon={MessageCircleIcon} title="No chats yet" body="Send it on Messenger or Viber instead." />
    );
  }
  return (
    <>
      <SearchField
        value={search}
        onChangeText={setSearch}
        placeholder="Search your chats"
        busy={looking}
        className="mx-5 mb-2"
      />
      <FlatList
        style={{ flexShrink: 1 }}
        data={chats}
        keyExtractor={(c) => c.id}
        keyboardShouldPersistTaps="handled"
        onEndReached={() => {
          if (!term && all.hasNextPage && !all.isFetchingNextPage) void all.fetchNextPage();
        }}
        renderItem={({ item: c }) => (
          <ListRow
            sheet
            lead={<ChatAvatar name={c.title} url={c.avatarUrl} size={40} group={c.isGroup} />}
            title={c.title}
            onPress={() => onPick(c.id)}
            busy={sendingTo === c.id}
            accessibilityLabel={`Send to ${c.title}`}
          />
        )}
        ListEmptyComponent={
          looking ? null : (
            <Text className="px-5 py-8 text-muted-foreground text-meta text-center">
              No chats called “{search.trim()}”.
            </Text>
          )
        }
      />
    </>
  );
}

/** Your packages, the ones with something left first. Opened from a package, only that one. */
function PackageList({
  only,
  making,
  onPick,
  onAdd,
}: {
  only: string | undefined;
  making: string | null;
  onPick: (pkg: MoneyPackage) => void;
  onAdd: () => void;
}) {
  const { packages, isLoading, loadFailed, refetch } = useMoneyPackages('all');
  const listed = useMemo(
    () =>
      packages
        .filter((p) => !only || p.id === only)
        .sort((a, b) => Number(a.paidInFull) - Number(b.paidInFull)),
    [packages, only],
  );

  if (isLoading) return <RowsSkeleton count={3} label="Loading your packages" />;
  if (loadFailed && listed.length === 0) {
    return <LoadFailed what="your packages" onRetry={() => void refetch()} compact />;
  }
  if (listed.length === 0) {
    return (
      <EmptyState
        compact
        icon={PackageIcon}
        title="No packages yet"
        body="A package keeps a job’s price and payments together. Its statement shows your client what’s left."
        action={{ label: 'Make a package', onPress: onAdd }}
      />
    );
  }
  return (
    <ScrollView style={{ flexShrink: 1 }}>
      {listed.map((p) => (
        <ListRow
          key={p.id}
          sheet
          arrow
          title={p.title}
          note={[p.clientName, p.paidInFull ? 'All paid' : `${formatMoney(p.balanceMinor)} to go`]
            .filter(Boolean)
            .join(' · ')}
          onPress={() => onPick(p)}
          busy={making === p.id}
          accessibilityLabel={`Share the statement for ${p.title}`}
        />
      ))}
    </ScrollView>
  );
}
