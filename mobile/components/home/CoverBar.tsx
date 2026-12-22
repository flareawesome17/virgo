import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { BellIcon, MessageCircleIcon, PlusIcon, type LucideIcon } from 'lucide-react-native';
import { tapToCreate, useConnectAlerts } from '@/components/AppTopBar';
import { CreateSheet } from '@/components/CreateSheet';
import { PersonFace } from '@/components/PersonFace';
import { useMe } from '@/components/feed/parts';
import { useAuth, usePromoOffers, useUnreadNotifications } from '@/src/hooks';

/** Dark enough that a white icon clears 3:1 on it over a white dress. */
const GLASS = 'rgba(20, 16, 14, 0.46)';

/**
 * The top bar as it sits on the cover: your photo, then what every tab's bar
 * has — +, messages, the bell — on glass, since what is behind them is a
 * photograph.
 */
export function CoverBar() {
  const connect = useConnectAlerts();
  const { count: unread } = useUnreadNotifications();
  const [creating, setCreating] = useState(false);

  return (
    <View className="flex-row items-center pl-4 pr-3">
      <YouButton size={40} ring="#FFFFFF" />
      <View className="flex-1" />
      <View className="flex-row gap-2">
        <GlassButton
          icon={PlusIcon}
          strokeWidth={2.5}
          label="Create"
          hint="Post a showcase or a job, or make a workspace, album, event or reminder"
          onPress={() => {
            tapToCreate();
            setCreating(true);
          }}
        />
        <GlassButton
          icon={MessageCircleIcon}
          count={connect.count}
          label={connect.label}
          onPress={() => router.navigate(connect.href)}
        />
        <GlassButton
          icon={BellIcon}
          count={unread}
          label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
          onPress={() => router.push('/notifications')}
        />
      </View>
      <CreateSheet visible={creating} onClose={() => setCreating(false)} />
    </View>
  );
}

/** Your photo, which opens your page. A dot while an offer waits in Settings. */
export function YouButton({ size, ring }: { size: number; ring?: string }) {
  const { user } = useAuth();
  const me = useMe();
  const { offers } = usePromoOffers(!!user?.id);
  return (
    <Pressable
      onPress={() => router.push('/you')}
      accessibilityRole="button"
      accessibilityLabel={
        offers.length > 0 ? 'You: your profile and settings. An offer is waiting' : 'You: your profile and settings'
      }
      hitSlop={6}
      className="active:opacity-60"
    >
      {/* Its own ground: a letter on a tint vanishes over a photograph. */}
      <View
        className="rounded-full bg-card"
        style={ring ? { borderWidth: 2, borderColor: ring } : undefined}
      >
        <PersonFace name={me.name} url={me.avatarUrl} size={ring ? size - 4 : size} />
      </View>
      {offers.length > 0 ? (
        <View className="absolute -right-0.5 -top-0.5 w-3 h-3 rounded-full bg-action border-2 border-card" />
      ) : null}
    </Pressable>
  );
}

/** A round button over the photograph. */
export function GlassButton({
  icon: Icon,
  label,
  hint,
  count = 0,
  strokeWidth = 2,
  onPress,
  disabled,
}: {
  icon: LucideIcon;
  label: string;
  hint?: string;
  count?: number;
  strokeWidth?: number;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      className="w-11 h-11 rounded-full items-center justify-center active:opacity-60"
      style={{ backgroundColor: GLASS }}
    >
      <Icon size={21} color="#FFFFFF" strokeWidth={strokeWidth} />
      {count > 0 ? (
        <View className="absolute -right-[3px] -top-[3px] min-w-[18px] min-h-[18px] px-[5px] rounded-full bg-action items-center justify-center">
          <Text maxFontSizeMultiplier={1.2} className="text-action-foreground text-eyebrow font-bold">
            {count > 99 ? '99+' : count}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}
