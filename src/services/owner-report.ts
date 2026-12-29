/** Spoken summary for the business owner. Built from the database, without the model. */
import type { BusinessStore } from '../tools/store.js';
import type { BusinessConfig } from '../types/business.js';
import { addDays, formatDateInTimezone } from '../utils/time.js';

export async function buildOwnerReport(store: BusinessStore, businesses: BusinessConfig[]): Promise<string> {
  const parts: string[] = [];
  for (const business of businesses) {
    const today = formatDateInTimezone(new Date(), business.timezone);
    const upcoming = await store.listUpcoming(business.id);
    for (const [label, date] of [['आज', today], ['कल', addDays(today, 1)]] as const) {
      const day = upcoming.filter((b) => b.date === date);
      if (day.length === 0) continue;
      const list = day.slice(0, 5).map((b) => `${b.time} बजे ${b.customerName} का ${b.serviceName}`).join(', ');
      parts.push(`${business.name} में ${label} ${day.length} appointment: ${list}.`);
    }
  }
  return parts.length ? parts.join(' ') : 'आज और कल कोई appointment नहीं है।';
}
