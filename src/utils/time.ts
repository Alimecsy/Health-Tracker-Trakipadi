import { Observation } from '../types';

/**
 * The pilot serves a patient in Lagos. Wall-clock entry and display therefore
 * use Africa/Lagos regardless of where the caregiver's device is configured,
 * so a reading entered at 23:55 always belongs to that local day.
 */
export const PILOT_TIME_ZONE = 'Africa/Lagos';

interface DateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const pad = (value: number) => String(value).padStart(2, '0');

function partsInZone(date: Date, timeZone: string): DateParts {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  const parts = formatter.formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);

  return {
    year: read('year'),
    month: read('month'),
    day: read('day'),
    // Some engines report midnight as hour 24 in the h23 cycle.
    hour: read('hour') % 24,
    minute: read('minute'),
    second: read('second'),
  };
}

function offsetMs(date: Date, timeZone: string): number {
  const parts = partsInZone(date, timeZone);
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second
  );

  // Intl only gives whole seconds, so compare against a whole-second instant.
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** True for a real YYYY-MM-DD calendar date. */
export function isValidDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

/**
 * Convert a `datetime-local` wall-clock value (YYYY-MM-DDTHH:mm) in the given
 * time zone to an exact UTC ISO timestamp.
 */
export function zonedDateTimeToIso(
  value: string,
  timeZone: string = PILOT_TIME_ZONE
): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);

  if (!match) {
    throw new Error('Enter a valid date and time');
  }

  const [, year, month, day, hour, minute, second = '0'] = match;
  const wallClockUtc = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second)
  );

  const roundTrip = new Date(wallClockUtc);
  if (
    roundTrip.getUTCFullYear() !== Number(year) ||
    roundTrip.getUTCMonth() !== Number(month) - 1 ||
    roundTrip.getUTCDate() !== Number(day) ||
    roundTrip.getUTCHours() !== Number(hour) ||
    roundTrip.getUTCMinutes() !== Number(minute)
  ) {
    throw new Error('Enter a valid date and time');
  }

  // Two passes handle a daylight-saving boundary even though the pilot zone
  // has a fixed offset.
  let timestamp = wallClockUtc - offsetMs(new Date(wallClockUtc), timeZone);
  timestamp = wallClockUtc - offsetMs(new Date(timestamp), timeZone);

  return new Date(timestamp).toISOString();
}

/** ISO timestamp -> YYYY-MM-DD in the given zone. */
export function dateKeyInZone(
  iso: string,
  timeZone: string = PILOT_TIME_ZONE
): string {
  const parts = partsInZone(new Date(iso), timeZone);
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}

/** The current local date as YYYY-MM-DD. */
export function todayDateKey(
  timeZone: string = PILOT_TIME_ZONE,
  now: Date = new Date()
): string {
  return dateKeyInZone(now.toISOString(), timeZone);
}

/** ISO timestamp -> value for a datetime-local input in the given zone. */
export function zonedInputValue(
  iso: string,
  timeZone: string = PILOT_TIME_ZONE
): string {
  const parts = partsInZone(new Date(iso), timeZone);
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(
    parts.hour
  )}:${pad(parts.minute)}`;
}

/** Current wall-clock time in the given zone, shaped for datetime-local. */
export function nowInputValue(
  timeZone: string = PILOT_TIME_ZONE,
  now: Date = new Date()
): string {
  return zonedInputValue(now.toISOString(), timeZone);
}

/** Add days to a YYYY-MM-DD key without any time-zone drift. */
export function addDaysToDateKey(dateKey: string, days: number): string {
  const date = new Date(`${dateKey}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** First instant of a local calendar day, as UTC ISO. */
export function dayStartIso(
  dateKey: string,
  timeZone: string = PILOT_TIME_ZONE
): string {
  return zonedDateTimeToIso(`${dateKey}T00:00`, timeZone);
}

/** Last instant of a local calendar day, as UTC ISO. */
export function dayEndIso(
  dateKey: string,
  timeZone: string = PILOT_TIME_ZONE
): string {
  const nextStart = dayStartIso(addDaysToDateKey(dateKey, 1), timeZone);
  return new Date(new Date(nextStart).getTime() - 1).toISOString();
}

/** "20:45" in the given zone, using a fixed 24-hour clock. */
export function formatTimeInZone(
  iso: string,
  timeZone: string = PILOT_TIME_ZONE
): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}

/** "Wed 10 Dec 2026 at 20:45" in the patient's zone. */
export function formatDateTimeInZone(
  iso: string,
  timeZone: string = PILOT_TIME_ZONE
): string {
  return `${formatDateKeyWithYear(
    dateKeyInZone(iso, timeZone)
  )} at ${formatTimeInZone(iso, timeZone)}`;
}

/** "Wed 10 Dec" for a calendar date. */
export function formatDateKey(dateKey: string): string {
  const date = new Date(`${dateKey}T12:00:00.000Z`);
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(date);
}

/** "Wed 10 Dec 2026" for a dated report heading. */
export function formatDateKeyWithYear(dateKey: string): string {
  return `${formatDateKey(dateKey)} ${dateKey.slice(0, 4)}`;
}

/** "10 Dec" for compact chart axes. */
export function formatShortDateKey(dateKey: string): string {
  const date = new Date(`${dateKey}T12:00:00.000Z`);
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
  }).format(date);
}

/** "Today", "Yesterday" or a short date. */
export function dayLabel(dateKey: string, todayKey: string): string {
  if (dateKey === todayKey) return 'Today';
  if (dateKey === addDaysToDateKey(todayKey, -1)) return 'Yesterday';
  return formatDateKey(dateKey);
}

/** "Good morning" etc. in the patient's zone. */
export function greetingForNow(
  now: Date = new Date(),
  timeZone: string = PILOT_TIME_ZONE
): string {
  const hour = partsInZone(now, timeZone).hour;
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

/**
 * The local calendar day an observation belongs to. Sleep belongs to the
 * morning it describes; every other reading belongs to when it was measured.
 */
export function observationDateKey(
  observation: Pick<Observation, 'kind' | 'measuredAt' | 'wakingDate'>,
  timeZone: string = PILOT_TIME_ZONE
): string {
  if (observation.kind === 'sleep_quality' && observation.wakingDate) {
    return observation.wakingDate;
  }
  return dateKeyInZone(observation.measuredAt, timeZone);
}

export const SLEEP_QUALITY_LABELS: Record<number, string> = {
  1: 'Very bad',
  2: 'Bad',
  3: 'Medium',
  4: 'Good',
  5: 'Very good',
};
