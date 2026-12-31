import { View, Text } from 'react-native';
import { useCollaboratorInvitations, useRespondToInvitation, useTheme } from '@/src/hooks';
import { FormCard } from '@/components/Form';
import { LoadFailed } from '@/components/LoadFailed';
import { WorkspaceTile } from '@/components/WorkspaceBits';
import { AnswerButtons } from '@/components/connect/AnswerButtons';
import { DeclinedUndo, useDecline } from '@/components/connect/Declining';
import { invitationOffer } from '@/src/lib/workspaces';
import { toastError } from '@/src/lib/toast';
import type { CollaboratorInvitation } from '@/src/api';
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
      {invitations.map((inv) => (
        <InvitationCard key={inv.id} invitation={inv} refetch={refetch} />
      ))}
    </View>
  );
}

function InvitationCard({
  invitation: inv,
  refetch,
}: {
  invitation: CollaboratorInvitation;
  refetch: () => Promise<unknown>;
}) {
  const respond = useRespondToInvitation();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const workspace = inv.workspace_name ?? 'a workspace';

  // Awaited, not callbacks handed to `mutate`: the card leaves as it is
  // answered, and those go with it.
  const answer = async (accept: boolean): Promise<void> => {
    try {
      await respond.mutateAsync({ id: inv.id, accept });
      // The card goes with the list it is in: without this a declined one had
      // its two buttons back until the list had caught up.
      await refetch();
    } catch (error) {
      toastError('Couldn’t send your answer', error, () => void answer(accept));
    }
  };
  const declining = useDecline(`workspace:${inv.id}`, () => answer(false));

  return (
    <FormCard>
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
        {declining.state ? (
          <DeclinedUndo
            what={`the invitation to ${workspace}`}
            state={declining.state}
            onUndo={declining.undo}
          />
        ) : (
          <AnswerButtons
            what={`the invitation to ${workspace}`}
            answering={respond.isPending && respond.variables?.accept ? 'accept' : null}
            onDecline={declining.start}
            onAccept={() => void answer(true)}
          />
        )}
      </View>
    </FormCard>
  );
}
