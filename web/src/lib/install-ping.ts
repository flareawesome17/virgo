import { appsApi } from '@/api/endpoints/apps';
import { clientIdentity } from '@/api/client-identity';

/**
 * Tells the API this installed copy of the desktop app exists, for the
 * console's install count. Does nothing in a browser: the web has no install.
 *
 * The copy is a random id made on its first launch and kept in the webview's
 * localStorage, which an update keeps. Nothing ties it to an account. Once a
 * day at most: the first report is the install, later ones keep "used in the
 * last 30 days" and the version current.
 */
const KEY = 'virgo.install';
const DAY_MS = 86_400_000;

interface Stored {
  id: string;
  sentAt?: number;
}

export async function reportInstall(): Promise<void> {
  const { platform, version } = clientIdentity();
  if (platform !== 'windows' && platform !== 'macos') return;

  try {
    let stored: Stored | null = null;
    try {
      stored = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Stored | null;
    } catch {
      stored = null;
    }
    if (stored?.sentAt && Date.now() - stored.sentAt < DAY_MS) return;

    // Kept before sending, so a failed report is retried under the same id.
    const id = stored?.id ?? crypto.randomUUID();
    if (!stored?.id) localStorage.setItem(KEY, JSON.stringify({ id }));

    await appsApi.reportInstall({ installId: id, platform, ...(version ? { version } : {}) });
    localStorage.setItem(KEY, JSON.stringify({ id, sentAt: Date.now() }));
  } catch {
    // Offline, or an API from before the endpoint. Tomorrow.
  }
}

/**
 * A click on a download button. Counted from the page because Cloudflare
 * caches the files themselves, so most downloads never reach the API.
 */
export function reportDownloadClick(platform: 'android' | 'windows' | 'macos', filename?: string) {
  void appsApi.reportDownloadClick(platform, filename).catch(() => undefined);
}
