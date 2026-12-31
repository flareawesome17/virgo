import { View, Text, ScrollView, Linking } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { MailIcon } from 'lucide-react-native';
import { useAuth } from '@/src/hooks';
import { CONTACT_EMAIL, LAST_UPDATED, PRIVACY, TERMS } from '@/src/lib/legal-content';
import { PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import { FormCard, FormSection } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { goBackOr, ScreenHeader } from '@/components/ScreenHeader';
import { SegmentedTabs } from '@/components/SegmentedTabs';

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
  const pageBottom = usePageBottom();
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  const [active, setActive] = useState<'terms' | 'privacy'>(
    tab === 'privacy' ? 'privacy' : 'terms',
  );

  const clauses = active === 'terms' ? TERMS : PRIVACY;

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScreenHeader
        title="Legal"
        subtitle={`Last updated ${LAST_UPDATED}`}
        onBack={() => goBackOr(isAuthenticated ? '/(app)/(tabs)' : '/(auth)/welcome')}
      />

      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: PAGE_MARGIN,
          paddingTop: 12,
          paddingBottom: pageBottom,
          gap: SECTION_GAP,
        }}
      >
        <SegmentedTabs<'terms' | 'privacy'>
          segments={[
            { key: 'terms', label: 'Terms of Service' },
            { key: 'privacy', label: 'Privacy Policy' },
          ]}
          value={active}
          onChange={setActive}
        />

        {clauses.map((clause) => (
          <FormSection key={clause.heading} title={clause.heading}>
            <FormCard>
              <View className="p-4 gap-3">
                {clause.body.map((paragraph, i) => (
                  <Text key={i} className="text-muted-foreground text-body">
                    {paragraph}
                  </Text>
                ))}
              </View>
            </FormCard>
          </FormSection>
        ))}

        <FormCard>
          {/* No arrow: it opens the mail app, not another screen. */}
          <ListRow
            first
            icon={MailIcon}
            title="Questions about this?"
            note={CONTACT_EMAIL}
            arrow={false}
            accessibilityRole="link"
            onPress={() => void Linking.openURL(`mailto:${CONTACT_EMAIL}`)}
          />
        </FormCard>

        <Text className="text-muted-foreground text-meta">
          By continuing to use Virgo you accept these terms.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}
