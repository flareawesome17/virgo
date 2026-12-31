import { Platform } from 'react-native';

/**
 * A hair of room after a label that is exactly as wide as its words.
 *
 * Android 15 counts how far a letter leans past its own width when it breaks a
 * line, and React Native measures without it. A label ending in f, k, r or y
 * then lost its last word: "All ways to", "The". Whoever draws words at their
 * own width (a button, a chip, a pill, a field's label) puts this after them.
 * It is not read out, and there is none on an iPhone.
 */
export const INK_ROOM = Platform.OS === 'android' ? '\u200A' : '';
