import type { BusinessHours } from '../types/business.js';
import { formatDateInTimezone, getDayOfWeek, parseTimeToMinutes } from '../utils/time.js';

export function isOpenAt(hours: BusinessHours, at: Date, timezone: string): boolean {
  const range = hours[getDayOfWeek(formatDateInTimezone(at, timezone))];
  if (!range) return false;
  const clock = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(at);
  const minutes = parseTimeToMinutes(clock);
  return minutes >= parseTimeToMinutes(range.open) && minutes < parseTimeToMinutes(range.close);
}
