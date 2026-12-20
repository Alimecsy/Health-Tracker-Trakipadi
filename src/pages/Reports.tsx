import React, { useEffect, useState } from 'react';
import {
  Brush,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Input } from '../components/ui/Input';
import { useAuth } from '../contexts/AuthContext';
import { healthDataService } from '../services/healthData';
import { Observation } from '../types';
import { toast } from 'react-hot-toast';
import {
  addDaysToDateKey,
  dayEndIso,
  dayStartIso,
  formatDateKey,
  observationDateKey,
  todayDateKey,
} from '../utils/time';

type RangeId = 'week' | 'month' | '3months' | 'custom';

const RANGES: { id: RangeId; label: string }[] = [
  { id: 'week', label: 'Last 7 Days' },
  { id: 'month', label: 'Last 30 Days' },
  { id: '3months', label: 'Last 3 Months' },
  { id: 'custom', label: 'Custom Range' },
];

function chartDate(observation: Observation): string {
  return formatDateKey(observationDateKey(observation));
}

interface ReportSnapshot {
  accountId: string;
  profileId: string;
  observations: Observation[];
}

const Reports: React.FC = () => {
  const { user, activeProfile } = useAuth();
  const [dateRange, setDateRange] = useState<RangeId>('week');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [reportSnapshot, setReportSnapshot] = useState<ReportSnapshot | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user || !activeProfile) {
      setReportSnapshot(null);
      setError(null);
      setIsLoading(false);
      return;
    }

    if (dateRange === 'custom' && (!customStart || !customEnd)) {
      // An unfinished range has no report. Clear the previous profile's
      // charts instead of leaving them under the new heading.
      setReportSnapshot(null);
      setError(null);
      setIsLoading(false);
      return;
    }

    let startDate: string;
    let endDate: string;

    if (dateRange === 'custom') {
      // Sending exact local-day boundaries keeps a late-evening reading on
      // the correct Lagos date instead of shifting it into the next UTC day.
      startDate = dayStartIso(customStart);
      endDate = dayEndIso(customEnd);
    } else {
      const days = dateRange === 'week' ? 7 : dateRange === 'month' ? 30 : 90;
      const todayKey = todayDateKey();
      startDate = dayStartIso(addDaysToDateKey(todayKey, -(days - 1)));
      endDate = dayEndIso(todayKey);
    }

    let cancelled = false;

    const fetchReadings = async () => {
      setIsLoading(true);
      setError(null);
      setReportSnapshot(null);

      try {
        const fetched = await healthDataService.getObservations(
          { accountId: user.id, profileId: activeProfile.id },
          { startDate, endDate }
        );

        if (!cancelled) {
          setReportSnapshot({
            accountId: user.id,
            profileId: activeProfile.id,
            observations: [...fetched].sort(
              (left, right) =>
                new Date(left.measuredAt).getTime() - new Date(right.measuredAt).getTime()
            ),
          });
        }
      } catch (err) {
        if (!cancelled) {
          setReportSnapshot(null);
          setError(
            err instanceof Error ? err.message : 'Failed to load health reports'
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
  }, [user, activeProfile, dateRange, customStart, customEnd]);

  if (!user) return null;

  if (!activeProfile) {
    return (
      <div className="p-4 text-center">
        <h1 className="text-2xl font-bold text-gray-900 mb-4">No profile selected</h1>
        <p className="text-gray-600">Create or join a patient profile to see reports.</p>
      </div>
    );
  }

  const rangeIncomplete = dateRange === 'custom' && (!customStart || !customEnd);
  const observations =
    !rangeIncomplete &&
    reportSnapshot &&
    reportSnapshot.accountId === user.id &&
    reportSnapshot.profileId === activeProfile.id
      ? reportSnapshot.observations
      : [];

  const bloodPressureData = observations
    .filter((observation) => observation.kind === 'blood_pressure')
    .map((observation) => ({
      date: chartDate(observation),
      systolic: observation.bpSystolic,
      diastolic: observation.bpDiastolic,
    }));

  const glucoseData = observations
    .filter((observation) => observation.kind === 'glucose')
    .map((observation) => ({
      date: chartDate(observation),
      glucose: observation.glucose,
    }));

  const temperatureData = observations
    .filter((observation) => observation.kind === 'temperature')
    .map((observation) => ({
      date: chartDate(observation),
      temperature: observation.temperatureCelsius,
    }));

  const sleepData = observations
    .filter((observation) => observation.kind === 'sleep_quality')
    .slice()
    .sort((left, right) =>
      observationDateKey(left).localeCompare(observationDateKey(right))
    )
    .map((observation) => ({
      date: chartDate(observation),
      sleepQuality: observation.sleepQuality,
    }));

  return (
    <div className="p-4 max-w-4xl mx-auto">
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Health Reports</h1>
      <p className="text-gray-600 mb-6">{activeProfile.displayName}</p>

      <div className="mb-6 p-4 bg-white rounded-xl shadow-sm border border-gray-200">
        <h2 className="text-lg font-semibold text-gray-900 mb-3">Select Time Range</h2>
        <div className="flex flex-wrap gap-2 mb-4">
          {RANGES.map((range) => (
            <button
              key={range.id}
              className={`px-4 py-2 rounded-lg text-sm font-medium ${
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
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Start Date
              </label>
              <Input
                type="date"
                value={customStart}
                onChange={(event) => setCustomStart(event.target.value)}
                className="w-full"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                End Date
              </label>
              <Input
                type="date"
                value={customEnd}
                onChange={(event) => setCustomEnd(event.target.value)}
                className="w-full"
              />
            </div>
          </div>
        )}
      </div>

      {isLoading && (
        <div className="flex justify-center items-center py-12">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600" />
        </div>
      )}

      {error && (
        <div className="bg-red-100 border border-red-400 text-red-700 px-4 py-3 rounded mb-4">
          {error}
        </div>
      )}

      {!isLoading && !error && rangeIncomplete && (
        <div className="bg-gray-50 p-6 rounded-lg text-center text-gray-600">
          Choose both a start and end date to view this report.
        </div>
      )}

      {!isLoading && !error && !rangeIncomplete && observations.length === 0 && (
        <div className="bg-gray-50 p-6 rounded-lg text-center text-gray-600">
          No readings in this range.
        </div>
      )}

      {!isLoading && !error && observations.length > 0 && (
        <div className="space-y-8">
          {bloodPressureData.length > 0 && (
            <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-200">
              <h2 className="text-lg font-semibold text-gray-900 mb-4">Blood Pressure</h2>
              <div className="h-80">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={bloodPressureData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#eee" />
                    <XAxis dataKey="date" />
                    <YAxis domain={[60, 160]} />
                    <Tooltip formatter={(value) => [`${value} mmHg`, 'Value']} />
                    <Line
                      type="monotone"
                      dataKey="systolic"
                      stroke="#3b82f6"
                      strokeWidth={2}
                      name="Systolic"
                      dot={{ r: 4 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="diastolic"
                      stroke="#ef4444"
                      strokeWidth={2}
                      name="Diastolic"
                      dot={{ r: 4 }}
                    />
                    <Brush dataKey="date" height={30} stroke="#8884d8" />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {glucoseData.length > 0 && (
            <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-200">
              <h2 className="text-lg font-semibold text-gray-900 mb-4">Glucose</h2>
              <div className="h-80">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={glucoseData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#eee" />
                    <XAxis dataKey="date" />
                    <YAxis domain={[60, 200]} />
                    <Tooltip formatter={(value) => [`${value} mg/dL`, 'Value']} />
                    <Line
                      type="monotone"
                      dataKey="glucose"
                      stroke="#10b981"
                      strokeWidth={2}
                      name="Glucose"
                      dot={{ r: 4 }}
                    />
                    <Brush dataKey="date" height={30} stroke="#8884d8" />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {temperatureData.length > 0 && (
            <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-200">
              <h2 className="text-lg font-semibold text-gray-900 mb-4">Temperature</h2>
              <div className="h-80">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={temperatureData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#eee" />
                    <XAxis dataKey="date" />
                    <YAxis domain={[34, 42]} />
                    <Tooltip formatter={(value) => [`${value} °C`, 'Value']} />
                    <Line
                      type="monotone"
                      dataKey="temperature"
                      stroke="#f59e0b"
                      strokeWidth={2}
                      name="Temperature"
                      dot={{ r: 4 }}
                    />
                    <Brush dataKey="date" height={30} stroke="#8884d8" />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {sleepData.length > 0 && (
            <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-200">
              <h2 className="text-lg font-semibold text-gray-900 mb-4">Sleep Quality</h2>
              <div className="h-80">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={sleepData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#eee" />
                    <XAxis dataKey="date" />
                    <YAxis domain={[1, 5]} ticks={[1, 2, 3, 4, 5]} />
                    <Tooltip formatter={(value) => [`${value}/5`, 'Value']} />
                    <Line
                      type="monotone"
                      dataKey="sleepQuality"
                      stroke="#8b5cf6"
                      strokeWidth={2}
                      name="Sleep Quality"
                      dot={{ r: 4 }}
                    />
                    <Brush dataKey="date" height={30} stroke="#8884d8" />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default Reports;
