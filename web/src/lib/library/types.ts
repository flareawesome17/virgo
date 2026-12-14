/**
 * What the Library page and the app's local server say to each other.
 * Shared by both sides; nothing here touches the disk.
 */

export type Flag = -1 | 0 | 1;

export interface LibraryPhoto {
  id: number;
  root: number;
  /** The folder inside the shoot, with forward slashes; '' for the top. */
  dir: string;
  name: string;
  size: number;
  /** Changes when the file does: part of every preview's address. */
  v: number;
  /** Local time as the camera recorded it. */
  taken: string | null;
  camera: string | null;
  lens: string | null;
  iso: number | null;
  shutter: number | null;
  aperture: number | null;
  focal: number | null;
  width: number | null;
  height: number | null;
  /** The embedded preview's size, already the right way up; null without one. */
  pw: number | null;
  ph: number | null;
  flag: Flag;
  rating: number;
  label: string | null;
  thumb: boolean;
  missing: boolean;
  /** Has an edit in the catalog (L2a). */
  edited: boolean;
  /**
   * The edit the grid thumbnail with edits shows (its updated_at), when that
   * is the photo's edit now; null shows the plain one. L2b.
   */
  et: number | null;
  /** The Virgo albums it is in, as sent from here (L4). */
  albums: string[];
  /** Edited since it was sent: the copy in the album is out of date. */
  changed: boolean;
  /** The client picked it on an album's client link. */
  client: boolean;
  /** On the phone (From the computer): 1 it is, 2 and its edit now is the one made there; 0 not. */
  phone: 0 | 1 | 2;
}

export interface LibraryFolder {
  dir: string;
  count: number;
}

export interface LibraryRoot {
  id: number;
  path: string;
  name: string;
  count: number;
  /** Its drive is plugged in and the folder is there. */
  online: boolean;
  writeXmp: boolean;
  folders: LibraryFolder[];
  scannedAt: number | null;
}

export interface LibraryJob {
  kind: 'scan' | 'copy';
  root: number;
  rootName: string;
  done: number;
  total: number;
  /** Copies count bytes too, which is what their time left goes by. */
  bytesDone?: number;
  bytesTotal?: number;
  error?: string;
}

export interface LibraryStatus {
  /** Changes whenever a scan changes the catalog; the photos list carries the one it was read at. */
  revision: number;
  jobs: LibraryJob[];
  /** Photos still waiting for a thumbnail, across the whole library. */
  thumbsLeft: number;
}

/** What a folder holds, before it is added. */
export interface FolderInspection {
  path: string;
  name: string;
  files: number;
  bytes: number;
  cameras: string[];
  folders: { dir: string; files: number }[];
  /** Already in the library, as this root. */
  existing: number | null;
}

export interface PhotoChange {
  ids: number[];
  flag?: Flag;
  rating?: number;
  label?: string | null;
}

// ---------------------------------------------------------------- editing (L2a)

/** A local photo's edit. `from: 'sidecar'` is one read from its .xmp, not yet saved here. */
export interface LocalEdit {
  id: number;
  recipe: Record<string, unknown> | null;
  updatedAt: number | null;
  from?: 'catalog' | 'sidecar';
  /** The sidecar the edit goes into, or null when the folder keeps none. */
  sidecar?: string | null;
}

export interface LocalVersion {
  id: number;
  photo: number;
  name: string;
  recipe: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
}

export interface LocalLensChoice {
  camera: string;
  lens: string;
  focal: number | null;
}

/** What may be kept for offline, by name. */
export const KEPT_NAMES = ['presets', 'presets-made-offline'] as const;
export type KeptName = (typeof KEPT_NAMES)[number];

// ---------------------------------------------------------------- sending (L3)

/** Where a send goes. A new album waits for a connection to be made, so its id starts null. */
export interface SendTarget {
  albumId: string | null;
  albumName: string;
  /** The workspace a new album is made in. */
  workspaceId: string | null;
  workspaceName: string | null;
}

export interface NewSend extends SendTarget {
  /** The Virgo account it goes up as; another account signed in leaves it waiting. */
  account: string;
  /** Long edge in pixels; null sends full size. */
  longEdge: number | null;
  /** JPEG quality, 1–100. */
  quality: number;
  /** One section per folder. */
  sections: boolean;
  /** `replaces`: the album photo it goes in place of (an update, L4). */
  photos: { id: number; section: string | null; replaces?: string | null }[];
}

// ---------------------------------------------------------------- the round trip (L4)

/** An album photos were sent to from this computer, and how it is kept. */
export interface VirgoAlbum {
  account: string;
  albumId: string;
  albumName: string;
  /** The folder it came from, when one send's photos all came from one. */
  root: number | null;
  dir: string | null;
  longEdge: number | null;
  quality: number;
  sections: boolean;
  /** New picks in the folder go up by themselves, and changed edits are updated. */
  keepInStep: boolean;
  /** Changed edits wait for Update rather than going up as they are made. */
  askFirst: boolean;
  /** A rejected photo is taken out of the album. */
  rejectRemoves: boolean;
  /** A photo the client picks is picked here too. */
  picksBack: boolean;
  picksSyncedAt: number | null;
  /** Virgo says it isn't there any more, or can't be added to. */
  gone: boolean;
  /** Photos in it as sent from here. */
  sent: number;
  /** Of those, edited since. */
  changed: number;
  /** Of those, picked by the client. */
  client: number;
  /** Waiting to go up to it. */
  waiting: number;
}

export interface VirgoAlbumChange {
  keepInStep?: boolean;
  askFirst?: boolean;
  rejectRemoves?: boolean;
  picksBack?: boolean;
  gone?: boolean;
}

/** A sent photo that is to be taken out of its album (a reject, with that on). */
export interface AlbumRemoval {
  photoId: number;
  key: string;
}

export interface LibrarySend extends SendTarget {
  id: number;
  account: string;
  newAlbum: boolean;
  longEdge: number | null;
  quality: number;
  sections: boolean;
  /** Section names, and their ids in the album once made. */
  sectionIds: Record<string, string>;
  paused: boolean;
  /** Why it can't go on (the album was deleted, storage is full); null while it can. */
  problem: string | null;
  createdAt: number;
  /** When nothing was left waiting. */
  finishedAt: number | null;
  total: number;
  sent: number;
  failed: number;
  skipped: number;
  waiting: number;
  /** Bytes of the copies sent so far. */
  bytes: number;
  /** Made by Update or "kept in step" (L4), not by Send. */
  auto: boolean;
}

export type SendItemState = 'waiting' | 'sent' | 'failed' | 'skipped';

export interface SendItem {
  sendId: number;
  photoId: number;
  position: number;
  section: string | null;
  state: SendItemState;
  error: string | null;
  /** The file's key in the album, once sent. */
  key: string | null;
  /** The album photo this replaces in place (an update), or null for a new one. */
  replaces: string | null;
  bytes: number | null;
  sentAt: number | null;
  // The photo, for the list.
  name: string;
  dir: string;
  root: number;
  v: number;
  et: number | null;
  thumb: boolean;
  missing: boolean;
  /** What the copy's Exif says (see writtenCameraDetails). */
  taken: string | null;
  camera: string | null;
  lens: string | null;
  iso: number | null;
  shutter: number | null;
  aperture: number | null;
  focal: number | null;
}

export interface SendItemChange {
  sendId: number;
  photoId: number;
  state: SendItemState;
  error?: string | null;
  key?: string | null;
  bytes?: number | null;
  /** The edit the copy was drawn with (its updatedAt), 0 for none. */
  editAt?: number | null;
}

export interface SendChange {
  paused?: boolean;
  albumId?: string;
  problem?: string | null;
  sectionIds?: Record<string, string>;
}

// ---------------------------------------------------------------- From the computer (phone editor part 4)

/** Which of a shoot's photos go to the phone. */
export type PhoneWhich = 'picks' | 'picks3' | 'all';

/** A shoot also edited on the phone (boards 227–229). */
export interface PhoneShoot {
  account: string;
  root: number;
  /** The shoot on Virgo; null until it has been made there (it is made once online). */
  shareId: string | null;
  name: string;
  which: PhoneWhich;
  /** New picks go to the phone on their own, and rejects leave it. */
  follow: boolean;
  /** The phone's picks and stars come back as the photos' own. */
  marksBack: boolean;
  /** Virgo's clock when edits and marks were last brought back. */
  since: string | null;
  /** What stopped it, until Try again. */
  problem: string | null;
  /** Stop was pressed: its copies are being deleted from Virgo. */
  stopping: boolean;
  createdAt: number;
  /** On the phone now. */
  sent: number;
  /** Still to go up. */
  waiting: number;
  /** Couldn't go up, with a reason each. */
  failed: number;
  /** Being taken off the phone. */
  leaving: number;
  /** What its copies take of the person's storage. */
  bytes: number;
  /** Photos whose edit now is the one made on the phone. */
  phoneEdited: number;
  /** Of those, not yet seen here (the banner). */
  unseen: number;
  /** This computer finds subjects, skies and people for the copies, so those masks work on the phone offline. */
  findMattes: boolean;
  /** Copies on the phone whose subject, sky and people are found and on Virgo. */
  mattesDone: number;
  /** Copies whose finding failed, until Try again. */
  mattesFailed: number;
}

export interface PhoneShootChange {
  which?: PhoneWhich;
  follow?: boolean;
  marksBack?: boolean;
  shareId?: string;
  since?: string;
  problem?: string | null;
  stopping?: boolean;
  findMattes?: boolean;
}

export type PhoneItemState = 'waiting' | 'sent' | 'failed' | 'leaving';

/** One photo of a shoot on the phone, with what the runner needs to draw and sync it. */
export interface PhoneItem {
  photoId: number;
  root: number;
  state: PhoneItemState;
  name: string;
  taken: string | null;
  camera: string | null;
  lens: string | null;
  iso: number | null;
  shutter: number | null;
  aperture: number | null;
  focal: number | null;
  missing: boolean;
  flag: Flag;
  rating: number;
  /** Its editing copy on Virgo, once up. */
  key: string | null;
  error: string | null;
  /** The local edit (updated_at, or -1 for none) Virgo's copy carries; null before the first sync. */
  syncedEdit: number | null;
  /** Virgo's edit time when last in step ('' for none); null before the first sync. */
  serverEdit: string | null;
  /** The flag and stars Virgo last had from here, as "flag,rating". */
  marks: string | null;
  /** The flag or stars were last set on the phone. */
  fromPhone: boolean;
  /** The photo's edit now: updated_at, or -1 for none. */
  editAt: number;
}

/** A photo's edit came from the phone (board 228). */
export interface PhoneEditNote {
  photoId: number;
  /** When it was made on the phone (as it reached this computer), ms. */
  at: number;
  /** The computer's edit it replaced was kept in History. */
  keptComputer: boolean;
}
