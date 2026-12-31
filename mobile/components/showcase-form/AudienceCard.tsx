import { View } from 'react-native';
import { GlobeIcon, LockIcon, UsersIcon } from 'lucide-react-native';
import { FormCard } from '@/components/Form';
import { PickRow } from '@/components/PickRow';

/**
 * Who sees a post. Everyone is the feed, the profile and the link; your
 * connections is their feed alone; only you is the author alone — a post saved
 * and not published, or one taken down.
 *
 * The API has no 'private': that one is an unpublished post, so the form
 * publishes or takes down to make it so.
 */
export type Audience = 'public' | 'connections' | 'private';

const CHOICES: { value: Audience; icon: typeof GlobeIcon; label: string; detail: string }[] = [
  {
    value: 'public',
    icon: GlobeIcon,
    label: 'Everyone',
    detail: 'In the feed, on your profile, and by its link',
  },
  {
    value: 'connections',
    icon: UsersIcon,
    label: 'Your connections',
    detail: 'In their feed only. It has no public link.',
  },
  {
    value: 'private',
    icon: LockIcon,
    label: 'Only you',
    detail: 'It waits on your profile until you post it',
  },
];

/** The three choices as radio rows in one card. `value` is null when there is none to make. */
export function AudienceCard({
  value,
  onChange,
}: {
  value: Audience | null;
  onChange: (next: Audience) => void;
}) {
  return (
    <View accessibilityRole="radiogroup">
      <FormCard>
        {CHOICES.map(({ value: choice, icon, label, detail }, i) => (
          <PickRow
            key={choice}
            first={i === 0}
            icon={icon}
            title={label}
            note={detail}
            on={value === choice}
            onPress={() => onChange(choice)}
          />
        ))}
      </FormCard>
    </View>
  );
}
