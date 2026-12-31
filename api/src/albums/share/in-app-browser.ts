/**
 * Messenger, Facebook, Instagram, Line and Viber open links in their own web
 * view, which cannot save a download. Clients get this link from chat.
 */
export function isInAppBrowser(userAgent: string | undefined): boolean {
  return /FBAN|FBAV|FB_IAB|Messenger|Instagram|Line\/|Viber|MicroMessenger|TikTok/i.test(
    userAgent ?? '',
  );
}
