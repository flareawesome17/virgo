import { View, Text, ScrollView, Pressable, Linking } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { MailIcon } from 'lucide-react-native';
import { useAuth, useTheme } from '@/src/hooks';
import { CONTACT_EMAIL, LAST_UPDATED, PRIVACY, TERMS } from '@/src/lib/legal-content';
import { goBackOr, ScreenHeader } from '@/components/ScreenHeader';
import { SegmentedTabs } from '@/components/SegmentedTabs';
import { PALETTES } from '@/theme';

/**
 * Terms and privacy, in one place.
 *
 * Two tabs rather than two screens: people arriving from either link usually
 * want to glance at both, and a policy that requires going back a screen to
 * read its other half gets read half as often.
 *
 * The text lives in src/lib/legal-content.ts, shared byte for byte with the
 * web app. This screen only lays it out.
 */
export default function LegalScreen() {
  const { isAuthenticated } = useAuth();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  const [active, setActive] = useState<'terms' | 'privacy'>(
    tab === 'privacy' ? 'privacy' : 'terms',
  );

  const clauses = active === 'terms' ? TERMS : PRIVACY;
  const cardShadow = {
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  } as const;

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 60 }}
      >
        <ScreenHeader
          title="Legal"
          subtitle={`Last updated ${LAST_UPDATED}`}
          onBack={() => goBackOr(isAuthenticated ? '/(app)/(tabs)' : '/(auth)/welcome')}
        />

        <View className="px-5 mt-4">
          <SegmentedTabs<'terms' | 'privacy'>
            segments={[
              { key: 'terms', label: 'Terms of Service' },
              { key: 'privacy', label: 'Privacy Policy' },
            ]}
            value={active}
            onChange={setActive}
          />
        </View>

        <View className="px-5 mt-5 gap-5">
          {clauses.map((clause) => (
            <View key={clause.heading}>
              <Text className="text-foreground text-control font-bold mb-2">
                {clause.heading}
              </Text>
              <View className="bg-card rounded-2xl px-4 py-3.5 gap-3" style={cardShadow}>
                {clause.body.map((paragraph, i) => (
                  <Text
                    key={i}
                    className="text-muted-foreground text-meta leading-6"
                  >
                    {paragraph}
                  </Text>
                ))}
              </View>
            </View>
          ))}
        </View>

        <View className="px-5 mt-6">
          <Pressable
            onPress={() => void Linking.openURL(`mailto:${CONTACT_EMAIL}`)}
            accessibilityRole="link"
            className="bg-card rounded-2xl px-4 py-3.5 flex-row items-center gap-3 active:scale-[0.97]"
            style={cardShadow}
          >
            <View style={{ width: 32, height: 32, borderRadius: 10, backgroundColor: palette.primary + '14', alignItems: 'center', justifyContent: 'center' }}>
              <MailIcon size={15} color={palette.primary} />
            </View>
            <View className="flex-1">
              <Text className="text-foreground text-body font-semibold">
                Questions about this?
              </Text>
              <Text className="text-muted-foreground text-meta mt-0.5">
                {CONTACT_EMAIL}
              </Text>
            </View>
          </Pressable>
        </View>

        <Text
          className="text-muted-foreground text-meta px-6 mt-5 leading-5"
          style={{ opacity: isDark ? 0.7 : 0.8 }}
        >
          By continuing to use Virgo you accept these terms.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}
