import { useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { CheckIcon, CopyIcon, LinkIcon, MessageCircleIcon, ShareIcon } from 'lucide-react-native';
import { payMethodName, type MoneyPayMethod } from '@/src/api';
import { useConversations } from '@/src/hooks/useChat';
import { useSendPayCard } from '@/src/hooks/usePayCards';
import { BottomSheet } from '@/components/BottomSheet';
import { ChatAvatar } from '@/components/chat/ChatAvatar';
import { EmptyState } from '@/components/EmptyState';
import { FormCard } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { PayQr } from '@/components/money/PayQr';
import { SectionHeading } from '@/components/SectionHeading';
import { SheetHeader } from '@/components/SheetHeader';
import { RowsSkeleton } from '@/components/Skeleton';
import { copyPayDetails, payDetailsLine, sendPayMethod } from '@/src/lib/pay-method-actions';
import { toastError } from '@/src/lib/toast';

/**
 * Send how to pay: what the client gets, then where it goes — the phone's
 * share sheet (Messenger, Viber, a text), a Virgo chat as a pay card, a
 * package's statement, or copied to paste anywhere.
 *
 * A Virgo chat is a second step in the same sheet: the recent chats, one tap
 * to send the card, and the chat opens with it. Leaving the sheet before the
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
  const [step, setStep] = useState<'how' | 'chat'>('how');
  const [copied, setCopied] = useState(false);
  const after = useRef<(() => void) | null>(null);
  const { conversations, isLoading } = useConversations();
  const sendCard = useSendPayCard();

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
                onPress={() => leave(() => router.push('/money?tab=owed'))}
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
      ) : method ? (
        <View>
          <SheetHeader
            title="Send to a chat"
            note={`${payMethodName(method)} goes as a card. Tap a chat to send it.`}
            onBack={() => setStep('how')}
          />
          <ScrollView style={{ maxHeight: 420 }}>
            {isLoading ? (
              <RowsSkeleton count={4} label="Loading your chats" />
            ) : conversations.length === 0 ? (
              <EmptyState
                compact
                icon={MessageCircleIcon}
                title="No chats yet"
                body="Send it on Messenger or Viber instead."
              />
            ) : (
              conversations.slice(0, 30).map((c) => (
                <ListRow
                  key={c.id}
                  sheet
                  lead={<ChatAvatar name={c.title} url={c.avatarUrl} size={40} group={c.isGroup} />}
                  title={c.title}
                  onPress={() => sendTo(c.id)}
                  busy={sendCard.isPending && sendCard.variables?.conversationId === c.id}
                  accessibilityLabel={`Send to ${c.title}`}
                />
              ))
            )}
          </ScrollView>
        </View>
      ) : null}
    </BottomSheet>
  );
}
