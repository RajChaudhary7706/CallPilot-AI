import type { BusinessConfig } from '../types/business.js';
import { formatMinutesToTime, getDayOfWeek, parseTimeToMinutes, toIsoInIndia } from '../utils/time.js';

export const SLOT_STEP_MINUTES = 30;

export interface BusyInterval {
  start: Date;
  durationMinutes: number;
}

/** True when two appointments share any minute. Each business serves one customer at a time. */
export function overlaps(start: Date, durationMinutes: number, busy: BusyInterval[]): boolean {
  const from = start.getTime();
  const to = from + durationMinutes * 60_000;
  return busy.some((b) => {
    const busyFrom = b.start.getTime();
    return from < busyFrom + b.durationMinutes * 60_000 && busyFrom < to;
  });
}

/** Free start times on a date: inside opening hours, in the future, and not overlapping. */
export function computeFreeSlots(
  business: BusinessConfig,
  durationMinutes: number,
  date: string,
  busy: BusyInterval[],
  now = new Date(),
): string[] {
  const range = business.hours[getDayOfWeek(date)];
  if (!range) return [];

  const slots: string[] = [];
  const close = parseTimeToMinutes(range.close);
  for (let t = parseTimeToMinutes(range.open); t + durationMinutes <= close; t += SLOT_STEP_MINUTES) {
    const time = formatMinutesToTime(t);
    const start = new Date(toIsoInIndia(date, time));
    if (start > now && !overlaps(start, durationMinutes, busy)) slots.push(time);
  }
  return slots;
}
