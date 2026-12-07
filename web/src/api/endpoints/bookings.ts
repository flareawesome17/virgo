import { api } from '../client';
import type { PayCardMethod } from './money';

export type BookingSide = 'poster' | 'creative';

/**
 * What the two of them actually agreed.
 *
 * Not a contract — no signature, no legal weight. What it gives is narrower:
 * terms neither person can change quietly, because any edit clears both
 * confirmations and the other side has to agree again.
 */
export interface Booking {
  id: string;
  applicationId: string;
  postId: string;
  postTitle: string;
  postSlug: string;
  /** Which side you are on. Every screen branches on this. */
  yourSide: BookingSide;
  otherParty: {
    id: string;
    displayName: string;
    avatarUrl: string | null;
    handle: string | null;
  };
  role: string | null;
  eventDate: string | null;
  location: string | null;
  /** Centavos, like every other money field. */
  rateMinor: number | null;
  currency: string;
  notes: string | null;
  /**
   * Whether the creative has agreed to the terms as they currently stand.
   *
   * One flag, not a pair. The poster writes the terms — that is their part —
   * and the creative agrees or does not, which is what hiring somebody is.
   * Read it with `yourSide`: for a poster it means "they said yes", for a
   * creative it means "you said yes".
   *
   * Any edit clears it, so it is always about the terms on screen now.
   */
  confirmed: boolean;
  confirmedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  conversationId: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * How to pay the creative: their main way to pay, for the poster once the
   * creative has confirmed. Null when they have none yet; absent otherwise,
   * and from an API too old to send it.
   */
  payTo?: PayCardMethod | null;
}

export interface BookingPatch {
  role?: string | null;
  eventDate?: string | null;
  location?: string | null;
  rateMinor?: number | null;
  notes?: string | null;
}

export const bookingsApi = {
  list(): Promise<Booking[]> {
    return api.get('/bookings');
  },

  byId(id: string): Promise<Booking> {
    return api.get(`/bookings/${encodeURIComponent(id)}`);
  },

  /** Either side, while it is not cancelled. Clears both confirmations. */
  update(id: string, patch: BookingPatch): Promise<Booking> {
    return api.patch(`/bookings/${encodeURIComponent(id)}`, { body: patch });
  },

  /**
   * Agree to the terms. `expectedUpdatedAt` is the booking's updatedAt as the
   * screen showing them read it: terms changed since are refused with a 409,
   * rather than agreed to unseen. An API too old to know it ignores it.
   */
  confirm(id: string, expectedUpdatedAt?: string): Promise<Booking> {
    return api.post(
      `/bookings/${encodeURIComponent(id)}/confirm`,
      expectedUpdatedAt ? { body: { expectedUpdatedAt } } : undefined,
    );
  },

  cancel(id: string, reason?: string): Promise<Booking> {
    return api.post(`/bookings/${encodeURIComponent(id)}/cancel`, { body: { reason } });
  },
};

/** "PHP 15,000" from centavos. Null when no rate has been agreed. */
export function rateLabel(
  minor: number | null | undefined,
  currency = 'PHP',
): string | null {
  if (minor == null) return null;
  return new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  }).format(minor / 100);
}
