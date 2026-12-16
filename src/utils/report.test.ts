import { describe, expect, it } from 'vitest';
import { Observation } from '../types';
import {
  buildChartSeries,
  buildReportBlocks,
  buildReportDays,
  dayCountBetween,
  dateKeysBetween,
  gapDateLabel,
  hasKindReadings,
  reportRangeLabel,
} from './report';

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';
const PROFILE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

let nextId = 1;

function reading(
  overrides: Partial<Observation> & Pick<Observation, 'measuredAt' | 'kind'>
): Observation {
  const measuredAt = overrides.measuredAt;
  return {
    id: `obs-${nextId++}`,
    profileId: PROFILE_ID,
    authorAccountId: ACCOUNT_ID,
    authorName: 'Amina Owner',
    wakingDate: null,
    notes: null,
    bpSystolic: 120,
    bpDiastolic: 80,
    pulse: 70,
    glucose: null,
    glucoseMealContext: null,
    temperatureCelsius: null,
    sleepQuality: null,
    clientObservationId: null,
    createdAt: measuredAt,
    updatedAt: measuredAt,
    ...overrides,
    kind: overrides.kind,
    measuredAt,
  };
}

function bloodPressure(
  measuredAt: string,
  systolic: number,
  diastolic = 80,
  pulse: number | null = 70
): Observation {
  return reading({
    kind: 'blood_pressure',
    measuredAt,
    bpSystolic: systolic,
    bpDiastolic: diastolic,
    pulse,
  });
}

function sleep(
  wakingDate: string,
  measuredAt: string,
  sleepQuality: number
): Observation {
  return reading({
    kind: 'sleep_quality',
    measuredAt,
    wakingDate,
    sleepQuality,
    bpSystolic: null,
    bpDiastolic: null,
    pulse: null,
  });
}

describe('dated report model', () => {
  it('keeps every calendar day and files sleep under its waking date', () => {
    const days = buildReportDays(
      [
        bloodPressure('2026-12-10T08:00:00.000Z', 125),
        bloodPressure('2026-12-10T18:00:00.000Z', 130),
        // 00:30 on 12 Dec in Lagos belongs to the night of 11 Dec.
        sleep('2026-12-11', '2026-12-11T23:30:00.000Z', 4),
        // 00:30 on 13 Dec in Lagos is outside the selected range.
        bloodPressure('2026-12-12T23:30:00.000Z', 150),
      ],
      '2026-12-10',
      '2026-12-12'
    );

    expect(days.map((day) => day.dateKey)).toEqual([
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
    ]);
    expect(days[0].observations).toHaveLength(2);
    expect(days[0].observations.map((item) => item.bpSystolic)).toEqual([
      125, 130,
    ]);
    expect(days[1].observations[0].kind).toBe('sleep_quality');
    expect(days[2].observations).toHaveLength(0);
  });

  it('folds consecutive empty days into one visible gap, newest day first', () => {
    const days = buildReportDays(
      [
        bloodPressure('2026-12-09T08:00:00.000Z', 128),
        bloodPressure('2026-12-12T08:00:00.000Z', 150),
      ],
      '2026-12-09',
      '2026-12-12'
    );

    expect(buildReportBlocks(days)).toEqual([
      {
        kind: 'day',
        dateKey: '2026-12-12',
        observations: [expect.objectContaining({ bpSystolic: 150 })],
      },
      {
        kind: 'gap',
        startDateKey: '2026-12-10',
        endDateKey: '2026-12-11',
      },
      {
        kind: 'day',
        dateKey: '2026-12-09',
        observations: [expect.objectContaining({ bpSystolic: 128 })],
      },
    ]);
  });

  it('keeps multiple readings on a date and inserts a null point for a gap', () => {
    const days = buildReportDays(
      [
        bloodPressure('2026-12-10T07:00:00.000Z', 122, 78, 68),
        bloodPressure('2026-12-10T19:00:00.000Z', 128, 82, 72),
        bloodPressure('2026-12-12T08:00:00.000Z', 132, 84, 70),
      ],
      '2026-12-10',
      '2026-12-12'
    );
    const series = buildChartSeries(days, 'blood_pressure');

    expect(series).toHaveLength(4);
    // Each point gets a unique axis key so two same-day readings stay separate.
    expect(new Set(series.map((point) => point.pointKey)).size).toBe(4);
    expect(series.map((point) => point.dateLabel)).toEqual([
      '10 Dec',
      '10 Dec',
      '11 Dec',
      '12 Dec',
    ]);
    expect(series.map((point) => point.systolic)).toEqual([
      122, 128, null, 132,
    ]);
    expect(series.map((point) => point.timeLabel)).toEqual([
      '08:00',
      '20:00',
      null,
      '09:00',
    ]);
    expect(series[2]).toMatchObject({
      dateKey: '2026-12-11',
      systolic: null,
      diastolic: null,
      pulse: null,
      glucose: null,
      temperature: null,
      sleepQuality: null,
    });
    expect(hasKindReadings(days, 'blood_pressure')).toBe(true);
    expect(hasKindReadings(days, 'glucose')).toBe(false);
  });

  it('labels reported glucose context and sleep without inferring either', () => {
    const days = buildReportDays(
      [
        reading({
          kind: 'glucose',
          measuredAt: '2026-12-10T07:00:00.000Z',
          glucose: 96,
          glucoseMealContext: 'fasting',
          bpSystolic: null,
          bpDiastolic: null,
          pulse: null,
        }),
        reading({
          kind: 'glucose',
          measuredAt: '2026-12-10T12:00:00.000Z',
          glucose: 140,
          glucoseMealContext: 'has_eaten',
          bpSystolic: null,
          bpDiastolic: null,
          pulse: null,
        }),
        reading({
          kind: 'glucose',
          measuredAt: '2026-12-10T18:00:00.000Z',
          glucose: 118,
          glucoseMealContext: null,
          bpSystolic: null,
          bpDiastolic: null,
          pulse: null,
        }),
        sleep('2026-12-11', '2026-12-11T06:30:00.000Z', 2),
      ],
      '2026-12-10',
      '2026-12-11'
    );
    const glucose = buildChartSeries(days, 'glucose');
    const sleepSeries = buildChartSeries(days, 'sleep_quality');

    expect(glucose.map((point) => point.glucoseContextLabel)).toEqual([
      'Fasting (reported)',
      'Has eaten',
      'Context unknown',
      null,
    ]);
    expect(sleepSeries[0].sleepQuality).toBeNull();
    expect(sleepSeries[1]).toMatchObject({
      dateKey: '2026-12-11',
      sleepQuality: 2,
      sleepLabel: 'Bad',
      timeLabel: '07:30',
    });
  });

  it('counts days and labels single, same-year and cross-year ranges', () => {
    expect(dayCountBetween('2026-12-10', '2026-12-12')).toBe(3);
    expect(dayCountBetween('2026-12-12', '2026-12-10')).toBe(0);
    expect(dateKeysBetween('2026-12-30', '2027-01-02')).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
    expect(reportRangeLabel('2026-12-13', '2026-12-13')).toBe(
      'Sun 13 Dec 2026'
    );
    expect(reportRangeLabel('2026-12-08', '2026-12-14')).toBe(
      'Tue 8 Dec – Mon 14 Dec 2026'
    );
    expect(reportRangeLabel('2026-12-30', '2027-01-02')).toBe(
      'Wed 30 Dec 2026 – Sat 2 Jan 2027'
    );
    expect(gapDateLabel('2026-12-10', '2026-12-11')).toBe(
      'Thu 10 Dec – Fri 11 Dec 2026'
    );
  });
});
