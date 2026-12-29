import type { DayOfWeek } from '../types/business.js';

const WEEKDAYS: DayOfWeek[] = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
];

export function formatDateInTimezone(date: Date, timezone = 'Asia/Kolkata'): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(date); // YYYY-MM-DD
}

export function getDayOfWeek(dateStr: string): DayOfWeek {
  const parts = dateStr.split('-').map(Number);
  const year = parts[0] ?? 2026;
  const month = (parts[1] ?? 1) - 1;
  const day = parts[2] ?? 1;
  const utcDate = new Date(Date.UTC(year, month, day));
  return WEEKDAYS[utcDate.getUTCDay()] ?? 'monday';
}

export function addDays(dateStr: string, days: number): string {
  const parts = dateStr.split('-').map(Number);
  const year = parts[0] ?? 2026;
  const month = (parts[1] ?? 1) - 1;
  const day = parts[2] ?? 1;
  const utcDate = new Date(Date.UTC(year, month, day + days));
  const y = utcDate.getUTCFullYear();
  const m = String(utcDate.getUTCMonth() + 1).padStart(2, '0');
  const d = String(utcDate.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseTimeToMinutes(timeStr: string): number {
  const [hoursStr, minutesStr] = timeStr.split(':');
  const hours = Number(hoursStr);
  const minutes = Number(minutesStr);
  return hours * 60 + minutes;
}

export function formatMinutesToTime(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export function formatTimeForSpeech(timeStr: string, lang: 'hi' | 'en' | 'hinglish'): string {
  const [hStr, mStr] = timeStr.split(':');
  const hour24 = Number(hStr ?? 0);
  const minute = Number(mStr ?? 0);
  const period = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;

  if (lang === 'en') {
    if (minute === 0) {
      return `${hour12} ${period}`;
    }
    return `${hour12}:${String(minute).padStart(2, '0')} ${period}`;
  }

  // Hindi / Hinglish natural phrasing
  const partOfDay =
    hour24 < 12 ? 'subah' : hour24 < 17 ? 'dopahar' : hour24 < 20 ? 'shaam' : 'raat';
  if (minute === 0) {
    return `${partOfDay} ${hour12} baje`;
  }
  return `${partOfDay} ${hour12}:${String(minute).padStart(2, '0')}`;
}

export function formatDateForSpeech(dateStr: string, timezone = 'Asia/Kolkata'): string {
  const today = formatDateInTimezone(new Date(), timezone);
  const tomorrow = addDays(today, 1);
  if (dateStr === today) return 'today';
  if (dateStr === tomorrow) return 'tomorrow';

  const parts = dateStr.split('-').map(Number);
  const year = parts[0] ?? 2026;
  const month = (parts[1] ?? 1) - 1;
  const day = parts[2] ?? 1;
  const utcDate = new Date(Date.UTC(year, month, day));
  return new Intl.DateTimeFormat('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(utcDate);
}

export function toIsoInIndia(dateStr: string, timeStr: string): string {
  // Asia/Kolkata is fixed UTC+05:30 with no DST.
  return new Date(`${dateStr}T${timeStr}:00+05:30`).toISOString();
}

export function isValidDateString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

export function isValidTimeString(value: string): boolean {
  if (!/^\d{2}:\d{2}$/.test(value)) {
    return false;
  }
  const [hStr, mStr] = value.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  return h >= 0 && h <= 23 && m >= 0 && m <= 59;
}

