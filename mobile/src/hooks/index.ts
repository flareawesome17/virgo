/**
 * Hooks
 *
 * Data hooks wrap the typed endpoint modules in `src/api` with React Query.
 * Screens should use these rather than calling the API modules directly.
 */

export { useAuth, AuthError, authKeys, type User } from '@/src/hooks/useAuth'
export { useOffline } from '@/src/hooks/useOffline'
export { useTheme } from '@/src/providers/ThemeProvider'

// ─── Resource hooks ──────────────────────────────────────────────────────────

export {
  useWorkspaces,
  useWorkspace,
  useCreateWorkspace,
  useUpdateWorkspace,
  useDeleteWorkspace,
  useWorkspaceMembers,
  useWorkspaceActivity,
  useLeaveWorkspace,
  useDeletedWorkspaces,
  useRestoreWorkspace,
} from '@/src/hooks/useWorkspaces'
export { useDeleteProof, type DeleteProofForm } from '@/src/hooks/useDeleteProof'

export {
  useAlbums,
  useInfiniteAlbums,
  useAlbum,
  useAlbumCover,
  useCreateAlbum,
  useUpdateAlbum,
  useDeleteAlbum,
  useDeletedAlbums,
  useRestoreAlbum,
} from '@/src/hooks/useAlbums'

export {
  useScheduleEvents,
  useScheduleEventRange,
  useScheduleEvent,
  useCreateScheduleEvent,
  useUpdateScheduleEvent,
  useDeleteScheduleEvent,
  useEventInvitations,
  useEventAttendees,
  useEventSunset,
  useInviteToEvent,
  useUninviteFromEvent,
  useRespondToEventInvitation,
} from '@/src/hooks/useScheduleEvents'

export {
  useCollaborators,
  useCollaborator,
  useCreateCollaborator,
  useUpdateCollaborator,
  useDeleteCollaborator,
} from '@/src/hooks/useCollaborators'
export {
  useCollaboratorInvitations,
  useRespondToInvitation,
  useSetCollaboratorAlbums,
  useCollaboratorAlbums,
  useResendInvitation,
} from '@/src/hooks/useCollaborators'

export {
  useReminders,
  useReminder,
  useCreateReminder,
  useUpdateReminder,
  useDeleteReminder,
} from '@/src/hooks/useReminders'
export { useServerVersion } from '@/src/hooks/useVersion';
export {
  useTwoFactorStatus,
  useBeginTwoFactorSetup,
  useConfirmTwoFactorSetup,
  useResendTwoFactorCode,
  useBeginTwoFactorSecurityAction,
  useDisableTwoFactor,
  useRegenerateTwoFactorRecoveryCodes,
} from '@/src/hooks/useTwoFactor';

export {
  useFriends,
  useFriendPresence,
  useIncomingFriendRequests,
  useFriend,
  useCreateFriend,
  useUpdateFriend,
  useDeleteFriend,
  useSendFriendRequest,
  useRespondToFriendRequest,
  usePeopleSearch,
  useAllConnections,
  usePeopleUnseen,
  useMarkPeopleSeen,
} from '@/src/hooks/useFriends'

export {
  useBlocks,
  useBlockPerson,
  useUnblock,
  useReportPerson,
} from '@/src/hooks/useBlocks'

export {
  useSessions,
  useSignOutSession,
  useSignOutOtherSessions,
} from '@/src/hooks/useSessions'

export { useUpload, useDeleteUpload, type UploadInput } from '@/src/hooks/useUpload'
export { useUsage, usePlans, usageQueryKey, plansQueryKey } from '@/src/hooks/useUsage'
export { useAlbumFiles, dropAlbumFiles, albumFilesQueryKey, kindOf, fileNameFromKey, fileDate, type MediaKind, type AlbumFilesFilter } from '@/src/hooks/useAlbumFiles'

export {
  useAlbumSections,
  useCreateSection,
  useRenameSection,
  useReorderSections,
  useDeleteSection,
  useAssignSection,
} from '@/src/hooks/useAlbumSections'
export { useSelection, useDeleteFiles } from '@/src/hooks/useMediaSelection'

export {
  useStorageBreakdown,
  useUnassignedFiles,
  useAttachToAlbum,
  useWipeStorage,
  storageBreakdownKey,
  unassignedFilesKey,
} from '@/src/hooks/useStorageAdmin'

export { useReminderNotifications, usePushRegistration } from '@/src/hooks/useReminderNotifications'

export { usePlanLimits } from '@/src/hooks/usePlanLimits'

export {
  useConversations,
  useConversation,
  useMuteConversation,
  useRenameConversation,
  useAddConversationMember,
  useDeleteConversation,
  useUnreadCount,
  useThread,
  useParticipants,
  useSendMessage,
  useDeleteMessage,
  useOpenDirectChat,
  useCreateGroupChat,
  useMarkThreadRead,
  useLeaveConversation,
  useMessageAlerts,
  setOpenConversation,
  getOpenConversation,
  chatKeys,
  reportableMessageIds,
} from '@/src/hooks/useChat'

export { useNotificationRouting } from '@/src/hooks/useNotificationRouting'
export { useRealtime } from '@/src/hooks/useRealtime'
export { useRoles } from '@/src/hooks/useRoles'

export {
  useLocationSharing,
  useSetNearbyHidden,
  useShareLocation,
  useStopSharingLocation,
  useNearbyPeople,
  useNearbyRoleCounts,
} from '@/src/hooks/useNearby'

export {
  useBilling,
  useSubscribe,
  useCancelSubscription,
  useRefreshBilling,
  useSettlePendingCheckout,
} from '@/src/hooks/useBilling'

export {
  useHireEnquiries,
  useSendEnquiry,
  useAnswerEnquiry,
} from '@/src/hooks/useHire'

export {
  useProfileSettings,
  usePublicProfile,
  useProfilePage,
  useSetHandle,
  useSetPublished,
  useSetCover,
  useRemoveCover,
  useUpdateProfileFlags,
  usePortfolio,
  usePortfolioActions,
} from '@/src/hooks/useProfile'

export {
  useJobs,
  useJob,
  useMyJobs,
  useApplicants,
  useMyApplications,
  useCreateJob,
  usePendingApplicants,
  useUpdateJob,
  useSetJobStatus,
  useDeleteJob,
  useApplyToJob,
  useRespondToApplication,
  useWithdrawApplication,
  useReportJob,
  useUnseenJobs,
  useMarkJobsSeen,
} from '@/src/hooks/useJobs'

export {
  useNotifications,
  useNotificationFeed,
  useNotification,
  useUnreadNotifications,
  useMarkNotificationsRead,
  useMarkNotificationsUnread,
  useDeleteNotifications,
  useNotificationSettings,
  useUpdateNotificationSetting,
  type NotificationFilter,
} from './useNotifications';

export {
  useSupportTickets,
  useSupportThread,
  useOpenTicket,
  useRateTicket,
  useReplyToTicket,
} from './useSupport';

export {
  useBookings,
  useBooking,
  useUpdateBooking,
  useConfirmBooking,
  useCancelBooking,
} from './useBookings';

export {
  useMoneyEntries,
  useMoneyEntry,
  useMoneySummary,
  useCreateMoneyEntry,
  useUpdateMoneyEntry,
  useDeleteMoneyEntry,
  useMoneyExport,
  useMoneySuggestions,
  useMoneyForBooking,
  useDismissMoneySuggestion,
  useMoneyPackages,
  useMoneyPackage,
  useCreateMoneyPackage,
  useUpdateMoneyPackage,
  useDeleteMoneyPackage,
  useShareMoneyPackage,
  useUnshareMoneyPackage,
  useMoneyPayMethods,
  useCreateMoneyPayMethod,
  useUpdateMoneyPayMethod,
  useDeleteMoneyPayMethod,
  useMakeMainMoneyPayMethod,
  useMoneyInsights,
  useMoneyTax,
  useMark2307,
  useMoneyRecurring,
  useRepeatMoneyEntry,
  useMoneySavings,
  useMoneySaving,
  useCreateMoneySaving,
  useUpdateMoneySaving,
  useDeleteMoneySaving,
  useMoveMoneySaving,
  useDeleteMoneySavingMove,
  useUpdateMoneySavingMove,
  useUpdateMoneyRecurring,
  useStopMoneyRecurring,
} from './useMoney';

export {
  usePromoOffers,
  useReferralCode,
  useClaimPromo,
  useRedeemReferral,
} from './usePromos';
export {
  useFeed,
  useFeedCircles,
  useFeedSeen,
  useMyShowcases,
  useShowcase,
  useShowcaseActions,
  useShelves,
  useShelfEntries,
  useAllKept,
  useShelfActions,
  useProfileWork,
  useProfileTaste,
  useLike,
  useComments,
  useCommentActions,
  useCommentLike,
} from './useShowcases';
export { useYearWrap, useYearPicture, useShareYear, yearWrapQueryKey } from './useYearWrap';
