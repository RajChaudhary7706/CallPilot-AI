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

export function getNextDateForWeekday(
  referenceDateStr: string,
  targetWeekday: DayOfWeek,
): string {
  const currentDay = getDayOfWeek(referenceDateStr);
  const currentIdx = WEEKDAYS.indexOf(currentDay);
  const targetIdx = WEEKDAYS.indexOf(targetWeekday);
  let delta = targetIdx - currentIdx;
  if (delta <= 0) {
    delta += 7;
  }
  return addDays(referenceDateStr, delta);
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

export function extractWeekdayFromText(text: string): DayOfWeek | null {
  const lower = text.toLowerCase();
  const map: Array<[RegExp, DayOfWeek]> = [
    [/\b(sunday|sun|ravivar|itwar)\b/g, 'sunday'],
    [/\b(monday|mon|somvar)\b/g, 'monday'],
    [/\b(tuesday|tue|tues|mangalvar)\b/g, 'tuesday'],
    [/\b(wednesday|wed|budhvar)\b/g, 'wednesday'],
    [/\b(thursday|thu|thur|thurs|guruvar)\b/g, 'thursday'],
    [/\b(friday|fri|shukravar)\b/g, 'friday'],
    [/\b(saturday|sat|shanivar)\b/g, 'saturday'],
  ];
  let bestDay: DayOfWeek | null = null;
  let bestIndex = -1;
  for (const [pattern, day] of map) {
    for (const match of lower.matchAll(pattern)) {
      const idx = match.index ?? -1;
      if (idx > bestIndex) {
        bestIndex = idx;
        bestDay = day;
      }
    }
  }
  return bestDay;
}

export function extractTimeFromText(text: string): string | null {
  const lower = text.toLowerCase();
  const candidates: Array<{ index: number; value: string }> = [];

  // Pattern 1: HH:mm or H:mm with optional am/pm
  const colonRegex = /\b(\d{1,2}):(\d{2})\s*(am|pm)?\b/g;
  for (const colonMatch of lower.matchAll(colonRegex)) {
    let hour = Number(colonMatch[1]);
    const minute = Number(colonMatch[2]);
    const meridiem = colonMatch[3];
    if (minute > 59 || hour > 23) continue;
    if (meridiem === 'pm' && hour < 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;
    candidates.push({
      index: colonMatch.index ?? 0,
      value: formatMinutesToTime(hour * 60 + minute),
    });
  }

  // Pattern 2: "4 pm", "11 am", "11 baje", "subah 10 baje", "shaam 5 baje"
  const simpleRegex =
    /(?:\b(subah|morning|dopahar|afternoon|shaam|evening|raat|night)\s+)?\b(\d{1,2})\s*(am|pm|baje|o'clock)\b/g;
  for (const simpleMatch of lower.matchAll(simpleRegex)) {
    const context = simpleMatch[1];
    let hour = Number(simpleMatch[2]);
    const unit = simpleMatch[3];
    if (hour > 23) continue;

    if (unit === 'pm' && hour < 12) {
      hour += 12;
    } else if (unit === 'am' && hour === 12) {
      hour = 0;
    } else if (unit === 'baje') {
      if (
        (context === 'dopahar' ||
          context === 'shaam' ||
          context === 'evening' ||
          context === 'raat' ||
          context === 'night') &&
        hour < 12
      ) {
        hour += 12;
      } else if (context === undefined && hour >= 1 && hour <= 7) {
        // In typical business hours (10:00-20:00), "4 baje" almost always means 16:00.
        hour += 12;
      }
    }
    candidates.push({
      index: simpleMatch.index ?? 0,
      value: formatMinutesToTime(hour * 60),
    });
  }

  if (candidates.length === 0) {
    return null;
  }
  // Pick the last time mentioned so corrections like "not 11 am, 4 pm" resolve to 16:00.
  candidates.sort((a, b) => a.index - b.index);
  return candidates[candidates.length - 1]?.value ?? null;
}

export function extractDateFromText(text: string, timezone = 'Asia/Kolkata'): string | null {
  const lower = text.toLowerCase();
  const today = formatDateInTimezone(new Date(), timezone);

  // Explicit ISO date(s) YYYY-MM-DD — pick the last valid date so corrections like
  // "not 2026-12-26, 2026-12-27" resolve to the corrected date.
  const isoMatches = [...lower.matchAll(/\b(\d{4}-\d{2}-\d{2})\b/g)];
  const validIsoDates = isoMatches
    .map((m) => m[1])
    .filter((d): d is string => d !== undefined && isValidDateString(d));
  if (validIsoDates.length > 0) {
    return validIsoDates[validIsoDates.length - 1] ?? null;
  }

  if (/\b(parso|day after tomorrow)\b/.test(lower)) {
    return addDays(today, 2);
  }
  if (/\b(kal|tomorrow)\b/.test(lower)) {
    return addDays(today, 1);
  }
  if (/\b(aaj|today)\b/.test(lower)) {
    return today;
  }

  const weekday = extractWeekdayFromText(lower);
  if (weekday) {
    return getNextDateForWeekday(today, weekday);
  }

  return null;
}
