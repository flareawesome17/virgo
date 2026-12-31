import { Pressable, Text, useWindowDimensions, View } from 'react-native';
import { payMethodName, type MoneyPayMethod } from '@/src/api';
import { BottomSheet } from '@/components/BottomSheet';
import { TextButton } from '@/components/Button';
import { PayQr } from '@/components/money/PayQr';
import { SheetHeader } from '@/components/SheetHeader';
import { Skeleton } from '@/components/Skeleton';
import { Pill } from '@/components/WorkspaceBits';
import { CARD_GAP, CARD_PADDING, PAGE_MARGIN } from '@/src/lib/layout';

/** The line round a tile: heavier on the main one, and room for it on all. */
const TILE_LINE = 1.5;

/** "ends in 4567", from the number's digits; nothing for a number too short to end anyhow. */
function endingOf(m: MoneyPayMethod): string | null {
  const digits = (m.accountNumber ?? '').replace(/\D/g, '');
  return digits.length >= 4 ? `ends in ${digits.slice(-4)}` : m.accountNumber;
}

/**
 * Show a QR, from Money: every saved way to pay as a large tile, the main one
 * first, so a quick send is two taps from anywhere in Money. An account with
 * no QR says "Number only", and still opens: the number shows large instead.
 */
export function PayPickSheet({
  visible,
  payMethods,
  onClose,
  onClosed,
  onPick,
  onEdit,
  title = 'Show a QR',
  hint = 'Tap one to show it',
  footnote = 'With just one saved, Show QR opens it straight away.',
  loading = false,
}: {
  visible: boolean;
  payMethods: MoneyPayMethod[];
  /** The sheet's name, its hint and the line at its foot: a chat sends one rather than shows it. */
  title?: string;
  hint?: string;
  footnote?: string;
  /** The list is still on its way: two empty tiles in place of the real ones. */
  loading?: boolean;
  onClose: () => void;
  /**
   * Once the sheet has fully gone: where to open the next screen. iOS will
   * not present the full-screen QR over a sheet that is still leaving.
   */
  onClosed?: () => void;
  onPick: (method: MoneyPayMethod) => void;
  onEdit: () => void;
}) {
  const { width } = useWindowDimensions();
  // Two columns between the page's margins. Never wider than a phone's.
  const tile = Math.floor((Math.min(width, 480) - PAGE_MARGIN * 2 - CARD_GAP) / 2);
  const qrSize = Math.min(tile - (CARD_PADDING + TILE_LINE) * 2, 140);

  return (
    <BottomSheet visible={visible} onClose={onClose} onClosed={onClosed}>
      <SheetHeader title={title} note={hint} />

      <View className="flex-row flex-wrap" style={{ gap: CARD_GAP, paddingHorizontal: PAGE_MARGIN }}>
        {loading && payMethods.length === 0
          ? [0, 1].map((i) => (
              <Skeleton key={i} className="rounded-[20px]" style={{ width: tile, height: qrSize + 80 }} />
            ))
          : null}
        {payMethods.map((m, i) => (
          <Pressable
            key={m.id}
            onPress={() => onPick(m)}
            accessibilityRole="button"
            accessibilityLabel={[
              payMethodName(m),
              endingOf(m),
              m.qr ? null : 'number only',
              i === 0 ? 'your main way to pay' : null,
            ]
              .filter(Boolean)
              .join(', ')}
            accessibilityHint={hint}
            className={`rounded-[20px] gap-2.5 active:opacity-60 ${i === 0 ? 'border-foreground' : 'border-border/40'}`}
            style={{ width: tile, padding: CARD_PADDING, borderWidth: i === 0 ? TILE_LINE : 1 }}
          >
            <View className="items-center">
              <PayQr method={m} size={qrSize} label="Number only" />
            </View>
            <View>
              <View className="flex-row items-center gap-1.5">
                <Text className="shrink text-foreground text-body font-semibold" numberOfLines={1}>
                  {payMethodName(m)}
                </Text>
                {i === 0 ? <Pill>Main</Pill> : null}
              </View>
              {endingOf(m) ? (
                <Text className="text-muted-foreground text-meta" numberOfLines={1}>
                  {endingOf(m)}
                </Text>
              ) : null}
            </View>
          </Pressable>
        ))}
      </View>

      <View className="flex-row items-center gap-3 px-5 pt-3">
        <Text className="flex-1 text-muted-foreground text-meta">{footnote}</Text>
        <TextButton label="Edit ways to pay" onPress={onEdit} />
      </View>
    </BottomSheet>
  );
}
