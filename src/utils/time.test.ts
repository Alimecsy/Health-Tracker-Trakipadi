import { describe, expect, it } from 'vitest';
import {
  addDaysToDateKey,
  dayEndIso,
  dayLabel,
  dayStartIso,
  formatDateKey,
  formatDateKeyWithYear,
  formatDateTimeInZone,
  formatShortDateKey,
  formatTimeInZone,
  greetingForNow,
  observationDateKey,
  todayDateKey,
  zonedDateTimeToIso,
  zonedInputValue,
} from './time';

describe('Africa/Lagos wall-clock conversion', () => {
  it('turns a late-evening local time into the exact UTC instant', () => {
    expect(zonedDateTimeToIso('2026-12-13T23:55')).toBe(
      '2026-12-13T22:55:00.000Z'
    );
    expect(zonedDateTimeToIso('2026-12-13T07:30')).toBe(
      '2026-12-13T06:30:00.000Z'
    );
  });

  it('keeps an after-midnight local time on its local date', () => {
    expect(zonedDateTimeToIso('2026-12-13T00:15')).toBe(
      '2026-12-12T23:15:00.000Z'
    );
    expect(zonedInputValue('2026-12-12T23:15:00.000Z')).toBe('2026-12-13T00:15');
  });

  it('round-trips a local wall-clock value without drift', () => {
    const iso = zonedDateTimeToIso('2026-10-05T18:40');
    expect(zonedInputValue(iso)).toBe('2026-10-05T18:40');
  });

  it('builds exact Lagos day boundaries for API queries', () => {
    expect(dayStartIso('2026-12-13')).toBe('2026-12-12T23:00:00.000Z');
    expect(dayEndIso('2026-12-13')).toBe('2026-12-13T22:59:59.999Z');
  });

  it('derives the local date and clock from a UTC instant', () => {
    expect(formatTimeInZone('2026-12-13T22:55:00.000Z')).toBe('23:55');
    expect(todayDateKey('Africa/Lagos', new Date('2026-12-12T23:30:00.000Z'))).toBe(
      '2026-12-13'
    );
  });

  it('rejects an impossible wall-clock value', () => {
    expect(() => zonedDateTimeToIso('2026-02-31T10:00')).toThrow(
      /valid date and time/i
    );
    expect(() => zonedDateTimeToIso('not-a-date')).toThrow(/valid date and time/i);
  });

  it('moves calendar dates without time-zone drift', () => {
    expect(addDaysToDateKey('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysToDateKey('2026-03-01', -1)).toBe('2026-02-28');
    expect(formatDateKey('2026-12-13')).toMatch(/Sun.*13.*Dec/);
    expect(formatDateKeyWithYear('2026-12-13')).toBe('Sun 13 Dec 2026');
    expect(formatShortDateKey('2026-12-13')).toBe('13 Dec');
    expect(formatDateTimeInZone('2026-12-13T22:55:00.000Z')).toBe(
      'Sun 13 Dec 2026 at 23:55'
    );
    expect(dayLabel('2026-12-13', '2026-12-13')).toBe('Today');
    expect(dayLabel('2026-12-12', '2026-12-13')).toBe('Yesterday');
  });

  it('greets by the patient’s local hour', () => {
    expect(greetingForNow(new Date('2026-12-13T07:00:00.000Z'))).toBe(
      'Good morning'
    );
    expect(greetingForNow(new Date('2026-12-13T13:00:00.000Z'))).toBe(
      'Good afternoon'
    );
    expect(greetingForNow(new Date('2026-12-13T20:00:00.000Z'))).toBe(
      'Good evening'
    );
  });

  it('uses the waking date for sleep and the measured date otherwise', () => {
    expect(
      observationDateKey({
        kind: 'sleep_quality',
        measuredAt: '2026-12-12T21:00:00.000Z',
        wakingDate: '2026-12-13',
      })
    ).toBe('2026-12-13');

    expect(
      observationDateKey({
        kind: 'blood_pressure',
        measuredAt: '2026-12-13T22:55:00.000Z',
        wakingDate: null,
      })
    ).toBe('2026-12-13');
  });
});
