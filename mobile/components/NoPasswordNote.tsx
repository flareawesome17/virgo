import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { KeyRoundIcon, MailIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { authApi } from '@/src/api';
import { useAuth, useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';
import { toast, toastError } from '@/src/lib/toast';

for (const Icon of [KeyRoundIcon, MailIcon]) {
  cssInterop(Icon, {
    className: { target: 'style', nativeStyleToProp: { color: true } },
  });
}

/**
 * Under a "Your Virgo password" field (board 315): an account Apple or Google
 * made has a password nobody was ever told, so the field is a dead end. This
 * says so and sends the reset email, which is how a password is made.
 *
 * Only where the server says the account never chose one (`hasPassword`
 * false); an older server leaves it undefined and nothing shows. Making the
 * password signs every device out, as any reset does, so the note says to
 * sign back in.
 */
export function NoPasswordNote() {
  const { profile } = useAuth();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const [sending, setSending] = useState(false);

  if (!profile || profile.hasPassword !== false) return null;
  const via = profile.signsInWithApple ? 'Apple' : profile.signsInWithGoogle ? 'Google' : null;
  if (!via) return null;

  const send = () => {
    if (sending) return;
    setSending(true);
    authApi
      .forgotPassword(profile.email)
      .then(() => toast({ text: `Link sent to ${profile.email}.`, icon: 'none' }))
      .catch((err) => toastError("Couldn't send the link", err, send))
      .finally(() => setSending(false));
  };

  return (
    <View className="bg-card border border-border rounded-2xl p-3.5 mt-4 gap-2.5">
      <View className="flex-row gap-3">
        <View className="w-9 h-9 rounded-xl bg-primary/10 items-center justify-center">
          <KeyRoundIcon size={17} className="text-primary" />
        </View>
        <View className="flex-1">
          <Text className="text-foreground text-body font-bold">You sign in with {via}</Text>
          <Text className="text-muted-foreground text-meta leading-[18px] mt-0.5">
            So you don’t have a Virgo password yet. We’ll email you a link to make one. Making it
            signs you out everywhere, so sign back in with {via}, then come back here.
          </Text>
        </View>
      </View>
      <Pressable
        onPress={send}
        disabled={sending}
        accessibilityRole="button"
        accessibilityState={{ disabled: sending, busy: sending }}
        className="min-h-11 rounded-xl bg-muted flex-row items-center justify-center gap-2 active:opacity-60"
      >
        {sending ? (
          <ActivityIndicator size="small" color={palette.foreground} />
        ) : (
          <MailIcon size={17} className="text-foreground" />
        )}
        <Text className="text-foreground text-body font-semibold">Email me a link</Text>
      </Pressable>
    </View>
  );
}
