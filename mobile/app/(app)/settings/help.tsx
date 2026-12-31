import { View, Text, ScrollView, Pressable, Linking, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useMemo, useState } from 'react';
import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  MailIcon,
  SearchXIcon,
} from 'lucide-react-native';
import { useAuth, useTheme, useUsage } from '@/src/hooks';
import { API_BASE_URL } from '@/src/api';
import { PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import { openHref } from '@/src/lib/navigation';
import { isRemotePushAvailable } from '@/src/lib/notifications';
import { toast } from '@/src/lib/toast';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { FormCard } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { ScreenHeader } from '@/components/ScreenHeader';
import { SearchField } from '@/components/SearchField';
import { SectionHeading } from '@/components/SectionHeading';
import { PALETTES } from '@/theme';

const SUPPORT_EMAIL = 'support@virgo.ph';

interface Article {
  q: string;
  a: string;
  /** Where in the app the answer lives, when there is somewhere to go. */
  route?: string;
  routeLabel?: string;
}

/**
 * Answers to what this app actually does.
 *
 * Written against the real behaviour rather than generic help copy: every
 * claim below is something the app does today, which is what makes it worth
 * having instead of the "Soon" badge that was here before.
 */
const SECTIONS: { title: string; articles: Article[] }[] = [
  {
    title: 'Uploading',
    articles: [
      {
        q: 'Where do my uploads go?',
        a: 'Into the album you picked before choosing files. Photos and videos come from your gallery; audio comes from the file browser, because galleries do not list audio. Everything is stored in the cloud and counts towards your plan.',
      },
      {
        q: 'I uploaded but the album looks empty',
        a: 'Pull down to refresh the album. If storage went up but nothing appears, the files landed without an album — open Settings, Storage, then Not in an album to put them in one.',
        route: '/settings/storage',
        routeLabel: 'Open Storage',
      },
      {
        q: 'Which file types work?',
        a: 'JPEG, PNG, HEIC, WebP, AVIF and GIF for photos; MP4 and MOV for video; MP3, M4A, WAV and AAC for audio.',
      },
    ],
  },
  {
    title: 'Sharing with clients',
    articles: [
      {
        q: 'How do I send an album to a client?',
        a: 'Open the album, tap Client link, tick what the client should see (Photos, Films, Audio), then tap Make link. To send only some of the files, select them and tap Link. The link opens in any browser with no account needed.',
      },
      {
        q: 'Can I take a link back?',
        a: 'Yes. Tap Client link in the album again, then Turn off this link. Anyone opening the old link then sees a page saying the link is no longer available.',
      },
      {
        q: 'Is a client link private?',
        a: 'It is unguessable, but it is public to anyone who has it. Treat it like a key: fine to send to a client, not something to post. Turn it off once a shoot is signed off.',
      },
    ],
  },
  {
    title: 'Collaborators and chat',
    articles: [
      {
        q: 'Why can I only invite connections?',
        a: 'Collaborating means access to your work, so it takes both sides agreeing first. Find someone in Messages, under People, tap Connect, and once they accept you can invite them to a workspace.',
        route: '/(app)/(tabs)/connect?view=people',
        routeLabel: 'Open People',
      },
      {
        q: 'What does a collaborator see?',
        a: 'Only the albums you share with them. You choose which when you invite them, and can change it at any time: open the workspace, tap Members, then their name.',
      },
      {
        q: 'Who can I chat with?',
        a: 'Anyone you are connected with, one to one or in a group. Groups can hold any of your connections, and members can leave without ending the conversation for everyone else.',
        route: '/(app)/(tabs)/connect?view=messages',
        routeLabel: 'Open Messages',
      },
      {
        q: 'What do the ticks on my messages mean?',
        a: 'A clock means it is still sending. One tick means the server has it. Two faint ticks mean it reached their device. Two solid ticks mean they opened the thread. A dashed outline with Not sent under it means it did not go — tap the round button beside it to try again.',
      },
    ],
  },
  {
    title: 'Schedule and reminders',
    articles: [
      {
        q: 'Will a reminder alarm without a connection?',
        a: 'Yes. Reminders are scheduled on the device, so they fire with no network at all. The server also pushes at the due time, which covers you if the app was reinstalled or you use a second device.',
      },
      {
        q: 'My past events disappeared',
        a: 'Events are cleaned up automatically once they have been over long enough. Coming up only shows events whose start time has not passed yet.',
      },
    ],
  },
  {
    title: 'Storage and plans',
    articles: [
      {
        q: 'What counts towards my storage?',
        a: 'Every photo, video and audio file you have uploaded, across all workspaces. The figure comes from what is actually stored, not from anything measured on the phone.',
        route: '/settings/storage',
        routeLabel: 'Open Storage',
      },
      {
        q: 'I hit my album or workspace limit',
        a: 'Album limits are counted per workspace, not in total. Free includes 3 workspaces with up to 10 albums in each. Archived workspaces count towards the limit, so delete one you have finished with to make room.',
        route: '/workspaces/archived',
        routeLabel: 'Archived workspaces',
      },
      {
        q: 'How do I delete everything I have uploaded?',
        a: 'Settings, Storage, then Delete all cloud media at the bottom. It asks you to type DELETE first because it cannot be undone.',
        route: '/settings/storage?focus=delete',
        routeLabel: 'Open Storage',
      },
    ],
  },
];

/**
 * Help.
 *
 * Searchable rather than a long scroll: people arrive here with a specific
 * question, and the answer they need is usually two sections down.
 */
export default function HelpScreen() {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const bottom = usePageBottom();
  const { user } = useAuth();
  const { usage } = useUsage();
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  const version =
    Constants.expoConfig?.version ??
    (Constants as { manifest?: { version?: string } }).manifest?.version ??
    'unknown';

  const sections = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return SECTIONS;
    return SECTIONS.map((s) => ({
      ...s,
      articles: s.articles.filter(
        (a) => a.q.toLowerCase().includes(q) || a.a.toLowerCase().includes(q),
      ),
    })).filter((s) => s.articles.length > 0);
  }, [search]);

  /** What support needs to reproduce a problem, and nothing more. */
  const diagnostics = [
    `Version: ${version}`,
    `Platform: ${Platform.OS} ${Platform.Version}`,
    `Plan: ${usage?.plan ?? 'unknown'}`,
    `Account: ${user?.email ?? 'signed out'}`,
    `API: ${API_BASE_URL}`,
    `Push available: ${isRemotePushAvailable() ? 'yes' : 'no'}`,
  ].join('\n');

  const contact = async () => {
    const subject = encodeURIComponent('Virgo support');
    const body = encodeURIComponent(`\n\n---\n${diagnostics}\n`);
    const url = `mailto:${SUPPORT_EMAIL}?subject=${subject}&body=${body}`;
    // Opened directly, not asked about first: on Android 11 and later
    // canOpenURL answers no for mailto unless the app declares it in its
    // manifest, which this one does not — so everyone with a mail app was told
    // they had none. openURL rejects when there really is nothing to open it.
    try {
      await Linking.openURL(url);
    } catch {
      // A device with no mail app should still be able to reach support.
      await Clipboard.setStringAsync(`${SUPPORT_EMAIL}\n\n${diagnostics}`);
      toast({
        text: 'No mail app found. The support address and your device details were copied instead.',
        icon: 'none',
      });
    }
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScreenHeader title="Help center" subtitle="How Virgo works, and how to reach us" />
      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: PAGE_MARGIN,
          paddingTop: 12,
          paddingBottom: bottom,
          gap: SECTION_GAP,
        }}
        keyboardShouldPersistTaps="handled"
      >
        <SearchField value={search} onChangeText={setSearch} placeholder="Search help" />

        {sections.length === 0 ? (
          <EmptyState
            icon={SearchXIcon}
            title="Nothing found"
            body="Try a different word, or email us and we will answer directly."
          />
        ) : (
          sections.map((section) => (
            <View key={section.title} className="gap-2">
              <SectionHeading>{section.title}</SectionHeading>
              <FormCard>
                {section.articles.map((article, i) => {
                  const expanded = open === article.q;
                  const Chevron = expanded ? ChevronDownIcon : ChevronRightIcon;
                  return (
                    <View key={article.q} className={i > 0 ? 'border-t border-border/40' : ''}>
                      {/* ListRow's look. Its own because it opens where it is:
                          a screen reader is told which way it stands. */}
                      <Pressable
                        onPress={() => setOpen(expanded ? null : article.q)}
                        accessibilityRole="button"
                        accessibilityState={{ expanded }}
                        className="min-h-[52px] px-4 py-2.5 flex-row items-center gap-3 active:opacity-60"
                      >
                        <Text className="text-foreground text-body font-semibold flex-1">
                          {article.q}
                        </Text>
                        <Chevron size={16} color={palette.mutedForeground} />
                      </Pressable>
                      {expanded && (
                        <View className="px-4 pb-4 gap-3">
                          <Text className="text-secondary-foreground text-body">{article.a}</Text>
                          {article.route && (
                            <Button
                              tone="quiet"
                              label={article.routeLabel ?? 'Open'}
                              onPress={() => openHref(article.route!)}
                              className="self-start"
                            />
                          )}
                        </View>
                      )}
                    </View>
                  );
                })}
              </FormCard>
            </View>
          ))
        )}

        {/* Contact */}
        <View className="gap-2">
          <SectionHeading>Still stuck</SectionHeading>
          <FormCard>
            <ListRow
              first
              icon={MailIcon}
              title="Email support"
              note={`${SUPPORT_EMAIL} — your device details are attached`}
              onPress={() => void contact()}
            />
            <ListRow
              icon={CopyIcon}
              title="Copy device details"
              note={`Version ${version} · ${Platform.OS}`}
              arrow={false}
              onPress={async () => {
                await Clipboard.setStringAsync(diagnostics);
                toast('Device details copied');
              }}
            />
          </FormCard>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
