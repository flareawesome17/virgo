import type { Metadata } from 'next';
import { GoogleReturn } from './google-return';

export const metadata: Metadata = {
  title: 'Signing in',
  // The address carries a one-time code until the page clears it.
  referrer: 'no-referrer',
  robots: { index: false },
};

export default function GoogleReturnPage() {
  return <GoogleReturn />;
}
