import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { AppDocument, appMetadata, appViewport } from '../app-document';
import { DesktopTitleBar } from '@/components/desktop-title-bar';
import { DesktopUpdateBanner } from '@/components/desktop-update-banner';

/**
 * The Library: the desktop app's local RAW library.
 *
 * A root layout of its own, outside the sign-in wall, because culling has to
 * work with no internet: the guard checks the session with Virgo, and offline
 * it can only offer a retry. Nothing here needs an account; the Library talks
 * only to the app's own local server. Sending to Virgo, which does, signs in
 * on its own.
 *
 * The title bar and update banner are here as on every other page: on Windows
 * the window has no frame of its own. The bar is the signed-in window's dark
 * one: the plain strip is cream, a light band across the top of a dark page.
 * Anywhere but the desktop app there is no Library.
 */
export const metadata = { ...appMetadata, title: 'Photo editor · Virgo' };
export const viewport = appViewport;

export default function LibraryLayout({ children }: { children: ReactNode }) {
  if (process.env.NEXT_PUBLIC_VIRGO_DESKTOP !== '1') notFound();
  return (
    <AppDocument>
      <div className="flex h-full flex-col bg-[#1A1A1A]">
        <DesktopTitleBar frame />
        <DesktopUpdateBanner />
        <div className="min-h-0 flex-1">{children}</div>
      </div>
    </AppDocument>
  );
}
