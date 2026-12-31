/**
 * A Done above the iOS number pad: `inputAccessoryViewButtonLabel={KEYBOARD_DONE}`.
 *
 * The number pad has no return key, so a budget, a rate or a number of days
 * left the keyboard up with no way to put it away but to find something else
 * to tap. iOS draws this bar itself for the number, decimal and phone pads,
 * and Android's number keyboard has its own done key.
 *
 * Not `<InputAccessoryView nativeID>`, which this used until December 2026:
 * on React Native's new architecture that looks for its field once, when it
 * is itself put on the screen. Mounted once at the root it found no field, so
 * the bar never appeared anywhere.
 */
export const KEYBOARD_DONE = 'Done';
