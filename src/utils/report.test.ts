import { describe, expect, it } from 'vitest';
import { Observation } from '../types';
import {
  buildChartScale,
  buildChartSeries,
  buildReportBlocks,
  buildReportDays,
  chartTickLabel,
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
    // Each point gets a stable key, and repeated readings keep distinct x
    // positions inside their day's shared slot.
    expect(new Set(series.map((point) => point.pointKey)).size).toBe(4);
    expect(series[0].dayIndex).toBe(0);
    expect(series[1].dayIndex).toBe(0);
    expect(series[0].x).not.toBe(series[1].x);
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

  it('uses one shared Lagos calendar scale across BP and sleep charts with gaps', () => {
    const days = buildReportDays(
      [
        // Two blood-pressure readings on day one, one sleep score per day,
        // then a full day with no reading, then another day.
        bloodPressure('2026-12-10T07:00:00.000Z', 122, 78, 68),
        bloodPressure('2026-12-10T19:00:00.000Z', 128, 82, 72),
        sleep('2026-12-10', '2026-12-10T05:30:00.000Z', 4),
        bloodPressure('2026-12-11T07:00:00.000Z', 124, 80, 70),
        sleep('2026-12-11', '2026-12-11T05:30:00.000Z', 3),
        bloodPressure('2026-12-13T07:00:00.000Z', 126, 80, 70),
        sleep('2026-12-13', '2026-12-13T05:30:00.000Z', 2),
      ],
      '2026-12-10',
      '2026-12-13'
    );
    const scale = buildChartScale(days);
    const bp = buildChartSeries(days, 'blood_pressure');
    const sleepSeries = buildChartSeries(days, 'sleep_quality');

    expect(scale.dateKeys).toEqual([
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
    ]);
    expect(scale.domain).toEqual([-0.5, 3.5]);
    expect(scale.ticks).toEqual([0, 1, 2, 3]);
    expect(chartTickLabel(scale, 0)).toBe('10 Dec');
    expect(chartTickLabel(scale, 3)).toBe('13 Dec');
    expect(chartTickLabel(scale, 1.5)).toBe('');

    // Day one has two distinct BP points inside the same day slot, while the
    // sleep chart has one point for that day. Both charts place day one at the
    // same calendar position rather than the BP chart widening it.
    const bpDayOne = bp.filter((point) => point.dayIndex === 0);
    expect(bpDayOne).toHaveLength(2);
    expect(bpDayOne[0].x).not.toBe(bpDayOne[1].x);
    expect(bpDayOne.every((point) => Math.abs(point.x) <= 0.5)).toBe(true);
    const sleepDayOne = sleepSeries.filter((point) => point.dayIndex === 0);
    expect(sleepDayOne).toHaveLength(1);
    expect(sleepDayOne[0].x).toBe(0);

    // The gap on 12 December is an identical null point at x=2 in both series.
    const bpGap = bp.find((point) => point.dayIndex === 2);
    const sleepGap = sleepSeries.find((point) => point.dayIndex === 2);
    expect(bpGap).toMatchObject({
      dateKey: '2026-12-12',
      x: 2,
      systolic: null,
      diastolic: null,
      pulse: null,
    });

  it('spaces short-range ticks so phone labels do not collide', () => {
    const startKey = '2026-12-10';
    const endKey = '2026-12-16';
    const days = buildReportDays([], startKey, endKey);
    const scale = buildChartScale(days);

    expect(scale.dateKeys).toHaveLength(7);
    expect(scale.ticks).toEqual([0, 2, 4, 6]);
    expect(scale.ticks[0]).toBe(0);
    expect(scale.ticks[scale.ticks.length - 1]).toBe(6);
    for (let index = 1; index < scale.ticks.length; index += 1) {
      expect(scale.ticks[index] - scale.ticks[index - 1]).toBeGreaterThanOrEqual(2);
    }
    expect(scale.ticks.map((tick) => chartTickLabel(scale, tick))).toEqual([
      '10 Dec',
      '12 Dec',
      '14 Dec',
      '16 Dec',
    ]);
  });
    expect(sleepGap).toMatchObject({
      dateKey: '2026-12-12',
      x: 2,
      sleepQuality: null,
      sleepLabel: null,
    });

    // Later days line up at the same x in both charts despite day one having
    // an extra BP reading.
    expect(bp.find((point) => point.dayIndex === 1)?.x).toBe(1);
    expect(sleepSeries.find((point) => point.dayIndex === 1)?.x).toBe(1);
    expect(bp.find((point) => point.dayIndex === 3)?.x).toBe(3);
    expect(sleepSeries.find((point) => point.dayIndex === 3)?.x).toBe(3);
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
