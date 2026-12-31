import { Text, View } from 'react-native';
import { Share2Icon, UserMinusIcon, UserPlusIcon } from 'lucide-react-native';
import type { LucideIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { useWorkspaceActivity } from '@/src/hooks';
import type { WorkspaceActivityItem } from '@/src/api';
import { agoLabel } from '@/src/lib/dates';
import { describeActivity } from '@/src/lib/workspaces';
import { FormCard } from '@/components/Form';
import { LoadFailed } from '@/components/LoadFailed';
import { PersonFace } from '@/components/PersonFace';
import { CardListSkeleton } from '@/components/Skeleton';

cssInterop(Share2Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(UserMinusIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(UserPlusIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

/**
 * The owner's own business — invitations, sharing, removals — is marked with
 * what it is about rather than their own face, which would say nothing.
 */
const MARKS: Partial<
  Record<WorkspaceActivityItem['kind'], { icon: LucideIcon; bg: string; fg: string }>
> = {
  invited: { icon: UserPlusIcon, bg: 'bg-warning/10', fg: 'text-warning' },
  declined: { icon: UserMinusIcon, bg: 'bg-muted', fg: 'text-muted-foreground' },
  removed: { icon: UserMinusIcon, bg: 'bg-muted', fg: 'text-muted-foreground' },
  shared: { icon: Share2Icon, bg: 'bg-info/10', fg: 'text-info' },
};

/**
 * What has been happening in a workspace, newest first: who uploaded what,
 * who joined, which album was made. In a card of its own, at the page's margin.
 *
 * `waiting` holds the people whose invitation is unanswered, so an old
 * invitation line can say whether it still is.
 */
export function WorkspaceActivity({
  workspaceId,
  waiting,
  limit = 8,
}: {
  workspaceId: string;
  waiting?: ReadonlySet<string>;
  limit?: number;
}) {
  const { activity, isLoading, loadFailed, refetch } = useWorkspaceActivity(workspaceId);
  const items = activity.slice(0, limit);

  if (isLoading) {
    return (
      // The skeleton brings the page's margin and the space above it.
      <View className="-mx-5 -mt-3">
        <CardListSkeleton count={3} />
      </View>
    );
  }
  if (loadFailed && activity.length === 0) {
    return (
      <FormCard>
        <LoadFailed what="what has been happening" onRetry={() => refetch()} compact />
      </FormCard>
    );
  }
  if (items.length === 0) {
    return (
      <FormCard>
        <Text className="text-muted-foreground text-meta p-4">
          Nothing yet. Uploads, new albums and people joining show up here.
        </Text>
      </FormCard>
    );
  }

  return (
    <FormCard>
      {items.map((item, i) => {
        const { parts, subline } = describeActivity(item, waiting);
        const mark = MARKS[item.kind];
        const Icon = mark?.icon;
        return (
          <View
            key={item.id}
            className={`flex-row items-start gap-3 px-4 py-3 ${i > 0 ? 'border-t border-border/40' : ''}`}
          >
            {mark && Icon ? (
              <View className={`w-[32px] h-[32px] rounded-full items-center justify-center ${mark.bg}`}>
                <Icon size={15} className={mark.fg} />
              </View>
            ) : (
              <PersonFace name={item.actor?.name ?? 'Client'} url={item.actor?.avatar_url} size={32} />
            )}
            <View className="flex-1 min-w-0">
              <Text className="text-foreground text-body">
                {parts.map((part, j) => (
                  <Text key={j} className={part.strong ? 'font-bold' : undefined}>
                    {part.text}
                  </Text>
                ))}
              </Text>
              {subline ? (
                <Text className="text-muted-foreground text-meta mt-0.5">{subline}</Text>
              ) : null}
            </View>
            <Text className="text-muted-foreground text-meta">{agoLabel(item.created_at)}</Text>
          </View>
        );
      })}
    </FormCard>
  );
}
