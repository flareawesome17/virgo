import { View, Text } from 'react-native';
import { useCollaboratorInvitations, useRespondToInvitation, useTheme } from '@/src/hooks';
import { Button } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { FormCard } from '@/components/Form';
import { LoadFailed } from '@/components/LoadFailed';
import { WorkspaceTile } from '@/components/WorkspaceBits';
import { invitationOffer } from '@/src/lib/workspaces';
import { toastError } from '@/src/lib/toast';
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
  const confirm = useConfirm();

  const accept = (id: string) =>
    respond.mutate(
      { id, accept: true },
      { onError: (error: Error) => toastError('Couldn’t respond', error, () => accept(id)) },
    );

  // A failed lookup must not read as an empty inbox — a missed invitation
  // already looks exactly like silence, which is the problem being fixed.
  if (loadFailed) {
    return (
      <View className="px-5 pt-3 pb-2">
        <FormCard>
          <LoadFailed inline what="your invitations" onRetry={() => refetch()} />
        </FormCard>
      </View>
    );
  }

  if (invitations.length === 0) return null;

  return (
    <View className="px-5 pt-3 pb-2 gap-4">
      {invitations.map((inv) => {
        const accepting = respond.isPending && respond.variables?.id === inv.id && respond.variables.accept;
        const workspace = inv.workspace_name ?? 'a workspace';
        return (
          <FormCard key={inv.id}>
            <View className="p-4 gap-3">
              <View className="flex-row gap-3">
                <WorkspaceTile name={workspace} color={inv.workspace_color ?? palette.accent} size={40} />
                <View className="flex-1 min-w-0">
                  <Text className="text-foreground text-body font-semibold">
                    {inv.inviter_name ?? 'Someone'} invited you to {workspace}
                  </Text>
                  <Text className="text-muted-foreground text-meta mt-0.5">{invitationOffer(inv)}</Text>
                </View>
              </View>
              <View className="flex-row gap-3">
                {/* Asked first: it cannot be taken back from here, and a stray tap
                    on a card full of buttons was enough. */}
                <Button
                  tone="quiet"
                  label="Decline"
                  accessibilityLabel={`Decline the invitation to ${workspace}`}
                  disabled={accepting}
                  onPress={() =>
                    confirm.ask({
                      title: `Decline ${workspace}?`,
                      message: `${inv.inviter_name ?? 'They'} would have to invite you again.`,
                      confirmLabel: 'Decline',
                      busyLabel: 'Declining…',
                      onConfirm: () => respond.mutateAsync({ id: inv.id, accept: false }),
                    })
                  }
                  className="flex-1"
                />
                <Button
                  label="Accept"
                  accessibilityLabel={`Accept the invitation to ${workspace}`}
                  busy={accepting && 'Accepting…'}
                  onPress={() => accept(inv.id)}
                  className="flex-1"
                />
              </View>
            </View>
          </FormCard>
        );
      })}
      {confirm.element}
    </View>
  );
}
