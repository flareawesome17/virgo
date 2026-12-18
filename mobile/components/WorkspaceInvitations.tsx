import { View, Text, Pressable, ActivityIndicator, Alert } from 'react-native';
import { useState } from 'react';
import { useCollaboratorInvitations, useRespondToInvitation, useTheme } from '@/src/hooks';
import { LoadFailed } from '@/components/LoadFailed';
import { WorkspaceTile } from '@/components/WorkspaceBits';
import { invitationOffer } from '@/src/lib/workspaces';
import { alertError } from '@/src/lib/toast';
import { PALETTES } from '@/theme';

/**
 * Workspace invitations waiting on an answer, each saying what accepting
 * would give you: the role, the albums on offer and what you could do in
 * them. Deciding whether to join without that was deciding blind.
 *
 * Above the list it would join, because a workspace you have been invited to
 * is invisible until you accept — an invitation somewhere you never look
 * reads exactly like nothing having happened.
 *
 * Renders nothing when there is nothing pending, so it costs no space in the
 * normal case.
 */
export function WorkspaceInvitations() {
  const { invitations, loadFailed, refetch } = useCollaboratorInvitations();
  const respond = useRespondToInvitation();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const [acting, setActing] = useState<{ id: string; accept: boolean } | null>(null);

  const answer = (id: string, accept: boolean) => {
    setActing({ id, accept });
    respond.mutate(
      { id, accept },
      {
        onError: (error: Error) => alertError('Couldn’t respond', error),
        onSettled: () => setActing(null),
      },
    );
  };

  // A failed lookup must not read as an empty inbox — a missed invitation
  // already looks exactly like silence, which is the problem being fixed.
  if (loadFailed) {
    return (
      <View className="px-5 pt-2 pb-2">
        <LoadFailed what="your invitations" onRetry={() => refetch()} compact />
      </View>
    );
  }

  if (invitations.length === 0) return null;

  return (
    <View className="px-5 pt-3 gap-3">
      {invitations.map((inv) => {
        const busy = acting?.id === inv.id;
        const workspace = inv.workspace_name ?? 'a workspace';
        return (
          <View key={inv.id} className="bg-card rounded-2xl p-3.5 gap-3 border border-border/40">
            <View className="flex-row gap-3">
              <WorkspaceTile name={workspace} color={inv.workspace_color ?? palette.accent} size={40} />
              <View className="flex-1 min-w-0">
                <Text className="text-foreground text-body font-semibold">
                  {inv.inviter_name ?? 'Someone'} invited you to {workspace}
                </Text>
                <Text className="text-muted-foreground text-meta mt-0.5">{invitationOffer(inv)}</Text>
              </View>
            </View>
            <View className="flex-row gap-2">
              {/* Asked first: it cannot be taken back from here, and a stray tap
                  on a card full of buttons was enough. */}
              <Pressable
                onPress={() =>
                  Alert.alert(
                    `Decline ${workspace}?`,
                    `${inv.inviter_name ?? 'They'} would have to invite you again.`,
                    [
                      { text: 'Cancel', style: 'cancel' },
                      { text: 'Decline', style: 'destructive', onPress: () => answer(inv.id, false) },
                    ],
                  )
                }
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={`Decline the invitation to ${workspace}`}
                className="flex-1 h-11 rounded-xl bg-muted items-center justify-center active:scale-[0.97]"
              >
                {busy && !acting?.accept ? (
                  <ActivityIndicator size="small" />
                ) : (
                  <Text className="text-foreground text-body font-semibold">Decline</Text>
                )}
              </Pressable>
              <Pressable
                onPress={() => answer(inv.id, true)}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={`Accept the invitation to ${workspace}`}
                className="flex-1 h-11 rounded-xl bg-action items-center justify-center active:scale-[0.97]"
              >
                {busy && acting?.accept ? (
                  <ActivityIndicator size="small" color={palette.actionForeground} />
                ) : (
                  <Text className="text-action-foreground text-body font-bold">Accept</Text>
                )}
              </Pressable>
            </View>
          </View>
        );
      })}
    </View>
  );
}
