import { useState } from 'react';
import { Text, View } from 'react-native';
import { KeyRoundIcon, MailIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { Button } from '@/components/Button';
import { authApi } from '@/src/api';
import { useAuth } from '@/src/hooks';
import { toast, toastError } from '@/src/lib/toast';

cssInterop(KeyRoundIcon, {
  className: { target: 'style', nativeStyleToProp: { color: true } },
});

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
    <View className="bg-card border border-border/40 rounded-[20px] p-4 mt-4 gap-3">
      <View className="flex-row gap-3">
        <KeyRoundIcon size={20} className="text-primary" />
        <View className="flex-1">
          <Text className="text-foreground text-body font-bold">You sign in with {via}</Text>
          <Text className="text-muted-foreground text-meta mt-0.5">
            So you don’t have a Virgo password yet. We’ll email you a link to make one. Making it
            signs you out everywhere, so sign back in with {via}, then come back here.
          </Text>
        </View>
      </View>
      <Button tone="quiet" icon={MailIcon} label="Email me a link" onPress={send} busy={sending && 'Sending…'} />
    </View>
  );
}
