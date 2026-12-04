import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Updates from 'expo-updates';
import { appsApi } from '@/src/api/endpoints/apps';
import { clientIdentity } from '@/src/api/client-identity';

/**
 * Tells the API this installed copy exists, for the console's install count.
 *
 * The copy is a random id made on its first launch and kept in AsyncStorage,
 * which the system removes with the app: a reinstall is a new install, which
 * is what an install count means. Nothing ties it to an account, and it is
 * sent signed in or not.
 *
 * Once a day at most. The first report is the install; later ones only keep
 * "used in the last 30 days" and the version current, which a daily report
 * does as well as an hourly one.
 */
const KEY = 'virgo.install';
const DAY_MS = 86_400_000;

interface Stored {
  id: string;
  sentAt?: number;
}

/**
 * A version 4 UUID. Not from a cryptographic source: Hermes has no
 * crypto.randomUUID, and the installed binaries from before expo-crypto do not
 * carry it. This id only has to be unlikely to collide, not unguessable.
 */
function uuid(): string {
  const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16));
  hex[12] = '4';
  hex[16] = ((Number.parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const h = hex.join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Fire and forget: a failure only means the count waits for tomorrow. */
export async function reportInstall(): Promise<void> {
  const { platform, version, build } = clientIdentity();
  if (platform !== 'ios' && platform !== 'android') return;

  try {
    let stored: Stored | null = null;
    try {
      stored = JSON.parse((await AsyncStorage.getItem(KEY)) ?? 'null') as Stored | null;
    } catch {
      stored = null;
    }
    if (stored?.sentAt && Date.now() - stored.sentAt < DAY_MS) return;

    // Kept before sending, so a report that fails is retried under the same id
    // rather than counted twice.
    const id = stored?.id ?? uuid();
    if (!stored?.id) await AsyncStorage.setItem(KEY, JSON.stringify({ id }));

    await appsApi.reportInstall({
      installId: id,
      platform,
      ...(version ? { version } : {}),
      ...(build ? { build } : {}),
      ...(Updates.runtimeVersion ? { runtimeVersion: Updates.runtimeVersion } : {}),
    });
    await AsyncStorage.setItem(KEY, JSON.stringify({ id, sentAt: Date.now() }));
  } catch {
    // Offline, or an API from before the endpoint. Tomorrow.
  }
}
