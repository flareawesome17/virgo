import { ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useChatFilesUsage } from '@/src/hooks/useChatFiles';
import { CARD_GAP, PAGE_MARGIN, usePageBottom } from '@/src/lib/layout';
import { plural } from '@/src/lib/workspaces';
import { EmptyState } from '@/components/EmptyState';
import { FormCard } from '@/components/Form';
import { LoadFailed } from '@/components/LoadFailed';
import { ScreenHeader } from '@/components/ScreenHeader';
import { CardListSkeleton } from '@/components/Skeleton';
import { ChatStorageNote, ChatUsageRow, NOTHING_SENT } from '@/components/chat/files/ChatStorageSection';
import { sizeText } from '@/src/lib/size-text';

/**
 * Sent in chats: every chat holding photos or files you sent from your
 * phone, largest first (the twenty largest). Each opens what you sent there.
 */
export default function SentInChatsScreen() {
  const pageBottom = usePageBottom();
  const { usage, loadFailed, refetch } = useChatFilesUsage();

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScreenHeader
        title="Sent in chats"
        subtitle={usage ? `${sizeText(usage.bytes)} · ${plural(usage.files, 'file')} from your phone` : undefined}
      />
      {!usage ? (
        loadFailed ? (
          <LoadFailed what="what you sent in chats" onRetry={() => void refetch()} />
        ) : (
          <CardListSkeleton />
        )
      ) : usage.chats.length === 0 ? (
        <EmptyState fill {...NOTHING_SENT} />
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN, paddingTop: 8, paddingBottom: pageBottom, gap: CARD_GAP }}
        >
          <FormCard>
            {usage.chats.map((chat, i) => (
              <ChatUsageRow key={chat.conversationId} chat={chat} first={i === 0} />
            ))}
          </FormCard>
          <ChatStorageNote />
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
