import { Redirect } from 'expo-router';

/**
 * Old address of Sync & storage.
 *
 * It was a second storage screen with the same breakdowns as Storage under
 * other names, and the only place to delete all cloud media. Both are on
 * Storage now (board 301). Links, notifications and help articles that still
 * send people here land there instead of on a screen that is gone.
 */
export default function SyncStorageRedirect() {
  return <Redirect href="/settings/storage" />;
}
