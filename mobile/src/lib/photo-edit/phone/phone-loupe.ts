import type * as MediaLibrary from 'expo-media-library';

/**
 * The photos the Photo editor tab is showing, handed to the one-photo view
 * (board 224) so it can swipe through them in the same order, the way
 * editor-handoff hands a file to the editor. The route carries only the index.
 */
let list: MediaLibrary.Asset[] = [];

export function handToLoupe(assets: MediaLibrary.Asset[]): void {
  list = assets;
}

export function loupeList(): MediaLibrary.Asset[] {
  return list;
}
