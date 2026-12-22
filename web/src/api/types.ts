/**
 * Row shapes returned by the API.
 *
 * Snake_case is deliberate: it mirrors the Postgres columns exactly, so screens
 * carried over from the previous backend keep referring to `accent_color`, `workspace_id`
 * and friends without a rename pass.
 */

export interface ListResponse<T> {
  data: T[];
  total: number;
}

/** Someone in a workspace, as a card or a header draws them. */
export interface WorkspacePerson {
  user_id: string;
  name: string;
  avatar_url: string | null;
  /** 'owner', or their role as a collaborator. */
  role: CollaboratorRole;
}

/**
 * A workspace as the person asking sees it.
 *
 * Everything after `updated_at` is derived per viewer: a member counts only
 * the albums they were given, and sees no storage figure or invitations.
 */
export interface Workspace {
  id: string;
  user_id: string;
  name: string;
  description: string | null;
  accent_color: string;
  /** Null while in use. */
  archived_at: string | null;
  /** The album whose cover stands for it, if one was chosen. */
  cover_album_id: string | null;
  created_at: string;
  updated_at: string;
  is_owner: boolean;
  /** 'owner', or the viewer's role as a collaborator. */
  my_role: CollaboratorRole;
  owner: { id: string; name: string; avatar_url: string | null };
  /** Albums the viewer can open. */
  album_count: number;
  /** Every album in it, whoever can open them — what the plan's per-workspace limit counts. */
  album_total: number;
  /** Files in the albums the viewer can open. */
  media_count: number;
  /** Of those, the ones added in the last seven days. */
  files_this_week: number;
  /** The owner's figure; null for a member. */
  storage_bytes: number | null;
  /** Accepted collaborators, not counting the owner. */
  collaborator_count: number;
  /** Everyone in it, owner included. */
  member_count: number;
  /** Invitations not yet answered. Always 0 for a member. */
  pending_count: number;
  /** Up to five of the people here besides the viewer, the owner first. */
  people: WorkspacePerson[];
  /** The newest thing the viewer could see happen here, or the last edit. */
  last_activity_at: string;
}

/** A workspace in its owner's Recently deleted. */
export interface DeletedWorkspace extends Workspace {
  deleted_at: string;
  /** When it is deleted for good: 30 days after it was deleted. */
  purge_at: string;
}

/**
 * What deleting a workspace or an album has to carry: the password, or, with
 * two-factor on, the challenge from `beginTwoFactorSecurityAction(…, 'delete')`
 * and the code that was emailed for it. useDeleteProof asks for whichever.
 */
export type DeleteProof = { password: string } | { challengeToken: string; code: string };

/**
 * Apple asked again on an iPhone, in place of the password of an account that
 * signs in with Apple: an account Apple made has a password nobody was told.
 * Deleting sends `authorizationCode` too, which lets the server end the Apple
 * sign-in along with the account, as Apple requires.
 */
export interface AppleConfirmation {
  identityToken: string;
  /** The one-time value in the clear. Apple was given only its SHA-256. */
  nonce: string;
  authorizationCode?: string;
}

export type AlbumStatus = 'draft' | 'review' | 'delivered';

export interface Album {
  id: string;
  user_id: string;
  workspace_id: string;
  name: string;
  description: string | null;
  /** What to draw: the chosen photograph, an uploaded cover, or the newest image. */
  cover_url: string | null;
  /** The photograph in the album chosen as its cover, if one was. */
  cover_key?: string | null;
  item_count: number;
  /** What it holds by kind. Absent from an API older than the album list redesign. */
  counts?: { image: number; video: number; audio: number };
  /** Bytes its files take up, whoever uploaded them. Absent from an API that predates it. */
  size_bytes?: number;
  /** Members of its workspace who can open it; 0 is private. Absent before the workspaces redesign. */
  shared_with?: number;
  /** Unanswered invitations that would give it. */
  offered_to?: number;
  /** What the reader can do with it: 'owner', their grant, or null. */
  my_access?: 'owner' | 'view' | 'download' | 'upload' | 'manage' | null;
  status: AlbumStatus;
  retention_days: number | null;
  /**
   * The last day the files are kept, YYYY-MM-DD, when the album keeps them
   * until a date rather than for a number of days. Optional: albums saved on
   * a device before the field existed have none.
   */
  retention_until?: string | null;
  created_at: string;
  updated_at: string;
}

/** An album in Recently deleted, as its card draws it. */
export interface DeletedAlbum extends Album {
  deleted_at: string;
  /** Its workspace's name, since the card is not inside one. */
  workspace_name: string;
  /** When it and its files are deleted for good: 30 days after it was deleted. */
  purge_at: string;
}

/**
 * `other` carries its name in `event_type_other` rather than here, so the set
 * stays closed and colours, icons and filters can keep keying off it.
 */
export type EventType =
  | 'event'
  | 'editing'
  | 'review'
  | 'delivery'
  | 'meeting'
  | 'other';

export interface ScheduleEvent {
  id: string;
  user_id: string;
  workspace_id: string | null;
  title: string;
  description: string | null;
  event_date: string;
  event_time: string | null;
  event_type: EventType;
  /** What the user called it. Set only when `event_type` is `other`. */
  event_type_other: string | null;
  /**
   * Where it happens, as typed.
   *
   * Canonicalised server-side to a known city when we recognise one, kept
   * verbatim otherwise — so "Shangri-La Mactan" survives, it just cannot be
   * measured from. `isKnownLocation` in lib/ph-locations tells the two apart.
   */
  location: string | null;
  created_at: string;
  /**
   * False when you are attending somebody else's event.
   *
   * Optional because only the read paths return it — a freshly created event
   * comes back from the insert, which has nobody else's invitation to consider.
   */
  is_owner?: boolean;
  /** Whose event it is, on a single read. For a guest to see who organised it. */
  organiser_name?: string | null;
  organiser_avatar_url?: string | null;
}

export type AttendeeStatus = 'pending' | 'accepted' | 'declined';

/** Somebody invited to an event, and what they said. */
export interface EventAttendee {
  id: string;
  event_id: string;
  user_id: string;
  name: string;
  avatar_url: string | null;
  status: AttendeeStatus;
  responded_at: string | null;
  invited_by: string;
}

/** An invitation addressed to you, with enough of the event to decide. */
export interface EventInvitation {
  id: string;
  event_id: string;
  status: AttendeeStatus;
  title: string;
  description: string | null;
  event_date: string;
  event_time: string | null;
  event_type: EventType;
  event_type_other: string | null;
  location: string | null;
  inviter_name: string;
  /** Guests who said yes (not counting the organiser); older servers leave it out. */
  going_count?: number;
  /** The first few of them, in the order they said yes. */
  going?: { name: string; avatar_url: string | null }[];
  created_at: string;
}

export type CollaboratorRole =
  | 'owner'
  | 'photographer'
  | 'editor'
  | 'reviewer'
  | 'client';

export interface Collaborator {
  id: string;
  user_id: string;
  /** The account this collaborator is. Null on rows predating real friendships. */
  collaborator_user_id: string | null;
  workspace_id: string;
  name: string;
  avatar_url: string | null;
  role: CollaboratorRole;
  /** Invitations start pending; only 'accepted' grants access. */
  status: 'pending' | 'accepted' | 'declined';
  responded_at: string | null;
  /** What albums added to the workspace later give them. Null: nothing until shared. */
  new_album_access?: 'view' | 'download' | 'upload' | 'manage' | null;
  created_at: string;
}

export interface Reminder {
  id: string;
  user_id: string;
  schedule_event_id: string | null;
  title: string;
  description: string | null;
  reminder_time: string;
  is_alarm_enabled: boolean;
  has_push_notification: boolean;
  is_completed: boolean;
  created_at: string;
}

export type FriendStatus = 'pending' | 'accepted' | 'declined';
export type RequestedBy = 'me' | 'them';

export interface Friend {
  id: string;
  user_id: string;
  /**
   * The account this friendship points at.
   *
   * Null only on rows created before friendships referenced real users, when
   * a "friend" was free text the other person never saw.
   */
  friend_user_id: string | null;
  friend_name: string;
  friend_email: string | null;
  friend_avatar_url: string | null;
  /**
   * Their profile's handle, once they have published it. Absent from an API
   * that predates it, so it is optional: no link, not a crash.
   */
  friend_handle?: string | null;
  /** What they do, and the town on their published profile. Absent from an older API. */
  friend_title?: string | null;
  friend_location?: string | null;
  status: FriendStatus;
  requested_by: RequestedBy;
  created_at: string;
  updated_at: string;
}

export interface AuthUser {
  /** False until the address is proven by following the emailed link. */
  emailVerified?: boolean;
  /** What they do, in their own words, for what the list lacks. Up to three. */
  customRoles?: string[];
  /** What they do on a shoot. Chosen at sign-up, editable later. */
  roles?: string[];
  id: string;
  email: string;
  displayName: string | null;
  avatarUrl: string | null;
  title: string | null;
  phone: string | null;
  website: string | null;
  /**
   * What the profile shows as where they are: "Cebu City, Cebu", set by the
   * API from the address whenever the address is saved. Older accounts keep
   * the free text they typed until then.
   */
  location: string | null;
  bio: string | null;
  /** Whether name search can surface this account. Email lookup is unaffected. */
  discoverable: boolean;
  /**
   * Postal address, collected at signup and editable on the profile.
   *
   * Private. This shape only ever describes the signed-in account — other
   * people arrive as PublicProfile or NearbyPerson, neither of which carries
   * an address. Null on accounts made before it was collected.
   */
  addressLine1: string | null;
  addressLine2: string | null;
  addressCity: string | null;
  addressProvince: string | null;
  addressPostal: string | null;
  /** Two letters, ISO 3166-1. */
  addressCountry: string | null;
  /**
   * Where the address puts them in Nearby — a city, or a province when the
   * city is not one the API knows — and null when it could not be placed.
   * Absent from an older API, which placed nobody by their address.
   */
  addressPlace?: string | null;
  /** What they trade as, if that is not their own name. */
  studioName: string | null;
  /** A handle, a page or a URL — whatever they actually use. */
  socialHandle: string | null;
  /** Whether sign-in requires an emailed one-time code or recovery code. */
  twoFactorEnabled: boolean;
  /**
   * Whether an Apple ID opens this account. On an iPhone, pausing and
   * deleting it then confirm with Apple rather than a password. Absent from an
   * older API, and from a session saved before it: read it as false.
   */
  signsInWithApple?: boolean;
  /**
   * Whether a Google account opens this account. One Google made has a
   * password nobody was told, so pausing and deleting say how to set one.
   * Absent from an older API, and from a saved session: read it as false.
   */
  signsInWithGoogle?: boolean;
  /**
   * Whether the owner ever chose a password. False on an account Apple or
   * Google made, until a reset makes one: the screens that ask for the
   * password then offer that email (NoPasswordNote). Absent from an older
   * API: show nothing.
   */
  hasPassword?: boolean;
  createdAt: string;
  /*
   * The three below are optional: an older API leaves them out, and so does a
   * desktop session persisted before they existed. Read them with a fallback.
   */
  /**
   * The CDN address of the profile cover. Set only through profilesApi.setCover,
   * never through updateMe: the server builds it from an object it re-encoded.
   */
  coverUrl?: string | null;
  /** An "Available for bookings" badge on the profile. It does not gate Hire. */
  availableForBookings?: boolean;
  /** Whether studioName is shown on the public profile. Off, it stays private. */
  showStudio?: boolean;
}

/** Fields a user may edit on their own profile. `null` clears a field. */
export interface UpdateProfileInput {
  displayName?: string | null;
  avatarUrl?: string | null;
  title?: string | null;
  phone?: string | null;
  website?: string | null;
  /**
   * Not sent by the current screens: the API sets it from the address. Kept
   * for the installed apps, whose free-text field still sends it.
   */
  location?: string | null;
  bio?: string | null;
  /**
   * Roles typed in by hand. Sent as the whole list; with `roles`, at least
   * one of the two must be left non-empty.
   */
  customRoles?: string[];
  /** A setting rather than a field, so it is never cleared to null. */
  discoverable?: boolean;
  /**
   * What they do on a shoot.
   *
   * Never null and never empty: the API requires at least one, because roles
   * are what Nearby filters on and an account with none cannot be found by
   * anyone looking to hire. Omit the key to leave them unchanged.
   */
  roles?: string[];

  /**
   * Where they work. Not nullable: once given, a city and province can be
   * changed but not emptied, since Nearby and the job board run on them.
   * Omit the keys to leave them alone, which is also how an account with no
   * city yet saves the rest of its profile. No street, line two or postal
   * code since Round 6: the API no longer keeps them.
   */
  addressCity?: string;
  addressProvince?: string;
  addressCountry?: string;

  /** Genuinely optional, so `null` clears them. */
  studioName?: string | null;
  socialHandle?: string | null;

  /**
   * The profile switches. Send each alone, never inside the form save: an
   * older API rejects unknown keys with a 400, and one switch it does not know
   * would fail every other field in the same request.
   */
  availableForBookings?: boolean;
  showStudio?: boolean;
}

/**
 * What registering returns: an account, and no session.
 *
 * Deliberately not AuthResult. Registering does not sign anybody in — the
 * address has to be confirmed first — and a separate type is what stops a
 * caller reaching for tokens that are not there.
 */
export interface RegisterResult {
  user: AuthUser;
  verificationRequired: true;
}

export interface AuthResult {
  user: AuthUser;
  accessToken: string;
  refreshToken: string;
  expiresIn: string;
}

/**
 * What signing in with Apple returns: a session, and whether the account was
 * made just now and still owes its roles and address. Or, as with a password,
 * the two-step challenge.
 */
export type AppleSignInResult = (AuthResult & { isNew: boolean }) | TwoFactorLoginRequired;

/**
 * A sign-in with Apple begun in a browser: the web app, or the desktop app
 * through the system browser. Apple answers the API, not the page, so the
 * page keeps `secret` and sends it back with the code the answer brings.
 */
export interface AppleWebStart {
  /** Apple's page, to send the browser to. */
  url: string;
  attempt: string;
  secret: string;
}

export interface AppleWebClaim {
  attempt: string;
  secret: string;
  /** What Apple's answer sent back to the page. */
  code: string;
  /** Lifts a pause of your own as it signs in. */
  unpause?: boolean;
}

/**
 * A sign-in with Google: the web app, the desktop app through the system
 * browser, or a phone through the system's sign-in sheet. Google sends the
 * browser back to the API, not to whatever started it, so the page or app
 * keeps `secret` and sends it back with the code the answer brings.
 */
export interface GoogleSignInStart {
  /** Google's page, to send the browser to. */
  url: string;
  attempt: string;
  secret: string;
}

export interface GoogleSignInClaim {
  attempt: string;
  secret: string;
  /** What Google's answer sent back. */
  code: string;
  /** Lifts a pause of your own as it signs in. */
  unpause?: boolean;
}

/** What signing in with Google returns, as signing in with Apple does. */
export type GoogleSignInResult = AppleSignInResult;

export interface TwoFactorLoginRequired {
  twoFactorRequired: true;
  challengeToken: string;
  expiresIn: '10m';
  email: string;
}

export type LoginResult = AuthResult | TwoFactorLoginRequired;

export interface TwoFactorStatus {
  enabled: boolean;
  enabledAt: string | null;
  recoveryCodesRemaining: number;
  email: string;
}

export interface TwoFactorSetup {
  challengeToken: string;
  expiresIn: '10m';
  email: string;
}

export interface TwoFactorSetupResult extends AuthResult {
  recoveryCodes: string[];
}

/** Shared list query parameters accepted by every collection endpoint. */
export interface ListParams {
  limit?: number;
  offset?: number;
  orderBy?: string;
  direction?: 'asc' | 'desc';
}
