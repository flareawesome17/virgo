import { useCallback, useMemo, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import {
  CircleAlertIcon,
  EyeIcon,
  EyeOffIcon,
  FlagIcon,
  LifeBuoyIcon,
  LinkIcon,
  MessageCircleIcon,
  MessageCircleOffIcon,
  PencilIcon,
  Share2Icon,
  ShareIcon,
  Trash2Icon,
  UserIcon,
  UsersIcon,
} from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { Button } from '@/components/Button';
import { CommentsSheet } from '@/components/CommentsSheet';
import { useConfirm } from '@/components/ConfirmSheet';
import { FormNotice } from '@/components/Form';
import { useKeepFlow } from '@/components/KeepFlow';
import { ListRow } from '@/components/ListRow';
import { ShowcaseReportSheet } from '@/components/WorkReportSheets';
import type { ShowcaseCardActions } from '@/components/ShowcaseCard';
import {
  NOT_SHAREABLE,
  PostShareSheet,
  PostThumb,
  copyShowcaseLink,
} from '@/components/showcase/PostSheets';
import { useAuth, useShowcaseActions } from '@/src/hooks';
import { makerOf, showcaseStatus, type Comment, type FeedItem } from '@/src/api';
import { isShareable, shareShowcase } from '@/src/lib/showcase-share';
import { toast, toastError } from '@/src/lib/toast';

const ShareGlyph = Platform.OS === 'ios' ? ShareIcon : Share2Icon;

/**
 * Everything a screen of showcase cards draws once for all of them: the ⋯
 * options, the comments, keeping, sharing, reporting, and the questions asked
 * before a post is deleted or made private.
 *
 * Returns the actions to hand every card and the sheets to render. The actions
 * are made once and read the latest of everything through a ref, so a
 * memoised card is never re-rendered because a mutation somewhere changed
 * state.
 *
 * `leave` is for a host that is itself a sheet: given what to do next, it
 * closes and then does it. Without one, leaving is a push.
 */
export function useShowcaseCardHost(
  opts: {
    leave?: (then: () => void) => void;
    /** After a post went, for a host that showed only that one: its owner deleted it, or was blocked. */
    onRemoved?: (id: string) => void;
  } = {},
) {
  const { user } = useAuth();
  const keepFlow = useKeepFlow();
  const { update, setPublished, remove } = useShowcaseActions();
  const question = useConfirm();
  const [commentsFor, setCommentsFor] = useState<{
    item: FeedItem;
    replyTo?: Comment;
    write?: boolean;
  } | null>(null);
  const [optionsFor, setOptionsFor] = useState<{ item: FeedItem; mine: boolean } | null>(null);
  const [shareFor, setShareFor] = useState<{ item: FeedItem; mine: boolean } | null>(null);
  const [reporting, setReporting] = useState<FeedItem | null>(null);

  const live = useRef({ opts, keepFlow, update, setPublished, remove });
  live.current = { opts, keepFlow, update, setPublished, remove };

  const go = useCallback((href: Href) => {
    const leave = live.current.opts.leave;
    if (leave) leave(() => router.push(href));
    else router.push(href);
  }, []);

  /*
   * A link, only for a post that has one. Somebody else's never offers Share
   * without one; your own does, and the sheet says what would give it one — a
   * link to a private post is a page that says "not found" to everyone you
   * send it to.
   */
  const share = useCallback((item: FeedItem, mine: boolean) => {
    if (isShareable(item) || mine) setShareFor({ item, mine });
  }, []);

  const actions = useMemo<ShowcaseCardActions>(
    () => ({
      comments: (item, how) => setCommentsFor({ item, ...how }),
      options: (item, mine) => setOptionsFor({ item, mine }),
      keep: (item) => void live.current.keepFlow.onKeep(item),
      chooseShelf: (item) => live.current.keepFlow.choose(item),
      share,
      go,
    }),
    [share, go],
  );

  /*
   * A change to who sees a post, or to its comments, shows nowhere on the card
   * for most of them, so each says in a toast how the post stands now.
   *
   * mutateAsync throughout: a per-call callback is dropped if the host has gone
   * by the time the answer lands, and a failure would vanish with it.
   */
  const settle = (change: () => Promise<unknown>, done: string) => {
    const run = (): Promise<void> =>
      change().then(
        () => toast(done),
        (error: unknown) => toastError('Couldn’t change that', error, () => void run()),
      );
    return run();
  };

  /*
   * Public is public: out for everyone, not only connections. A post shown to
   * connections only is widened as well as put back up, because that is what
   * the word on the button says it will do.
   */
  const makePublic = (item: FeedItem) =>
    settle(async () => {
      if (item.visibility !== 'public') {
        await live.current.update.mutateAsync({ id: item.id, body: { visibility: 'public' } });
      }
      if (showcaseStatus(item) !== 'live') {
        await live.current.setPublished.mutateAsync({ id: item.id, published: true });
      }
    }, 'Everyone can see this post now.');

  /** The other way from makePublic: still posted, but to connections only. */
  const showToConnections = (item: FeedItem) =>
    settle(
      () => live.current.update.mutateAsync({ id: item.id, body: { visibility: 'connections' } }),
      'Only your connections can see this post now.',
    );

  const setComments = (item: FeedItem, allowComments: boolean) =>
    settle(
      () => live.current.update.mutateAsync({ id: item.id, body: { allowComments } }),
      allowComments ? 'Comments are on for this post.' : 'Comments are off for this post.',
    );

  const askPrivate = (item: FeedItem) =>
    question.ask({
      title: 'Make this private?',
      message:
        'Only you will see it. It leaves the feed and your profile until you make it public again.',
      confirmLabel: 'Make private',
      busyLabel: 'Saving…',
      tone: 'main',
      onConfirm: () => live.current.setPublished.mutateAsync({ id: item.id, published: false }),
      onDone: () => toast('Only you can see this post now.'),
    });

  const askDelete = (item: FeedItem) => {
    const kept = item.keptCount ?? 0;
    question.ask({
      title: 'Delete this post?',
      message:
        kept > 0
          ? `It goes from the feed, your profile and the ${
              kept === 1 ? 'shelf' : `${kept} shelves`
            } it is kept on. Your album files stay where they are.`
          : 'It goes from the feed and your profile. Your album files stay where they are.',
      confirmLabel: 'Delete post',
      onConfirm: () => live.current.remove.mutateAsync(item.id),
      onDone: () => live.current.opts.onRemoved?.(item.id),
    });
  };

  // What was chosen runs once the sheet has gone: iOS will not present an
  // alert, the share sheet or another sheet over one that is still leaving.
  // One slot for all of this host's sheets, since only one is up at a time.
  const chosen = useRef<(() => void) | null>(null);
  const runChosen = () => {
    const run = chosen.current;
    chosen.current = null;
    run?.();
  };
  const pick = (run: () => void) => {
    chosen.current = run;
    setOptionsFor(null);
  };

  const options = optionsFor ? (
    <OptionRows
      item={optionsFor.item}
      mine={optionsFor.mine}
      onShare={() => pick(() => share(optionsFor.item, optionsFor.mine))}
      onEdit={() =>
        pick(() => go({ pathname: '/showcase/new', params: { edit: optionsFor.item.id } }))
      }
      onPrivate={() => pick(() => askPrivate(optionsFor.item))}
      onPublic={() => pick(() => void makePublic(optionsFor.item))}
      onConnections={() => pick(() => void showToConnections(optionsFor.item))}
      onComments={(allow) => pick(() => void setComments(optionsFor.item, allow))}
      onDelete={() => pick(() => askDelete(optionsFor.item))}
      onSupport={() => pick(() => go('/support'))}
      onProfile={() => {
        const handle = makerOf(optionsFor.item).handle;
        if (handle) pick(() => go(`/u/${handle}`));
      }}
      onReport={() => pick(() => setReporting(optionsFor.item))}
      onCopied={() => pick(() => toast('Link copied'))}
      onCancel={() => setOptionsFor(null)}
    />
  ) : null;

  const element = (
    <>
      <BottomSheet
        visible={optionsFor !== null}
        onClose={() => setOptionsFor(null)}
        onClosed={runChosen}
      >
        {options ?? <View />}
      </BottomSheet>
      <PostShareSheet
        target={shareFor}
        onMore={(item) => {
          chosen.current = () => void shareShowcase(item, makerOf(item).displayName);
          setShareFor(null);
        }}
        onMakePublic={(item) => {
          chosen.current = () => void makePublic(item);
          setShareFor(null);
        }}
        onClose={() => setShareFor(null)}
        onClosed={runChosen}
      />
      {question.element}
      <CommentsSheet
        showcaseId={commentsFor?.item.id ?? null}
        isOwner={Boolean(commentsFor && user && commentsFor.item.userId === user.id)}
        makerId={commentsFor?.item.userId}
        total={commentsFor?.item.commentCount}
        replyTo={commentsFor?.replyTo}
        write={commentsFor?.write}
        onClose={() => setCommentsFor(null)}
        onOpenProfile={(handle) => go(`/u/${handle}`)}
      />
      {keepFlow.element}
      <ShowcaseReportSheet
        post={reporting}
        onClose={() => setReporting(null)}
        // Their posts leave with them, this one included.
        onBlocked={(item) => live.current.opts.onRemoved?.(item.id)}
      />
    </>
  );

  return {
    actions,
    element,
    /** For a screen that offers "Make public" outside the sheet. */
    makePublic,
    publishing: setPublished.isPending || update.isPending,
  };
}

/** Who can see a post of your own, as the line under its title says it. */
function audience(item: FeedItem): string {
  if (showcaseStatus(item) !== 'live') return 'only you can see it';
  return item.visibility === 'public' ? 'everyone can see it' : 'your connections can see it';
}

/**
 * The ⋯ sheet.
 *
 * It opens with the post it is about, since a sheet over a feed of many
 * otherwise leaves you to remember which ⋯ you pressed.
 *
 * Your own post: share it, edit it, narrow or widen who sees it, turn its
 * comments off or on, delete it. A post Virgo took down can only be deleted or
 * asked about — publishing it again would change nothing while the moderation
 * flag hides it.
 *
 * Somebody else's: share it, copy its link, go to whoever made it, report it.
 * Reporting lives here rather than as a flag on every card: reporting is rare,
 * and a flag beside somebody's name read as an accusation.
 */
function OptionRows({
  item,
  mine,
  onShare,
  onEdit,
  onPrivate,
  onPublic,
  onConnections,
  onComments,
  onDelete,
  onSupport,
  onProfile,
  onReport,
  onCopied,
  onCancel,
}: {
  item: FeedItem;
  mine: boolean;
  onShare: () => void;
  onEdit: () => void;
  onPrivate: () => void;
  onPublic: () => void;
  onConnections: () => void;
  /** With what comments should be from now on: allowed, or not. */
  onComments: (allow: boolean) => void;
  onDelete: () => void;
  onSupport: () => void;
  onProfile: () => void;
  onReport: () => void;
  /** The link is on the clipboard: the sheet goes, and a toast says so. */
  onCopied: () => void;
  onCancel: () => void;
}) {
  const status = mine ? showcaseStatus(item) : 'live';
  const shareable = isShareable(item);
  const maker = makerOf(item);
  const firstName = maker.displayName.trim().split(/\s+/)[0] || maker.displayName;
  // Live and public: the one state with every choice on offer.
  const out = status === 'live' && item.visibility === 'public';

  const copy = async () => {
    if (await copyShowcaseLink(item.id)) onCopied();
  };

  return (
    <View className="pb-3">
      {mine && status === 'removed' ? (
        <View className="px-5 pt-1 pb-3">
          <FormNotice
            tone="error"
            icon={CircleAlertIcon}
            title="Virgo took this down"
            body="It was reported and reviewed, and only you can see it now. If you think that was a mistake, tell us."
          />
        </View>
      ) : (
        // SheetHeader's place and type, with the post's picture before it.
        <View className="px-5 pt-1 pb-3 flex-row items-center gap-3">
          <PostThumb item={item} size={48} />
          <View className="flex-1 min-w-0">
            <Text
              accessibilityRole="header"
              className="text-foreground text-heading font-bold"
              numberOfLines={1}
            >
              {item.title?.trim() || 'Post'}
            </Text>
            <Text className="text-muted-foreground text-meta" numberOfLines={1}>
              {mine ? `Your post · ${audience(item)}` : `by ${maker.displayName}`}
            </Text>
          </View>
        </View>
      )}

      {mine && status === 'removed' ? (
        <>
          <ListRow sheet icon={LifeBuoyIcon} title="Contact support" arrow onPress={onSupport} />
          <ListRow
            sheet
            icon={ShareGlyph}
            title="Share"
            note="A post that was taken down has no link"
            disabled
            onPress={onShare}
          />
          <ListRow sheet icon={Trash2Icon} title="Delete" danger onPress={onDelete} />
        </>
      ) : mine ? (
        <>
          {shareable ? (
            <ListRow sheet icon={ShareGlyph} title="Share" onPress={onShare} />
          ) : (
            <ListRow sheet icon={ShareGlyph} title="Share" note={NOT_SHAREABLE} disabled onPress={onShare} />
          )}
          <ListRow
            sheet
            icon={PencilIcon}
            title="Edit"
            note={out ? 'The words, the tags and who sees it' : undefined}
            onPress={onEdit}
          />
          {out ? (
            <ListRow
              sheet
              icon={UsersIcon}
              title="Show to connections only"
              note="It leaves the public feed and loses its link"
              onPress={onConnections}
            />
          ) : null}
          {status === 'live' && item.visibility !== 'public' ? (
            <ListRow
              sheet
              icon={EyeIcon}
              title="Make public"
              note="It is shown to your connections only. Public is everyone on Virgo, and anyone with the link."
              onPress={onPublic}
            />
          ) : null}
          {status === 'live' ? (
            <ListRow
              sheet
              icon={EyeOffIcon}
              title="Make private"
              note={out ? 'Only you will see it, until you post it again' : 'Only you will see it.'}
              onPress={onPrivate}
            />
          ) : status === 'draft' || status === 'down' ? (
            <ListRow
              sheet
              icon={EyeIcon}
              title="Make public"
              note="Into the feed and onto your profile."
              onPress={onPublic}
            />
          ) : null}
          {out ? (
            <ListRow
              sheet
              icon={item.allowComments ? MessageCircleOffIcon : MessageCircleIcon}
              title={item.allowComments ? 'Turn off comments' : 'Turn on comments'}
              note="Nothing said is deleted"
              onPress={() => onComments(!item.allowComments)}
            />
          ) : null}
          <ListRow sheet icon={Trash2Icon} title="Delete" danger onPress={onDelete} />
        </>
      ) : (
        <>
          {shareable ? (
            <>
              <ListRow sheet icon={ShareGlyph} title="Share" onPress={onShare} />
              <ListRow sheet icon={LinkIcon} title="Copy the link" onPress={() => void copy()} />
            </>
          ) : null}
          {maker.handle ? (
            <ListRow sheet icon={UserIcon} title={`View ${firstName}'s profile`} onPress={onProfile} />
          ) : null}
          <ListRow
            sheet
            icon={FlagIcon}
            title="Report"
            note="Somebody at Virgo reads every report"
            danger
            onPress={onReport}
          />
        </>
      )}

      <Button tone="quiet" label="Cancel" onPress={onCancel} className="mx-5 mt-2" />
    </View>
  );
}
