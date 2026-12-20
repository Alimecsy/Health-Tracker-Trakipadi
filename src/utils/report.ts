import { Observation, ObservationKind } from '../types';
import {
  SLEEP_QUALITY_LABELS,
  addDaysToDateKey,
  formatDateKey,
  formatDateKeyWithYear,
  formatShortDateKey,
  formatTimeInZone,
  observationDateKey,
} from './time';

/**
 * A printable report longer than a year is rarely useful and can produce a
 * very large page, so the range selector asks for a tighter window instead.
 */
export const REPORT_MAX_DAYS = 366;

export interface ReportDay {
  dateKey: string;
  observations: Observation[];
}

export type ReportBlock =
  | { kind: 'day'; dateKey: string; observations: Observation[] }
  | { kind: 'gap'; startDateKey: string; endDateKey: string };

export interface ReportChartPoint {
  /** Stable key for tooltips and lists; not the shared x-axis scale. */
  pointKey: string;
  /** Shared numeric position on the Lagos calendar day scale. */
  x: number;
  dayIndex: number;
  dateKey: string;
  dateLabel: string;
  fullDateLabel: string;
  timeLabel: string | null;
  systolic: number | null;
  diastolic: number | null;
  pulse: number | null;
  glucose: number | null;
  glucoseContextLabel: string | null;
  temperature: number | null;
  sleepQuality: number | null;
  sleepLabel: string | null;
}

export interface ReportChartScale {
  dateKeys: string[];
  /** Shared number-axis bounds so every chart plots the same days identically. */
  domain: [number, number];
  ticks: number[];
}

/** Number of calendar days in an inclusive range, or 0 when it is inverted. */
export function dayCountBetween(
  startDateKey: string,
  endDateKey: string
): number {
  if (startDateKey > endDateKey) return 0;
  const start = Date.parse(`${startDateKey}T00:00:00.000Z`);
  const end = Date.parse(`${endDateKey}T00:00:00.000Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) return 0;
  return Math.round((end - start) / 86_400_000) + 1;
}

/** Inclusive local calendar dates, capped so a typo cannot build a huge page. */
export function dateKeysBetween(
  startDateKey: string,
  endDateKey: string
): string[] {
  if (startDateKey > endDateKey) return [];
  const keys: string[] = [];
  let key = startDateKey;
  while (key <= endDateKey && keys.length < REPORT_MAX_DAYS) {
    keys.push(key);
    key = addDaysToDateKey(key, 1);
  }
  return keys;
}

/**
 * Group readings by the local day a reader should file them under. Sleep
 * belongs to its waking date; every other reading belongs to when it was
 * measured. Empty days stay in the result so a gap is not mistaken for zero.
 */
export function buildReportDays(
  observations: Observation[],
  startDateKey: string,
  endDateKey: string
): ReportDay[] {
  const byDate = new Map<string, Observation[]>();

  observations.forEach((observation) => {
    const dateKey = observationDateKey(observation);
    if (dateKey < startDateKey || dateKey > endDateKey) return;
    const existing = byDate.get(dateKey);
    if (existing) {
      existing.push(observation);
    } else {
      byDate.set(dateKey, [observation]);
    }
  });

  return dateKeysBetween(startDateKey, endDateKey).map((dateKey) => ({
    dateKey,
    observations: (byDate.get(dateKey) ?? []).slice().sort((left, right) => {
      const measured =
        new Date(left.measuredAt).getTime() -
        new Date(right.measuredAt).getTime();
      return measured !== 0
        ? measured
        : left.createdAt.localeCompare(right.createdAt);
    }),
  }));
}

/**
 * Turn the day list into the dated record, newest day first. Consecutive
 * empty days are folded into one explicit "no readings" block, which keeps a
 * long gap readable without hiding which dates it covers.
 */
export function buildReportBlocks(days: ReportDay[]): ReportBlock[] {
  const blocks: ReportBlock[] = [];
  let gapStart: string | null = null;
  let gapEnd: string | null = null;

  const flushGap = () => {
    if (gapStart !== null && gapEnd !== null) {
      blocks.push({ kind: 'gap', startDateKey: gapStart, endDateKey: gapEnd });
    }
    gapStart = null;
    gapEnd = null;
  };

  days.forEach((day) => {
    if (day.observations.length === 0) {
      if (gapStart === null) gapStart = day.dateKey;
      gapEnd = day.dateKey;
      return;
    }

    flushGap();
    blocks.push({
      kind: 'day',
      dateKey: day.dateKey,
      observations: day.observations,
    });
  });

  flushGap();
  return blocks.reverse();
}

export function glucoseContextLabel(context: string | null): string {
  if (context === 'fasting') return 'Fasting (reported)';
  if (context === 'has_eaten') return 'Has eaten';
  return 'Context unknown';
}

export function sleepQualityLabel(score: number | null): string | null {
  if (score === null) return null;
  return SLEEP_QUALITY_LABELS[score] ?? null;
}

export function hasKindReadings(
  days: ReportDay[],
  kind: ObservationKind
): boolean {
  return days.some((day) =>
    day.observations.some((observation) => observation.kind === kind)
  );
}

function evenlySpacedIndexes(dayCount: number, tickCount: number): number[] {
  if (tickCount <= 1) return [0];
  return Array.from({ length: tickCount }, (_, tick) =>
    Math.round((tick * (dayCount - 1)) / (tickCount - 1))
  );
}

function chartTickIndexes(dayCount: number, maxTicks = 5): number[] {
  if (dayCount <= 0) return [];
  if (dayCount <= 4) {
    return Array.from({ length: dayCount }, (_, index) => index);
  }

  // On a narrow phone chart, labels on neighbouring days collide. Prefer the
  // largest evenly spaced set (up to maxTicks) whose ticks are at least two
  // calendar days apart; both endpoints stay labelled.
  for (let tickCount = Math.min(maxTicks, dayCount); tickCount >= 2; tickCount -= 1) {
    const indexes = evenlySpacedIndexes(dayCount, tickCount);
    const spaced = indexes.every(
      (index, position) =>
        position === 0 || index - indexes[position - 1] >= 2
    );
    if (spaced) return indexes;
  }

  return [0, dayCount - 1];
}

/**
 * All charts share this scale from the same Lagos calendar day list. A day
 * occupies one integer slot; repeated readings spread slightly within that
 * slot instead of widening the day or shifting later days out of alignment.
 */
export function buildChartScale(days: ReportDay[]): ReportChartScale {
  const dateKeys = days.map((day) => day.dateKey);
  const lastIndex = Math.max(dateKeys.length - 1, 0);
  return {
    dateKeys,
    domain: [-0.5, lastIndex + 0.5],
    ticks: chartTickIndexes(dateKeys.length),
  };
}

/** Format a shared numeric tick back into its local calendar date label. */
export function chartTickLabel(
  scale: ReportChartScale,
  value: unknown
): string {
  const index = Number(value);
  if (!Number.isInteger(index)) return '';
  const dateKey = scale.dateKeys[index];
  return dateKey ? formatShortDateKey(dateKey) : '';
}

function withinDayOffset(index: number, count: number): number {
  if (count <= 1) return 0;
  const step = Math.min(0.3, 0.6 / (count - 1));
  return (index - (count - 1) / 2) * step;
}

function emptyChartPoint(
  dateKey: string,
  dayIndex: number
): ReportChartPoint {
  return {
    pointKey: `gap-${dateKey}`,
    x: dayIndex,
    dayIndex,
    dateKey,
    dateLabel: formatShortDateKey(dateKey),
    fullDateLabel: formatDateKeyWithYear(dateKey),
    timeLabel: null,
    systolic: null,
    diastolic: null,
    pulse: null,
    glucose: null,
    glucoseContextLabel: null,
    temperature: null,
    sleepQuality: null,
    sleepLabel: null,
  };
}

function chartPoint(
  observation: Observation,
  dateKey: string,
  dayIndex: number,
  x: number
): ReportChartPoint {
  return {
    pointKey: observation.id,
    x,
    dayIndex,
    dateKey,
    dateLabel: formatShortDateKey(dateKey),
    fullDateLabel: formatDateKeyWithYear(dateKey),
    timeLabel: formatTimeInZone(observation.measuredAt),
    systolic: observation.bpSystolic,
    diastolic: observation.bpDiastolic,
    pulse: observation.pulse,
    glucose: observation.glucose,
    glucoseContextLabel:
      observation.kind === 'glucose'
        ? glucoseContextLabel(observation.glucoseMealContext)
        : null,
    temperature: observation.temperatureCelsius,
    sleepQuality: observation.sleepQuality,
    sleepLabel: sleepQualityLabel(observation.sleepQuality),
  };
}

/**
 * Chart points use the shared calendar x position. Repeated readings on one
 * day stay distinct within that day's slot. A day with no reading contributes
 * one all-null point at the day's position, breaking the line across a gap
 * instead of joining it or plotting a zero.
 */
export function buildChartSeries(
  days: ReportDay[],
  kind: ObservationKind
): ReportChartPoint[] {
  return days.flatMap((day, dayIndex) => {
    const readings = day.observations.filter(
      (observation) => observation.kind === kind
    );

    if (readings.length === 0) {
      return [emptyChartPoint(day.dateKey, dayIndex)];
    }

    return readings.map((observation, index) =>
      chartPoint(
        observation,
        day.dateKey,
        dayIndex,
        dayIndex + withinDayOffset(index, readings.length)
      )
    );
  });
}

/** "Mon 8 Dec – Sun 14 Dec 2026" for the selected report range. */
export function reportRangeLabel(
  startDateKey: string,
  endDateKey: string
): string {
  if (startDateKey === endDateKey) {
    return formatDateKeyWithYear(startDateKey);
  }

  if (startDateKey.slice(0, 4) === endDateKey.slice(0, 4)) {
    return `${formatDateKey(startDateKey)} – ${formatDateKeyWithYear(
      endDateKey
    )}`;
  }

  return `${formatDateKeyWithYear(startDateKey)} – ${formatDateKeyWithYear(
    endDateKey
  )}`;
}

/** Label for a gap block, which may cover one day or several. */
export function gapDateLabel(
  startDateKey: string,
  endDateKey: string
): string {
  return reportRangeLabel(startDateKey, endDateKey);
}
