import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { LandmarkIcon, QrCodeIcon, type LucideIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import type { MoneyPayMethod } from '@/src/api';
import { useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';

for (const Icon of [LandmarkIcon, QrCodeIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/**
 * A way to pay's QR code, on white whatever the theme: a scanner needs the
 * quiet light border round a code, and a dark screen would take it away.
 *
 * Without a QR it is a tile that says so, with a bank or a QR mark, so a
 * method with a number only still has a face in a list or a picker.
 */
export function PayQr({
  method,
  size,
  padding = Math.round(size * 0.06),
  radius = 14,
  label,
}: {
  method: MoneyPayMethod;
  /** The whole square, padding included. */
  size: number;
  padding?: number;
  radius?: number;
  /** Shown on the no-QR tile when there is room for words. */
  label?: string;
}) {
  if (method.qr?.url) {
    return (
      <View
        className="bg-white border border-border/40 items-center justify-center"
        style={{ width: size, height: size, borderRadius: radius, padding }}
        accessible
        accessibilityRole="image"
        accessibilityLabel={`QR code for ${method.accountName ?? 'this way to pay'}`}
      >
        <Image
          source={{ uri: method.qr.url, cacheKey: `pay-qr-${method.qr.id}` }}
          style={{ width: size - padding * 2, height: size - padding * 2 }}
          contentFit="contain"
          transition={120}
        />
      </View>
    );
  }
  const Icon = method.kind === 'bank' ? LandmarkIcon : QrCodeIcon;
  return (
    <View
      className="bg-muted items-center justify-center gap-1.5"
      style={{ width: size, height: size, borderRadius: radius }}
    >
      <Icon size={Math.max(18, Math.round(size * 0.18))} className="text-muted-foreground" />
      {label && size >= 96 ? (
        <Text className="text-muted-foreground text-meta font-semibold">{label}</Text>
      ) : null}
    </View>
  );
}

/** One thing to do with the QR on screen: a tile and a word under it. Copy, Save to Photos, Send. */
export function PayAction({
  icon: Icon,
  label,
  onPress,
  busy,
}: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  busy?: boolean;
}) {
  const { isDark } = useTheme();
  const ink = (isDark ? PALETTES.dark : PALETTES.light).foreground;
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!busy, busy: !!busy }}
      // Shrinks with the screen: three of them are wider than a small phone.
      className="flex-1 max-w-[104px] items-center gap-1.5 active:opacity-60"
    >
      <View className="w-14 h-14 rounded-[14px] bg-muted items-center justify-center">
        {busy ? <ActivityIndicator size="small" color={ink} /> : <Icon size={20} color={ink} />}
      </View>
      <Text className="text-muted-foreground text-meta text-center">{label}</Text>
    </Pressable>
  );
}
