import { View, Text, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Constants from 'expo-constants';
import { InfoIcon, TagIcon } from 'lucide-react-native';
import { useServerVersion } from '@/src/hooks';
import { FormCard } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { ScreenHeader } from '@/components/ScreenHeader';
import { PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';

/**
 * Which Virgo this is.
 *
 * Two different numbers, deliberately shown as two rows.
 *
 * "App version" is this binary, from app.json — what is actually installed on
 * the phone. "Release" is what the API reports, stamped into its image by the
 * release workflow from the GitHub tag.
 *
 * They are not the same thing and collapsing them would hide the case that
 * matters: an install that is behind the deployed release. Mobile ships
 * through EAS and the app stores, not through the workflow that builds the
 * server images, so it cannot know the release number without asking.
 *
 * The environment and the API's address were rows here too. They answer a
 * developer's question; support gets the address from Help center's "Copy
 * device details".
 */
export default function AboutScreen() {
  const { version: release } = useServerVersion();
  const bottom = usePageBottom();

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScreenHeader title="About Virgo" />
      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: PAGE_MARGIN,
          paddingTop: SECTION_GAP,
          paddingBottom: bottom,
          gap: SECTION_GAP,
        }}
      >
        <View className="items-center">
          <Text className="text-foreground text-display font-bold tracking-tight">Virgo</Text>
          <Text className="text-muted-foreground text-meta mt-1">Studio workspace for photographers</Text>
        </View>

        <FormCard>
          <ListRow first icon={InfoIcon} title="App version" value={Constants.expoConfig?.version ?? '—'} />
          <ListRow icon={TagIcon} title="Release" value={release ?? '—'} />
        </FormCard>
      </ScrollView>
    </SafeAreaView>
  );
}
