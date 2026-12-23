import { Redirect } from 'expo-router';

/**
 * Old address of "Your profile".
 *
 * Links here come from your own posts — your name on a showcase, a private
 * one just saved — so they open your page on its posts.
 */
export default function YourProfileRedirect() {
  return <Redirect href="/you" />;
}
