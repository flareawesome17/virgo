import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { type Workspace } from '@/src/api';
import { CARD_GAP, PAGE_MARGIN } from '@/src/lib/layout';
import { agoLabel } from '@/src/lib/dates';
import { ROLE_LABEL, plural } from '@/src/lib/workspaces';
import { PeopleStack, Pill } from '@/components/WorkspaceBits';
import { PressableFade } from '@/components/PressableFade';
import { WorkspaceCover } from '@/components/WorkspaceCover';
import { sizeText } from '@/src/lib/size-text';

/**
 * Whose a workspace is and who else is in it, in one line:
 * "Yours · 4 members", "Yours · just you", "Shared by Bea Lim · Photographer".
 */
export function ownerLine(workspace: Workspace): string {
  if (!workspace.is_owner) {
    return `Shared by ${workspace.owner.name} · ${ROLE_LABEL[workspace.my_role]}`;
  }
  if (workspace.member_count <= 1) {
    return workspace.pending_count > 0
      ? `Yours · ${plural(workspace.pending_count, 'invite')} waiting`
      : 'Yours · just you';
  }
  return `Yours · ${plural(workspace.member_count, 'member')}`;
}

/**
 * One workspace in the list, led by a photograph from it: its name and when
 * something last happened there, how much it holds, then whose it is and who
 * else is in it.
 *
 * Three lines, each a step quieter than the one above: the name is what you
 * look for, the size is what you check, the people are what you already know.
 */
export function WorkspaceCard({ workspace, ring }: { workspace: Workspace; ring: string }) {
  const holds = [
    workspace.album_count > 0 ? plural(workspace.album_count, 'album') : 'No albums yet',
    workspace.media_count > 0 ? plural(workspace.media_count, 'file') : null,
    // Its size only for the owner: the API keeps a member's share of
    // somebody else's storage to itself.
    workspace.storage_bytes ? sizeText(workspace.storage_bytes) : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    // Where it sits is a plain style; how it looks is the class.
    <PressableFade
      onPress={() => router.push(`/workspaces/${workspace.id}`)}
      accessibilityRole="button"
      accessibilityLabel={`${workspace.name}, ${holds}, ${ownerLine(workspace)}`}
      style={{ marginHorizontal: PAGE_MARGIN, marginBottom: CARD_GAP }}
      className="bg-card rounded-[20px] p-4 flex-row gap-3 border border-border/40"
    >
      <WorkspaceCover workspace={workspace} width={76} height={76} />
      <View className="flex-1 min-w-0 justify-center">
        <View className="flex-row items-baseline gap-2">
          <Text
            className="text-foreground text-control font-semibold flex-shrink"
            numberOfLines={1}
          >
            {workspace.name}
          </Text>
          {workspace.archived_at ? <Pill tone="muted">Archived</Pill> : null}
          <Text className="ml-auto flex-shrink-0 text-muted-foreground text-meta" numberOfLines={1}>
            {agoLabel(workspace.last_activity_at)}
          </Text>
        </View>
        <Text className="text-secondary-foreground text-body mt-0.5" numberOfLines={1}>
          {holds}
        </Text>
        <View className="flex-row items-center gap-2 mt-1.5">
          <PeopleStack people={workspace.people} ring={ring} size={24} />
          <Text className="flex-1 text-muted-foreground text-meta" numberOfLines={1}>
            {ownerLine(workspace)}
          </Text>
        </View>
      </View>
    </PressableFade>
  );
}
