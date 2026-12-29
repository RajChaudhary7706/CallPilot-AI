/** Recognises a returning caller from their own past bookings with this business. */
import type { BusinessStore } from '../tools/store.js';
import type { BusinessConfig } from '../types/business.js';
import type { BookingRecord } from '../types/call.js';
import { addDays, formatDateInTimezone } from '../utils/time.js';
import { logger } from '../utils/logger.js';
import { getErrorMessage } from '../utils/errors.js';

export interface KnownCaller {
  name: string;
  upcoming?: BookingRecord;
}

export async function findKnownCaller(
  store: BusinessStore,
  businessId: string,
  phone: string,
  now = new Date(),
): Promise<KnownCaller | null> {
  try {
    const bookings = await store.findBookingsByPhone(businessId, phone);
    const latest = bookings.at(-1);
    if (!latest) return null;
    const upcoming = bookings.find((b) => new Date(b.startsAt) > now);
    return { name: latest.customerName, ...(upcoming ? { upcoming } : {}) };
  } catch (error) {
    // Recognition is a nicety; the call must go on without it.
    logger.warn({ err: getErrorMessage(error) }, 'Could not look up returning caller');
    return null;
  }
}

function spokenWhen(booking: BookingRecord, timezone: string): string {
  const today = formatDateInTimezone(new Date(), timezone);
  const day =
    booking.date === today
      ? 'आज'
      : booking.date === addDays(today, 1)
        ? 'कल'
        : new Intl.DateTimeFormat('hi-IN', { day: 'numeric', month: 'long', timeZone: timezone }).format(
            new Date(booking.startsAt),
          );
  const [hour = 0, minute = 0] = booking.time.split(':').map(Number);
  const part = hour < 12 ? 'सुबह' : hour < 17 ? 'दोपहर' : hour < 20 ? 'शाम' : 'रात';
  const clock = `${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, '0')}` : ''} बजे`;
  return `${day} ${part} ${clock}`;
}

export function returningGreeting(business: BusinessConfig, caller: KnownCaller): string {
  const welcome = `नमस्ते ${caller.name} जी! ${business.name} में फिर से स्वागत है।`;
  return caller.upcoming
    ? `${welcome} आपका ${spokenWhen(caller.upcoming, business.timezone)} का ${caller.upcoming.serviceName} appointment है। क्या उसी के बारे में call किया है?`
    : `${welcome} बताइए मैं कैसे help कर सकती हूँ?`;
}
