import {
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import { KeyboardFrame, KeyboardScroll } from '@/components/KeyboardForm';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { MailCheckIcon, MailIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { useAuth } from '@/src/hooks';
import { usePlaceholderColor } from '@/components/Form';
import { ScreenHeader } from '@/components/ScreenHeader';
import { NoPasswordNote } from '@/components/NoPasswordNote';

for (const Icon of [MailCheckIcon, MailIcon]) {
  cssInterop(Icon, {
    className: { target: 'style', nativeStyleToProp: { color: true } },
  });
}

/** Enough to catch a slip of the thumb. The server has the final say. */
const LOOKS_LIKE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Moving the account to a new email address.
 *
 * Nothing changes here: the new address is sent a link, and the account moves
 * when it is opened. The old address is told, so a stranger holding the phone
 * cannot quietly take the account's inbox.
 */
export default function ChangeEmailScreen() {
  const placeholder = usePlaceholderColor();
  const { user, requestEmailChange } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const passwordRef = useRef<TextInput>(null);

  const trimmed = email.trim();
  const same = !!user && trimmed.toLowerCase() === user.email.toLowerCase();
  const problem = !trimmed
    ? null
    : same
      ? 'That is already your email address.'
      : !LOOKS_LIKE_EMAIL.test(trimmed)
        ? 'Check the address for a typo.'
        : null;
  const ready = !!trimmed && !!password && !problem;

  const submit = () => {
    if (!ready || requestEmailChange.isPending) return;
    setError('');
    requestEmailChange.mutate(
      { password, newEmail: trimmed },
      {
        onSuccess: (result) => {
          setSentTo(result.pendingEmail);
          setPassword('');
        },
        onError: (err) => setError(err.message),
      },
    );
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <KeyboardFrame>
        <KeyboardScroll
          className="flex-1"
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: 80 }}
        >
          <ScreenHeader title="Change email" />

          {sentTo ? (
            <View className="px-5 mt-4">
              <View className="w-14 h-14 rounded-2xl bg-primary/10 items-center justify-center">
                <MailCheckIcon size={26} className="text-primary" />
              </View>
              <Text className="text-foreground text-title leading-[30px] font-bold tracking-tight mt-5">
                Check your new inbox
              </Text>
              <Text className="text-muted-foreground text-body leading-[22px] mt-2">
                We sent a link to <Text className="text-foreground font-semibold">{sentTo}</Text>.
                Your account moves to that address when you open it. Until then, keep signing in
                with {user?.email ?? 'your current address'}.
              </Text>
              <Text className="text-muted-foreground text-meta leading-[19px] mt-4">
                The link lasts a day. Nothing there? Check spam, or go back and send it again.
              </Text>
              <Pressable
                onPress={() => router.back()}
                accessibilityRole="button"
                className="min-h-12 rounded-xl py-4 items-center justify-center mt-7 bg-action active:scale-[0.97]"
              >
                <Text className="text-control font-bold text-action-foreground">Done</Text>
              </Pressable>
            </View>
          ) : (
            <View className="px-5 mt-4">
              <View className="w-14 h-14 rounded-2xl bg-primary/10 items-center justify-center">
                <MailIcon size={26} className="text-primary" />
              </View>
              <Text className="text-muted-foreground text-body leading-[22px] mt-4">
                You sign in with{' '}
                <Text className="text-foreground font-semibold">{user?.email ?? '—'}</Text>. We will
                send a link to the new address, and let the current one know.
              </Text>

              <Text className="text-foreground text-meta font-semibold mt-6 mb-2">
                New email address
              </Text>
              <TextInput
                value={email}
                onChangeText={(text) => {
                  setEmail(text);
                  setError('');
                }}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="emailAddress"
                autoComplete="email"
                returnKeyType="next"
                submitBehavior="submit"
                onSubmitEditing={() => passwordRef.current?.focus()}
                placeholder="you@example.com"
                placeholderTextColor={placeholder}
                maxLength={255}
                className="min-h-14 bg-card border border-input rounded-xl px-4 text-foreground text-control"
              />
              <Text className="text-destructive text-meta mt-2 min-h-5">{problem ?? ''}</Text>

              <Text className="text-foreground text-meta font-semibold mt-3 mb-2">
                Confirm your password
              </Text>
              <TextInput
                ref={passwordRef}
                value={password}
                onChangeText={(text) => {
                  setPassword(text);
                  setError('');
                }}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="password"
                autoComplete="current-password"
                returnKeyType="send"
                onSubmitEditing={submit}
                placeholder="Your Virgo password"
                placeholderTextColor={placeholder}
                maxLength={72}
                className="min-h-14 bg-card border border-input rounded-xl px-4 text-foreground text-control"
              />
              <NoPasswordNote />

              <Pressable
                onPress={submit}
                disabled={!ready || requestEmailChange.isPending}
                accessibilityRole="button"
                accessibilityState={{ disabled: !ready || requestEmailChange.isPending }}
                className={`min-h-12 rounded-xl py-4 items-center justify-center mt-6 active:scale-[0.98] ${ready ? 'bg-action' : 'bg-muted'}`}
              >
                <Text
                  className={`text-control font-bold ${ready ? 'text-action-foreground' : 'text-muted-foreground'}`}
                >
                  {requestEmailChange.isPending ? 'Sending link…' : 'Send confirmation link'}
                </Text>
              </Pressable>

              {error ? (
                <View className="bg-destructive/10 rounded-xl px-4 py-3 mt-4">
                  <Text className="text-destructive text-body">{error}</Text>
                </View>
              ) : null}
            </View>
          )}
        </KeyboardScroll>
      </KeyboardFrame>
    </SafeAreaView>
  );
}
