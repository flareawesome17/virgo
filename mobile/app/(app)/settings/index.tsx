import { Redirect } from 'expo-router';

/**
 * Old address of Settings: a tab of your own page now.
 *
 * Anything still sending people to /settings — `?view=app` included, from
 * when it came in two halves — lands there.
 */
export default function SettingsRedirect() {
  return <Redirect href="/you?tab=settings" />;
}
