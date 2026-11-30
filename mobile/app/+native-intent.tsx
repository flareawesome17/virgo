import { isGoogleReturn } from '@/src/lib/google-sign-in';

/**
 * Addresses the system hands the app, before the router opens them.
 *
 * One is not a screen: virgo://google-return is Google sign-in's answer
 * (src/lib/google-sign-in.ts). On an iPhone the sign-in sheet keeps it to
 * itself. On Android it reaches the app as an ordinary link, which the sheet
 * reads, and the router would also try to open as a page that does not
 * exist. Null leaves the router where it is.
 *
 * When the app was closed meanwhile and this is what opened it, the sign-in
 * it answers went with the app, so it opens as it would have anyway.
 *
 * Everything else goes through unchanged.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string | null {
  if (isGoogleReturn(path)) return null;
  return path;
}
