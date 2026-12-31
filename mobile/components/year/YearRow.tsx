import { View } from 'react-native';
import { router } from 'expo-router';
import { SparklesIcon } from 'lucide-react-native';
import { FormCard } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { useYearWrap } from '@/src/hooks';
import { hasClip } from '@/src/lib/year-wrap';

/**
 * The way back to the clip from your own page, for as long as there is one:
 * Home's card can be put away for good.
 */
export function YearRow() {
  const { data } = useYearWrap();
  if (!hasClip(data)) return null;
  return (
    <View className="px-5 pb-3">
      <FormCard>
        <ListRow
          first
          icon={SparklesIcon}
          title="Your 2026"
          note="A short clip made from your photos"
          onPress={() => router.push('/year')}
        />
      </FormCard>
    </View>
  );
}
