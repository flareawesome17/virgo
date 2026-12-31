import { useState } from 'react';
import { Text, View } from 'react-native';
import { CheckIcon } from 'lucide-react-native';
import { payCardAsMethod, payDetailsAreNew, payMethodName, type Booking } from '@/src/api';
import { Button } from '@/components/Button';
import { FormCard } from '@/components/Form';
import { PayQr } from '@/components/money/PayQr';
import { PayQrModal } from '@/components/money/PayQrModal';
import { SectionHeading } from '@/components/SectionHeading';
import { copyPayNumber } from '@/src/lib/pay-method-actions';

/**
 * Pay the creative, on a booking: their main way to pay, shown to the poster
 * once the creative has confirmed. Nothing at all when the server sent no
 * `payTo` (another side, not confirmed, or an older API); a line saying so
 * when the creative has no way to pay yet.
 */
export function BookingPayCard({ booking }: { booking: Booking }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  if (booking.payTo === undefined) return null;
  const first = booking.otherParty.displayName.trim().split(/\s+/)[0] || booking.otherParty.displayName;

  if (booking.payTo === null) {
    return (
      <View className="gap-2.5">
        <SectionHeading>{`Pay ${first}`}</SectionHeading>
        <FormCard>
          <Text className="text-muted-foreground text-meta p-4">
            {first} hasn’t added a way to get paid yet. Ask them in the chat.
          </Text>
        </FormCard>
      </View>
    );
  }

  const card = booking.payTo;
  const method = payCardAsMethod(card);
  return (
    <View className="gap-2.5">
      <SectionHeading>{`Pay ${first}`}</SectionHeading>
      <FormCard>
        <View className="p-4 gap-4">
          <View className="flex-row items-center gap-3">
            <PayQr method={method} size={88} />
            <View className="flex-1 min-w-0">
              <Text className="text-muted-foreground text-meta">{first}’s main way to pay</Text>
              <Text className="text-foreground text-control font-bold">{payMethodName(card)}</Text>
              {card.accountName ? (
                <Text className="text-muted-foreground text-meta" numberOfLines={1}>
                  {card.accountName}
                </Text>
              ) : null}
              {card.accountNumber ? (
                <Text
                  selectable
                  className="text-foreground text-control font-bold"
                  style={{ fontVariant: ['tabular-nums'] }}
                >
                  {card.accountNumber}
                </Text>
              ) : null}
            </View>
          </View>
          {payDetailsAreNew(card.detailsChangedAt) ? (
            <Text className="text-destructive text-meta">
              {first} changed these details today. If you have paid {first} before at another number, check with them
              first.
            </Text>
          ) : null}
          <View className="flex-row gap-3">
            <Button
              tone="quiet"
              icon={copied ? CheckIcon : undefined}
              label={copied ? 'Copied' : 'Copy number'}
              onPress={async () => {
                await copyPayNumber(method);
                setCopied(true);
                setTimeout(() => setCopied(false), 1600);
              }}
              className="flex-1"
            />
            <Button label="Show QR" onPress={() => setOpen(true)} className="flex-1" />
          </View>
        </View>
      </FormCard>
      <Text className="text-muted-foreground text-meta">
        Only you see this, because {first} confirmed your booking. Pay {first} directly: Virgo never holds the money.
      </Text>
      <PayQrModal visible={open} method={method} title={`How to pay ${first}`} onClose={() => setOpen(false)} />
    </View>
  );
}
