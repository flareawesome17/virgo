import { useState } from 'react';
import { ScrollView, Text, View, useColorScheme } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Pressable } from '@/components/pressable';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { announce } from '@/src/lib/announce';
import { CARD_GAP, PAGE_MARGIN } from '@/src/lib/layout';
import { PALETTES } from '@/theme';

/**
 * What the app shows instead of closing when a screen fails to draw.
 *
 * There was no error boundary above the showcase screen's own, so a render
 * error anywhere else took the whole app down — and a release build says
 * nothing on the way out, so nobody heard about it either.
 *
 * Drawn with plain styles and its own safe-area provider on purpose. The root
 * layout's boundary replaces the layout itself, and with it the theme, the
 * query client and the safe-area context: nothing here may depend on them. So
 * the sizes and the buttons are the app's, written out by hand (Button.tsx).
 *
 * The technical line is not printed: it says nothing to whoever is reading it.
 * It goes to the clipboard on a tap, for sending to support, as on the
 * showcase screen's boundary. The button says so itself, since the toast may
 * have gone with the layout.
 */
export function CrashScreen({
  error,
  onRetry,
  onHome,
}: {
  error: Error;
  onRetry: () => void;
  /** Leave out where there is no navigator left to go home with. */
  onHome?: () => void;
}) {
  const palette = useColorScheme() === 'dark' ? PALETTES.dark : PALETTES.light;
  const [copied, setCopied] = useState(false);
  const [uncopied, setUncopied] = useState(false);
  const copyDetails = () =>
    Clipboard.setStringAsync(error?.message || 'No message').then(
      () => {
        setCopied(true);
        announce('Details copied');
      },
      // Then they are here to read out or photograph.
      () => setUncopied(true),
    );
  return (
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1, backgroundColor: palette.background }}>
        <ScrollView
          contentContainerStyle={{
            flexGrow: 1,
            justifyContent: 'center',
            paddingHorizontal: PAGE_MARGIN,
            paddingVertical: 32,
          }}
        >
          <Text
            accessibilityRole="header"
            style={{ color: palette.foreground, fontSize: 17, lineHeight: 22, fontWeight: '700' }}
          >
            Something went wrong on this screen
          </Text>
          <Text
            style={{ color: palette.mutedForeground, fontSize: 13, lineHeight: 18, marginTop: 7 }}
          >
            {onHome
              ? 'Nothing you saved is lost. Try again, or go back to the start. If it keeps happening, copy the details and send them to support.'
              : 'Nothing you saved is lost. Try again, and if it keeps happening, copy the details and send them to support.'}
          </Text>

          <Pressable
            onPress={() => void copyDetails()}
            accessibilityRole="button"
            style={({ pressed }) => ({
              alignSelf: 'flex-start',
              minHeight: 44,
              justifyContent: 'center',
              marginTop: 4,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <Text style={{ color: palette.primary, fontSize: 15, lineHeight: 21, fontWeight: '600' }}>
              {copied ? 'Details copied' : 'Copy the details'}
            </Text>
          </Pressable>
          {uncopied && !copied ? (
            <Text
              selectable
              accessibilityLiveRegion="polite"
              style={{ color: palette.mutedForeground, fontSize: 13, lineHeight: 18 }}
            >
              {`Couldn’t copy them. They are: ${error?.message || 'No message'}`}
            </Text>
          ) : null}

          <View style={{ flexDirection: 'row', gap: 10, marginTop: CARD_GAP }}>
            {onHome && (
              <CrashButton
                label="Go to start"
                onPress={onHome}
                fill={palette.muted}
                ink={palette.foreground}
              />
            )}
            <CrashButton
              label="Try again"
              onPress={onRetry}
              fill={palette.action}
              ink={palette.actionForeground}
            />
          </View>
        </ScrollView>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

/** The app's Button at its middle size, without the theme that one reads. */
function CrashButton({
  label,
  onPress,
  fill,
  ink,
}: {
  label: string;
  onPress: () => void;
  fill: string;
  ink: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => ({
        flex: 1,
        minHeight: 44,
        borderRadius: 14,
        backgroundColor: fill,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Text style={{ color: ink, fontSize: 15, lineHeight: 21, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}
