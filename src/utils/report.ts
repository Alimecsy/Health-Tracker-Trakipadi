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
  /** Unique x-axis key so repeated readings on one day get their own slot. */
  pointKey: string;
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

function emptyChartPoint(dateKey: string): ReportChartPoint {
  return {
    pointKey: `gap-${dateKey}`,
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
  dateKey: string
): ReportChartPoint {
  return {
    pointKey: observation.id,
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
 * Chart points use real readings, so multiple readings on one day are kept.
 * A day with no reading contributes one all-null point: the line breaks
 * there instead of joining across the gap or dropping to zero.
 */
export function buildChartSeries(
  days: ReportDay[],
  kind: ObservationKind
): ReportChartPoint[] {
  return days.flatMap((day) => {
    const readings = day.observations.filter(
      (observation) => observation.kind === kind
    );

    if (readings.length === 0) {
      return [emptyChartPoint(day.dateKey)];
    }

    return readings.map((observation) => chartPoint(observation, day.dateKey));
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
