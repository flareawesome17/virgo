import { useRef } from 'react';
import { Text, View } from 'react-native';
import {
  FlagIcon,
  MessageCircleIcon,
  ShieldIcon,
  ShieldOffIcon,
  UserIcon,
  UserMinusIcon,
} from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { Button } from '@/components/Button';
import { ListRow } from '@/components/ListRow';
import { PersonFace } from '@/components/PersonFace';
import { titleFromRoles, type Participant } from '@/src/api';
import { shortDate } from '@/src/lib/dates';
import { firstNameOf } from './chat-words';

/** "Videographer", "Photographer & Editor", from what they put on their profile. */
export function memberRoles(p: Participant): string {
  return titleFromRoles([...(p.roles ?? []), ...(p.custom_roles ?? [])]);
}

/** "Videographer · in this group since Thu, Nov 12". */
function memberLine(p: Participant): string {
  const roles = memberRoles(p);
  const since = p.joined_at ? shortDate(p.joined_at) : null;
  if (roles && since) return `${roles} · in this group since ${since}`;
  if (since) return `In this group since ${since}`;
  return roles;
}

export type MemberAction = 'message' | 'profile' | 'admin' | 'remove' | 'report';

/**
 * Tapping somebody in a group's info: message them, their profile, and for
 * an admin, making them one and taking them out of the group. Report or
 * block is for everyone.
 *
 * The choice runs once the sheet has gone: what follows is often an alert or
 * another sheet, which iOS will not show over one still leaving. The page
 * asks before it removes anybody.
 */
export function GroupMemberSheet({
  member,
  iAmAdmin,
  onClose,
  onAction,
}: {
  member: Participant | null;
  iAmAdmin: boolean;
  onClose: () => void;
  onAction: (action: MemberAction, member: Participant) => void;
}) {
  const chosen = useRef<{ action: MemberAction; member: Participant } | null>(null);
  const pick = (action: MemberAction) => {
    if (!member) return;
    chosen.current = { action, member };
    onClose();
  };
  const runChosen = () => {
    const next = chosen.current;
    chosen.current = null;
    if (next) onAction(next.action, next.member);
  };

  const p = member;
  const first = p ? firstNameOf(p.name) : '';
  const line = p ? memberLine(p) : '';

  return (
    <BottomSheet visible={!!member} onClose={onClose} onClosed={runChosen}>
      {p ? (
        <>
          {/* Who it is about, in place of a title. */}
          <View className="px-5 pt-1 pb-3 flex-row items-center gap-3">
            <PersonFace name={p.name} url={p.avatar_url} size={48} />
            <View className="flex-1 min-w-0">
              <Text accessibilityRole="header" className="text-foreground text-heading font-bold" numberOfLines={1}>
                {p.name}
              </Text>
              {line ? (
                <Text className="text-muted-foreground text-meta" numberOfLines={2}>
                  {line}
                </Text>
              ) : null}
            </View>
          </View>

          {!p.blocked_by_me ? (
            <ListRow sheet icon={MessageCircleIcon} title={`Message ${first}`} onPress={() => pick('message')} />
          ) : null}
          {p.handle ? (
            <ListRow sheet icon={UserIcon} title="View profile" onPress={() => pick('profile')} />
          ) : null}
          {iAmAdmin ? (
            p.is_admin ? (
              <ListRow
                sheet
                icon={ShieldOffIcon}
                title="Remove admin"
                note={`${first} stays in the group, without an admin's controls`}
                onPress={() => pick('admin')}
              />
            ) : (
              <ListRow
                sheet
                icon={ShieldIcon}
                title="Make admin"
                note="Can add and remove people, and change the photo"
                onPress={() => pick('admin')}
              />
            )
          ) : null}
          {iAmAdmin ? (
            <ListRow
              sheet
              icon={UserMinusIcon}
              title="Remove from group"
              note={`${first} won't see new messages. The chat says ${first} was removed.`}
              danger
              onPress={() => pick('remove')}
            />
          ) : null}
          <ListRow sheet icon={FlagIcon} title="Report or block" onPress={() => pick('report')} />

          <Button size="lg" tone="quiet" label="Cancel" onPress={onClose} className="mx-5 mt-3 mb-5" />
        </>
      ) : null}
    </BottomSheet>
  );
}
