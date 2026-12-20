import React, { useEffect, useMemo, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Printer } from 'lucide-react';
import { Input } from '../components/ui/Input';
import { useAuth } from '../contexts/AuthContext';
import { healthDataService } from '../services/healthData';
import { Observation, ObservationKind } from '../types';
import { toast } from 'react-hot-toast';
import {
  addDaysToDateKey,
  dayEndIso,
  dayStartIso,
  formatDateKeyWithYear,
  formatDateTimeInZone,
  formatShortDateKey,
  formatTimeInZone,
  observationDateKey,
  todayDateKey,
} from '../utils/time';
import {
  REPORT_MAX_DAYS,
  ReportBlock,
  ReportChartPoint,
  buildChartScale,
  buildChartSeries,
  buildReportBlocks,
  buildReportDays,
  chartTickLabel,
  dayCountBetween,
  gapDateLabel,
  glucoseContextLabel,
  hasKindReadings,
  reportRangeLabel,
  sleepQualityLabel,
} from '../utils/report';

type RangeId = 'week' | 'month' | '3months' | 'custom';

const RANGES: { id: RangeId; label: string }[] = [
  { id: 'week', label: 'Last 7 Days' },
  { id: 'month', label: 'Last 30 Days' },
  { id: '3months', label: 'Last 3 Months' },
  { id: 'custom', label: 'Custom Range' },
];

interface RangeSelection {
  startKey: string;
  endKey: string;
}

interface ReportSnapshot {
  accountId: string;
  profileId: string;
  startKey: string;
  endKey: string;
  generatedAt: string;
  observations: Observation[];
  unconfirmedCount: number;
}

const EMPTY_OBSERVATIONS: Observation[] = [];

function resolveRange(
  dateRange: RangeId,
  customStart: string,
  customEnd: string
): RangeSelection | null {
  if (dateRange === 'custom') {
    if (!customStart || !customEnd) return null;
    return { startKey: customStart, endKey: customEnd };
  }

  const days = dateRange === 'week' ? 7 : dateRange === 'month' ? 30 : 90;
  const endKey = todayDateKey();
  return { startKey: addDaysToDateKey(endKey, -(days - 1)), endKey };
}

const KIND_LABELS: Record<ObservationKind, string> = {
  blood_pressure: 'Blood pressure',
  glucose: 'Blood sugar',
  temperature: 'Temperature',
  sleep_quality: 'Sleep',
};

type ContextTone = 'fasting' | 'eaten' | 'unknown' | null;

interface ReadingDetails {
  label: string;
  value: string;
  unit: string | null;
  detail: string | null;
  context: string | null;
  contextTone: ContextTone;
  timeLine: string;
}

function readingDetails(observation: Observation): ReadingDetails {
  const author = observation.authorName ? ` · ${observation.authorName}` : '';
  const measuredTime = formatTimeInZone(observation.measuredAt);

  switch (observation.kind) {
    case 'blood_pressure':
      return {
        label: KIND_LABELS.blood_pressure,
        value: `${observation.bpSystolic ?? '—'}/${observation.bpDiastolic ?? '—'}`,
        unit: 'mmHg',
        detail: observation.pulse ? `Pulse ${observation.pulse} bpm` : null,
        context: null,
        contextTone: null,
        timeLine: `${measuredTime}${author}`,
      };
    case 'glucose':
      return {
        label: KIND_LABELS.glucose,
        value: observation.glucose === null ? '—' : String(observation.glucose),
        unit: 'mg/dL',
        detail: null,
        context: glucoseContextLabel(observation.glucoseMealContext),
        contextTone:
          observation.glucoseMealContext === 'fasting'
            ? 'fasting'
            : observation.glucoseMealContext === 'has_eaten'
              ? 'eaten'
              : 'unknown',
        timeLine: `${measuredTime}${author}`,
      };
    case 'temperature':
      return {
        label: KIND_LABELS.temperature,
        value:
          observation.temperatureCelsius === null
            ? '—'
            : String(observation.temperatureCelsius),
        unit: '°C',
        detail: null,
        context: null,
        contextTone: null,
        timeLine: `${measuredTime}${author}`,
      };
    case 'sleep_quality':
      return {
        label: KIND_LABELS.sleep_quality,
        value: sleepQualityLabel(observation.sleepQuality) ?? '—',
        unit:
          observation.sleepQuality === null
            ? null
            : `${observation.sleepQuality}/5`,
        detail: null,
        context: null,
        contextTone: null,
        // The day heading is the waking date, but spelling it out on the row
        // keeps a catch-up entry from looking like it belongs to the next day.
        timeLine: `Woke ${formatShortDateKey(
          observation.wakingDate ?? observationDateKey(observation)
        )} · entered ${measuredTime}${author}`,
      };
    default:
      return {
        label: 'Reading',
        value: '—',
        unit: null,
        detail: null,
        context: null,
        contextTone: null,
        timeLine: measuredTime,
      };
  }
}

const contextStyles: Record<Exclude<ContextTone, null>, string> = {
  fasting: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  eaten: 'border-amber-200 bg-amber-50 text-amber-900',
  unknown: 'border-gray-200 bg-gray-50 text-gray-700',
};

const ChartCard: React.FC<{
  title: string;
  note: string;
  legend?: React.ReactNode;
  testId: string;
  children: React.ReactNode;
}> = ({ title, note, legend, testId, children }) => (
  <div className="break-inside-avoid rounded-xl border border-gray-200 bg-white p-4 shadow-sm print:shadow-none">
    <h3 className="text-lg font-semibold text-gray-900">{title}</h3>
    <p className="mb-3 text-sm text-gray-600">{note}</p>
    {legend}
    <div className="report-chart h-64" data-testid={testId}>
      {children}
    </div>
  </div>
);

// One source for the blood-pressure line colours so the visible chart key
// always matches the plotted lines on screen and on paper, where there is
// no interactive tooltip to name them.
const BP_LINE_COLORS = {
  systolic: '#1d4ed8',
  diastolic: '#dc2626',
  pulse: '#b45309',
} as const;

const BloodPressureKey: React.FC<{ hasPulse: boolean }> = ({ hasPulse }) => (
  <ul
    aria-label="Blood pressure and pulse chart key"
    data-testid="blood-pressure-key"
    className="mb-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm font-medium text-gray-800"
  >
    <li className="flex items-center gap-2">
      <span
        aria-hidden="true"
        className="inline-block h-[3px] w-7 shrink-0 rounded-full"
        style={{ backgroundColor: BP_LINE_COLORS.systolic }}
      />
      Systolic (mmHg)
    </li>
    <li className="flex items-center gap-2">
      <span
        aria-hidden="true"
        className="inline-block h-[3px] w-7 shrink-0 rounded-full"
        style={{ backgroundColor: BP_LINE_COLORS.diastolic }}
      />
      Diastolic (mmHg)
    </li>
    {hasPulse && (
      <li className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className="inline-block h-[3px] w-7 shrink-0 rounded-full"
          style={{ backgroundColor: BP_LINE_COLORS.pulse }}
        />
        Pulse (bpm, right axis)
      </li>
    )}
  </ul>
);

const chartLabel = (
  label: React.ReactNode,
  payload: Array<{ payload?: ReportChartPoint }>
): React.ReactNode => {
  const point = payload?.[0]?.payload;
  if (!point) return label;
  return point.timeLabel
    ? `${point.fullDateLabel} at ${point.timeLabel}`
    : point.fullDateLabel;
};

// Every chart uses the same card width, margins and y-axis reservation, so the
// shared numeric local-date axis lands at the same horizontal pixels on screen
// and in print. A right-side pulse axis takes the same 44px the other charts
// reserve with margin instead, so the plotting area width never changes.
const CHART_MARGIN = { top: 5, right: 44, bottom: 5, left: 0 };
const CHART_Y_AXIS_WIDTH = 44;

function chartMargin(hasRightAxis: boolean) {
  return hasRightAxis ? { ...CHART_MARGIN, right: 0 } : CHART_MARGIN;
}

const glucoseFormatter = (
  value: unknown,
  _name: unknown,
  item: { payload?: ReportChartPoint }
): [string, string] => {
  const context = item?.payload?.glucoseContextLabel;
  return [
    `${value} mg/dL${context ? ` · ${context}` : ''}`,
    'Blood sugar',
  ];
};

const sleepFormatter = (
  value: unknown,
  _name: unknown,
  item: { payload?: ReportChartPoint }
): [string, string] => {
  const label = item?.payload?.sleepLabel;
  return [`${value}/5${label ? ` · ${label}` : ''}`, 'Sleep quality'];
};

const Reports: React.FC = () => {
  const { user, activeProfile } = useAuth();
  const [dateRange, setDateRange] = useState<RangeId>('week');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [reportSnapshot, setReportSnapshot] = useState<ReportSnapshot | null>(
    null
  );
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const selection = resolveRange(dateRange, customStart, customEnd);
  const startKey = selection?.startKey ?? null;
  const endKey = selection?.endKey ?? null;
  const rangeIncomplete = selection === null;
  const rangeInvalid = Boolean(startKey && endKey && startKey > endKey);
  const rangeTooLong = Boolean(
    startKey && endKey && dayCountBetween(startKey, endKey) > REPORT_MAX_DAYS
  );

  // Depend on stable ids rather than the profile object: a routine membership
  // refresh replaces the profile object but must not fetch the same report
  // twice or discard a load that is already in flight.
  const accountId = user?.id ?? null;
  const profileId = activeProfile?.id ?? null;

  useEffect(() => {
    if (!accountId || !profileId) {
      setReportSnapshot(null);
      setError(null);
      setIsLoading(false);
      return;
    }

    if (!startKey || !endKey || rangeInvalid || rangeTooLong) {
      // An unfinished, inverted or oversized range has no report. Clear the
      // previous profile's charts instead of leaving them under the new heading.
      setReportSnapshot(null);
      setError(null);
      setIsLoading(false);
      return;
    }

    let cancelled = false;

    const fetchReadings = async () => {
      setIsLoading(true);
      setError(null);
      setReportSnapshot(null);

      try {
        // Exact local-day boundaries keep a late-evening reading on the
        // correct Lagos date instead of shifting it into the next UTC day.
        // This method retrieves every page and refuses cached partial history,
        // so an offline or interrupted load never looks like empty dates.
        const { observations: fetched, unconfirmedCount } =
          await healthDataService.getReportObservations(
            { accountId, profileId },
            { startDate: dayStartIso(startKey), endDate: dayEndIso(endKey) }
          );

        if (cancelled) return;

        // A report is a record of confirmed readings. A queued or rejected
        // local copy stays on Today, but it must not look like saved history.
        const serverBacked = fetched.filter(
          (observation) => !observation.id.startsWith('local_')
        );

        setReportSnapshot({
          accountId,
          profileId,
          startKey,
          endKey,
          generatedAt: new Date().toISOString(),
          observations: serverBacked.slice().sort(
            (left, right) =>
              new Date(left.measuredAt).getTime() -
              new Date(right.measuredAt).getTime()
          ),
          unconfirmedCount,
        });
      } catch (err) {
        if (!cancelled) {
          setReportSnapshot(null);
          setError(
            err instanceof Error
              ? err.message
              : 'Failed to load health reports'
          );
          toast.error('Could not load the health report');
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    void fetchReadings();

    return () => {
      cancelled = true;
    };
  }, [accountId, profileId, startKey, endKey, rangeInvalid, rangeTooLong]);

  const snapshotMatches = Boolean(
    user &&
      activeProfile &&
      reportSnapshot &&
      reportSnapshot.accountId === user.id &&
      reportSnapshot.profileId === activeProfile.id &&
      reportSnapshot.startKey === startKey &&
      reportSnapshot.endKey === endKey
  );

  const observations = snapshotMatches
    ? reportSnapshot?.observations ?? EMPTY_OBSERVATIONS
    : EMPTY_OBSERVATIONS;

  const days = useMemo(
    () =>
      snapshotMatches && startKey && endKey
        ? buildReportDays(observations, startKey, endKey)
        : [],
    [snapshotMatches, observations, startKey, endKey]
  );

  const blocks = useMemo(() => buildReportBlocks(days), [days]);
  const chartScale = useMemo(() => buildChartScale(days), [days]);
  const bloodPressureSeries = useMemo(
    () => buildChartSeries(days, 'blood_pressure'),
    [days]
  );
  const glucoseSeries = useMemo(() => buildChartSeries(days, 'glucose'), [days]);
  const temperatureSeries = useMemo(
    () => buildChartSeries(days, 'temperature'),
    [days]
  );
  const sleepSeries = useMemo(
    () => buildChartSeries(days, 'sleep_quality'),
    [days]
  );

  if (!user) return null;

  if (!activeProfile) {
    return (
      <div className="p-4 text-center">
        <h1 className="text-2xl font-bold text-gray-900 mb-4">
          No profile selected
        </h1>
        <p className="text-gray-600">
          Create or join a patient profile to see reports.
        </p>
      </div>
    );
  }

  const reportReady = snapshotMatches && !isLoading && !error;
  const canPrint =
    reportReady && !rangeIncomplete && !rangeInvalid && !rangeTooLong;
  const showLoading =
    !rangeIncomplete &&
    !rangeInvalid &&
    !rangeTooLong &&
    (isLoading || (!snapshotMatches && !error));
  const rangeLabel =
    startKey && endKey && !rangeInvalid
      ? reportRangeLabel(startKey, endKey)
      : null;
  const preparedLabel =
    reportReady && reportSnapshot
      ? formatDateTimeInZone(reportSnapshot.generatedAt)
      : null;

  const hasBloodPressure = hasKindReadings(days, 'blood_pressure');
  const hasGlucose = hasKindReadings(days, 'glucose');
  const hasTemperature = hasKindReadings(days, 'temperature');
  const hasSleep = hasKindReadings(days, 'sleep_quality');
  const hasPulse = bloodPressureSeries.some((point) => point.pulse !== null);

  return (
    <div className="mx-auto max-w-4xl p-4 print:max-w-none print:p-0">
      <header className="mb-6">
        <p className="text-xs font-semibold uppercase tracking-wide text-blue-700">
          Elder Care Health Tracker
        </p>
        <h1 className="text-2xl font-bold text-gray-900">Health report</h1>
        <p className="text-lg font-semibold text-gray-900">
          {activeProfile.displayName}
        </p>
        {rangeLabel && <p className="text-base text-gray-700">{rangeLabel}</p>}
        {preparedLabel && (
          <p className="text-sm text-gray-600">
            Prepared {preparedLabel} · Africa/Lagos
          </p>
        )}
      </header>

      <div className="mb-6 rounded-xl border border-gray-200 bg-white p-4 shadow-sm print:hidden">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-gray-900">
            Select time range
          </h2>
          <button
            type="button"
            onClick={() => {
              if (canPrint) window.print();
            }}
            disabled={!canPrint}
            aria-disabled={!canPrint}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-base font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-gray-300 disabled:text-gray-600"
          >
            <Printer size={20} aria-hidden="true" />
            Print report
          </button>
        </div>

        <div className="mb-4 flex flex-wrap gap-2">
          {RANGES.map((range) => (
            <button
              key={range.id}
              type="button"
              className={`min-h-[44px] rounded-lg px-4 py-2 text-base font-medium ${
                dateRange === range.id
                  ? 'bg-blue-600 text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
              onClick={() => setDateRange(range.id)}
            >
              {range.label}
            </button>
          ))}
        </div>

        {dateRange === 'custom' && (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label
                htmlFor="report-start-date"
                className="mb-1 block text-base font-medium text-gray-700"
              >
                Start Date
              </label>
              <Input
                id="report-start-date"
                type="date"
                value={customStart}
                onChange={(event) => setCustomStart(event.target.value)}
                className="h-12 w-full text-base"
              />
            </div>
            <div>
              <label
                htmlFor="report-end-date"
                className="mb-1 block text-base font-medium text-gray-700"
              >
                End Date
              </label>
              <Input
                id="report-end-date"
                type="date"
                value={customEnd}
                onChange={(event) => setCustomEnd(event.target.value)}
                className="h-12 w-full text-base"
              />
            </div>
          </div>
        )}
      </div>

      {showLoading && (
        <div className="flex items-center justify-center py-12">
          <div className="h-12 w-12 animate-spin rounded-full border-b-2 border-blue-600" />
          <span className="sr-only">Loading report</span>
        </div>
      )}

      {error && (
        <section
          role="alert"
          aria-labelledby="report-unavailable-heading"
          className="mb-4 rounded-xl border border-red-300 bg-red-50 p-4"
        >
          <h2
            id="report-unavailable-heading"
            className="text-lg font-semibold text-red-900"
          >
            Report unavailable
          </h2>
          <p className="mt-1 text-base text-red-800">{error}</p>
          {rangeLabel && (
            <p className="mt-2 text-base text-red-800">
              {rangeLabel}: these dates are unavailable, not confirmed days
              without readings. No report or printout is produced until the
              full range loads from the server.
            </p>
          )}
        </section>
      )}

      {!isLoading && !error && rangeIncomplete && (
        <div className="rounded-lg bg-gray-50 p-6 text-center text-gray-600">
          Choose both a start and end date to view this report.
        </div>
      )}

      {!isLoading && !error && rangeInvalid && (
        <div className="rounded-lg bg-gray-50 p-6 text-center text-gray-600">
          The start date must be on or before the end date.
        </div>
      )}

      {!isLoading && !error && rangeTooLong && (
        <div className="rounded-lg bg-gray-50 p-6 text-center text-gray-600">
          Choose a range of {REPORT_MAX_DAYS} days or less for a printable
          report.
        </div>
      )}

      {reportReady && !rangeIncomplete && !rangeInvalid && !rangeTooLong && (
        <div className="space-y-8">
          {reportSnapshot && reportSnapshot.unconfirmedCount > 0 && (
            <p
              role="status"
              className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-base text-amber-900"
            >
              {reportSnapshot.unconfirmedCount === 1
                ? '1 reading on this device is'
                : `${reportSnapshot.unconfirmedCount} readings on this device are`}{' '}
              not yet saved to the server and are not included in this report.
            </p>
          )}

          {observations.length === 0 ? (
            <div className="rounded-lg bg-gray-50 p-6 text-center text-gray-600">
              No saved readings in this range.
            </div>
          ) : (
            <>
              <section aria-labelledby="trends-heading" className="space-y-4">
                <div>
                  <h2
                    id="trends-heading"
                    className="text-xl font-semibold text-gray-900"
                  >
                    Trends
                  </h2>
                  <p className="text-sm text-gray-600">
                    Charts use the same local dates. A break in a line means no
                    reading was recorded, not a zero.
                  </p>
                </div>

                {hasBloodPressure && (
                  <ChartCard
                    title="Blood pressure and pulse"
                    note={`Systolic and diastolic in mmHg${
                      hasPulse ? '; pulse in bpm on the right axis' : ''
                    }.`}
                    legend={<BloodPressureKey hasPulse={hasPulse} />}
                    testId="chart-blood-pressure"
                  >
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart
                        data={bloodPressureSeries}
                        margin={chartMargin(hasPulse)}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                        <XAxis
                          type="number"
                          dataKey="x"
                          domain={chartScale.domain}
                          ticks={chartScale.ticks}
                          tickFormatter={(value) =>
                            chartTickLabel(chartScale, value)
                          }
                          tick={{ fontSize: 12 }}
                          interval={0}
                        />
                        <YAxis
                          yAxisId="bp"
                          width={CHART_Y_AXIS_WIDTH}
                          tick={{ fontSize: 12 }}
                        />
                        {hasPulse && (
                          <YAxis
                            yAxisId="pulse"
                            orientation="right"
                            width={CHART_Y_AXIS_WIDTH}
                            tick={{ fontSize: 12 }}
                          />
                        )}
                        <Tooltip labelFormatter={chartLabel} />
                        <Line
                          yAxisId="bp"
                          type="monotone"
                          dataKey="systolic"
                          name="Systolic"
                          stroke={BP_LINE_COLORS.systolic}
                          strokeWidth={2}
                          dot={{ r: 3 }}
                          unit=" mmHg"
                          connectNulls={false}
                          isAnimationActive={false}
                        />
                        <Line
                          yAxisId="bp"
                          type="monotone"
                          dataKey="diastolic"
                          name="Diastolic"
                          stroke={BP_LINE_COLORS.diastolic}
                          strokeWidth={2}
                          dot={{ r: 3 }}
                          unit=" mmHg"
                          connectNulls={false}
                          isAnimationActive={false}
                        />
                        {hasPulse && (
                          <Line
                            yAxisId="pulse"
                            type="monotone"
                            dataKey="pulse"
                            name="Pulse"
                            stroke={BP_LINE_COLORS.pulse}
                            strokeWidth={2}
                            dot={{ r: 3 }}
                            unit=" bpm"
                            connectNulls={false}
                            isAnimationActive={false}
                          />
                        )}
                      </LineChart>
                    </ResponsiveContainer>
                  </ChartCard>
                )}

                {hasGlucose && (
                  <ChartCard
                    title="Blood sugar"
                    note="mg/dL. The tooltip and dated record show the reported context."
                    testId="chart-glucose"
                  >
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={glucoseSeries} margin={CHART_MARGIN}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                        <XAxis
                          type="number"
                          dataKey="x"
                          domain={chartScale.domain}
                          ticks={chartScale.ticks}
                          tickFormatter={(value) =>
                            chartTickLabel(chartScale, value)
                          }
                          tick={{ fontSize: 12 }}
                          interval={0}
                        />
                        <YAxis
                          width={CHART_Y_AXIS_WIDTH}
                          tick={{ fontSize: 12 }}
                        />
                        <Tooltip
                          labelFormatter={chartLabel}
                          formatter={glucoseFormatter}
                        />
                        <Line
                          type="monotone"
                          dataKey="glucose"
                          name="Blood sugar"
                          stroke="#047857"
                          strokeWidth={2}
                          dot={{ r: 3 }}
                          unit=" mg/dL"
                          connectNulls={false}
                          isAnimationActive={false}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </ChartCard>
                )}

                {hasTemperature && (
                  <ChartCard
                    title="Temperature"
                    note="°C."
                    testId="chart-temperature"
                  >
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={temperatureSeries} margin={CHART_MARGIN}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                        <XAxis
                          type="number"
                          dataKey="x"
                          domain={chartScale.domain}
                          ticks={chartScale.ticks}
                          tickFormatter={(value) =>
                            chartTickLabel(chartScale, value)
                          }
                          tick={{ fontSize: 12 }}
                          interval={0}
                        />
                        <YAxis
                          domain={[34, 42]}
                          width={CHART_Y_AXIS_WIDTH}
                          tick={{ fontSize: 12 }}
                        />
                        <Tooltip labelFormatter={chartLabel} />
                        <Line
                          type="monotone"
                          dataKey="temperature"
                          name="Temperature"
                          stroke="#ea580c"
                          strokeWidth={2}
                          dot={{ r: 3 }}
                          unit=" °C"
                          connectNulls={false}
                          isAnimationActive={false}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </ChartCard>
                )}

                {hasSleep && (
                  <ChartCard
                    title="Sleep quality"
                    note="1 = very bad, 3 = medium, 5 = very good. Filed under the waking date."
                    testId="chart-sleep"
                  >
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={sleepSeries} margin={CHART_MARGIN}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                        <XAxis
                          type="number"
                          dataKey="x"
                          domain={chartScale.domain}
                          ticks={chartScale.ticks}
                          tickFormatter={(value) =>
                            chartTickLabel(chartScale, value)
                          }
                          tick={{ fontSize: 12 }}
                          interval={0}
                        />
                        <YAxis
                          domain={[1, 5]}
                          ticks={[1, 2, 3, 4, 5]}
                          width={CHART_Y_AXIS_WIDTH}
                          tick={{ fontSize: 12 }}
                        />
                        <Tooltip
                          labelFormatter={chartLabel}
                          formatter={sleepFormatter}
                        />
                        <Line
                          type="monotone"
                          dataKey="sleepQuality"
                          name="Sleep quality"
                          stroke="#7c3aed"
                          strokeWidth={2}
                          dot={{ r: 3 }}
                          unit=" /5"
                          connectNulls={false}
                          isAnimationActive={false}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </ChartCard>
                )}
              </section>

              <section
                aria-labelledby="dated-record-heading"
                className="space-y-3"
              >
                <div>
                  <h2
                    id="dated-record-heading"
                    className="text-xl font-semibold text-gray-900"
                  >
                    Dated record
                  </h2>
                  <p className="text-sm text-gray-600">
                    Newest day first. Every reading keeps its exact local time,
                    values, units and author.
                  </p>
                </div>

                <ol className="space-y-3">
                  {blocks.map((block: ReportBlock) =>
                    block.kind === 'gap' ? (
                      <li
                        key={`gap-${block.startDateKey}-${block.endDateKey}`}
                        className="break-inside-avoid rounded-xl border border-dashed border-gray-300 bg-gray-50 p-4"
                      >
                        <p className="text-lg font-medium text-gray-800">
                          {gapDateLabel(
                            block.startDateKey,
                            block.endDateKey
                          )}
                        </p>
                        <p className="text-base text-gray-600">
                          No readings recorded
                        </p>
                      </li>
                    ) : (
                      <li
                        key={block.dateKey}
                        className="break-inside-avoid rounded-xl border border-gray-200 bg-white p-4 shadow-sm print:shadow-none"
                      >
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <h3 className="text-lg font-semibold text-gray-900">
                            {formatDateKeyWithYear(block.dateKey)}
                          </h3>
                          <span className="text-sm text-gray-500">
                            {block.observations.length}{' '}
                            {block.observations.length === 1
                              ? 'reading'
                              : 'readings'}
                          </span>
                        </div>

                        <ul className="mt-2 divide-y divide-gray-100">
                          {block.observations.map((observation) => {
                            const details = readingDetails(observation);
                            return (
                              <li
                                key={observation.id}
                                className="break-inside-avoid py-3"
                              >
                                <div className="flex items-start justify-between gap-3">
                                  <div className="min-w-0">
                                    <p className="text-base font-medium text-gray-900">
                                      {details.label}
                                    </p>
                                    <p className="text-sm text-gray-600">
                                      {details.timeLine}
                                    </p>
                                  </div>

                                  <div className="shrink-0 text-right">
                                    <p className="text-lg font-semibold text-gray-900">
                                      {details.value}
                                      {details.unit && (
                                        <span className="ml-1 text-sm font-normal text-gray-600">
                                          {details.unit}
                                        </span>
                                      )}
                                    </p>
                                    {details.detail && (
                                      <p className="text-sm text-gray-600">
                                        {details.detail}
                                      </p>
                                    )}
                                    {details.context && details.contextTone && (
                                      <span
                                        className={`mt-1 inline-block rounded-full border px-2 py-0.5 text-sm font-medium ${contextStyles[details.contextTone]}`}
                                      >
                                        {details.context}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      </li>
                    )
                  )}
                </ol>
              </section>
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default Reports;
