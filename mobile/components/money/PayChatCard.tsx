import { useState, type ReactNode, type Ref } from 'react';
import { Text, View } from 'react-native';
import { TriangleAlertIcon, WalletIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import {
  formatMoney,
  payCardAsMethod,
  payDetailsAreNew,
  payMethodName,
  type ConversationMessage,
  type PayCardContext,
} from '@/src/api';
import { CardButton, CardFrame, CardGone, CardKindLabel, holdActions } from '@/components/chat/cards/CardFrame';
import { firstNameOf } from '@/components/chat/chat-words';
import { PayQr } from '@/components/money/PayQr';
import { PayQrModal } from '@/components/money/PayQrModal';

for (const Icon of [TriangleAlertIcon, WalletIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/**
 * A way to pay, sent in a chat: on its sender's side like their own line,
 * with the QR, the name and number, what it was sent for, and a button that
 * opens it full size. The details are the sender's as they are now; a card
 * whose way to pay was removed says so. For a day after the details change,
 * the other side is told to check with the sender before paying.
 */
export function PayChatCard({
  ref,
  message,
  mine,
  time,
  onLongPress,
  pills,
}: {
  /** The card itself, which the thread measures to lift it in place when held. */
  ref?: Ref<View>;
  message: ConversationMessage;
  mine: boolean;
  time: string;
  /** Held: the thread measures the card and opens its reactions and menu. */
  onLongPress: () => void;
  /** Its reactions, drawn under the card like any message's. */
  pills?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const context = (message.context ?? null) as PayCardContext | null;
  const card = context?.method;
  const who = message.sender_name ? firstNameOf(message.sender_name) : 'them';
  const method = card ? payCardAsMethod(card) : null;
  const pkg = context?.package;
  const title = `How to pay ${who}`;

  // The words are one thing to a screen reader and the button another. As one
  // button for the whole card, VoiceOver could not reach the QR at all.
  const said = (rest: (string | null | undefined)[]) => ({
    accessible: true,
    accessibilityLabel: [title, ...rest, time].filter(Boolean).join('. '),
    ...holdActions(onLongPress),
  });

  if (!method || !card) {
    const words = card === null ? `${who} removed this way to pay.` : message.body;
    return (
      <CardFrame ref={ref} mine={mine} meta={time} onHold={onLongPress} pills={pills}>
        <View {...said([words])} className="gap-1.5">
          <CardKindLabel icon={WalletIcon} label={title} />
          <CardGone words={words} />
        </View>
      </CardFrame>
    );
  }

  const balance = pkg && pkg.balanceMinor > 0 ? formatMoney(pkg.balanceMinor) : null;

  return (
    <>
      <CardFrame ref={ref} mine={mine} meta={time} onHold={onLongPress} pills={pills}>
        <View
          {...said([
            payMethodName(card),
            card.accountName,
            card.accountNumber,
            balance ? `Balance ${balance}, ${pkg?.title}` : null,
          ])}
          className="gap-2"
        >
          <CardKindLabel icon={WalletIcon} label={title} />
          <View className="flex-row items-center gap-3">
            <PayQr method={method} size={88} radius={10.5} />
            <View className="flex-1 min-w-0">
              <Text className="text-foreground text-body font-bold">{payMethodName(card)}</Text>
              {card.accountName ? (
                <Text className="text-muted-foreground text-meta" numberOfLines={1}>
                  {card.accountName}
                </Text>
              ) : null}
              {card.accountNumber ? (
                <Text
                  selectable
                  className="text-foreground text-body font-bold"
                  style={{ fontVariant: ['tabular-nums'] }}
                >
                  {card.accountNumber}
                </Text>
              ) : null}
            </View>
          </View>
          {balance ? (
            <View className="flex-row items-baseline gap-2 mt-0.5 pt-2 border-t border-border/40">
              {/* "Balance" first: a long title used to cut it off. */}
              <Text className="flex-1 text-muted-foreground text-meta" numberOfLines={1}>
                Balance · {pkg?.title}
              </Text>
              <Text className="text-foreground text-body font-bold" style={{ fontVariant: ['tabular-nums'] }}>
                {balance}
              </Text>
            </View>
          ) : null}
        </View>
        {!mine && payDetailsAreNew(card.detailsChangedAt) ? (
          <View className="flex-row gap-2 mt-3 rounded-xl bg-destructive/10 px-2.5 py-2">
            <TriangleAlertIcon size={14} className="text-destructive mt-0.5" />
            <Text className="flex-1 text-destructive text-meta">
              {who} changed these details today. If you have paid {who} before at another number, check with
              them first.
            </Text>
          </View>
        ) : null}
        <CardButton label="Show QR full size" onPress={() => setOpen(true)} onHold={onLongPress} />
      </CardFrame>
      <PayQrModal visible={open} method={method} title={title} onClose={() => setOpen(false)} />
    </>
  );
}
