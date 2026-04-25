import React, { useState, useEffect } from 'react';
import { format, subDays, parseISO } from 'date-fns';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Brush } from 'recharts';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { useAuth } from '../contexts/AuthContext';
import { healthDataService } from '../services/healthData';
import { UserVital } from '../types';
import { toast } from 'react-hot-toast';

const Reports: React.FC = () => {
  const ranges: { id: 'week' | 'month' | '3months' | 'custom'; label: string }[] = [
    { id: 'week', label: 'Last 7 Days' },
    { id: 'month', label: 'Last 30 Days' },
    { id: '3months', label: 'Last 3 Months' },
    { id: 'custom', label: 'Custom Range' }
  ];

  const { user } = useAuth();
  const [dateRange, setDateRange] = useState<'week' | 'month' | '3months' | 'custom'>('week');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [vitals, setVitals] = useState<UserVital[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fetchVitals = async () => {
      if (!user) return;

      try {
        setIsLoading(true);
        setError(null);

        let startDate, endDate;

        switch (dateRange) {
          case 'week':
            startDate = subDays(new Date(), 7);
            endDate = new Date();
            break;
          case 'month':
            startDate = subDays(new Date(), 30);
            endDate = new Date();
            break;
          case '3months':
            startDate = subDays(new Date(), 90);
            endDate = new Date();
            break;
          case 'custom':
            if (customStart && customEnd) {
              startDate = new Date(customStart);
              endDate = new Date(customEnd);
            } else {
              return; // Don't fetch if custom dates aren't set
            }
            break;
        }

        // Format dates as YYYY-MM-DD
        const startStr = startDate.toISOString().split('T')[0];
        const endStr = endDate.toISOString().split('T')[0];

        const fetchedVitals = await healthDataService.getVitals(user.id, startStr, endStr);
        setVitals(fetchedVitals);
      } catch (err) {
        console.error('Error fetching vitals:', err);
        setError('Failed to load health reports');
        toast.error('Could not load your health reports');
      } finally {
        setIsLoading(false);
      }
    };

    fetchVitals();
  }, [user, dateRange, customStart, customEnd]);

  // Format data for charts
  const bloodPressureData = vitals
    .filter(vital => vital.bpSystolic !== undefined && vital.bpDiastolic !== undefined)
    .map(vital => ({
      date: format(parseISO(vital.date), 'MMM dd'),
      systolic: vital.bpSystolic,
      diastolic: vital.bpDiastolic
    }));

  const glucoseData = vitals
    .filter(vital => vital.glucose !== undefined)
    .map(vital => ({
      date: format(parseISO(vital.date), 'MMM dd'),
      glucose: vital.glucose
    }));

  const sleepData = vitals
    .filter(vital => vital.sleepHours !== undefined)
    .map(vital => ({
      date: format(parseISO(vital.date), 'MMM dd'),
      sleepHours: vital.sleepHours
    }));

  if (!user) {
    return (
      <div className="p-4 text-center">
        <h1 className="text-2xl font-bold text-gray-900 mb-4">Please Log In</h1>
        <p className="text-gray-600 mb-4">To access your health reports</p>
        <a
          href="/login"
          className="inline-block bg-blue-600 text-white px-6 py-3 rounded-lg font-medium hover:bg-blue-700"
        >
          Sign In
        </a>
      </div>
    );
  }

  return (
    <div className="p-4 max-w-4xl mx-auto">
      <h1 className="text-2xl font-bold text-gray-900 mb-6">Health Reports</h1>

      {/* Date Range Selector */}
      <div className="mb-6 p-4 bg-white rounded-xl shadow-sm border border-gray-200">
        <h2 className="text-lg font-semibold text-gray-900 mb-3">Select Time Range</h2>
        <div className="flex flex-wrap gap-2 mb-4">
          {ranges.map((range) => (
            <button
              key={range.id}
              className={`px-4 py-2 rounded-lg text-sm font-medium ${dateRange === range.id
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
                onChange={(e) => setCustomStart(e.target.value)}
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
                onChange={(e) => setCustomEnd(e.target.value)}
                className="w-full"
              />
            </div>
          </div>
        )}
      </div>

      {/* Loading state */}
      {isLoading && (
        <div className="flex justify-center items-center py-12">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
        </div>
      )}

      {/* Error state */}
      {error && (
        <div className="bg-red-100 border border-red-400 text-red-700 px-4 py-3 rounded mb-4">
          {error}
        </div>
      )}

      {/* Vital Reports */}
      {!isLoading && !error && (
        <div className="space-y-8">
          {/* Blood Pressure Chart */}
          <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-200">
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-lg font-semibold text-gray-900">Blood Pressure</h2>
              <Button variant="outline" size="sm">
                Export Data
              </Button>
            </div>
            <div className="h-80">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={bloodPressureData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#eee" />
                  <XAxis dataKey="date" />
                  <YAxis domain={[60, 140]} />
                  <Tooltip
                    formatter={(value) => [`${value} mmHg`, 'Value']}
                    labelFormatter={(label) => `Date: ${label}`}
                  />
                  <Line
                    type="monotone"
                    dataKey="systolic"
                    stroke="#3b82f6"
                    strokeWidth={2}
                    name="Systolic"
                    dot={{ r: 4 }}
                    activeDot={{ r: 6 }}
                  />
                  <Line
                    type="monotone"
                    dataKey="diastolic"
                    stroke="#ef4444"
                    strokeWidth={2}
                    name="Diastolic"
                    dot={{ r: 4 }}
                    activeDot={{ r: 6 }}
                  />
                  <Brush dataKey="date" height={30} stroke="#8884d8" />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <div className="mt-4 text-sm text-gray-500">
              <p>Target: Less than 120/80 mmHg</p>
            </div>
          </div>

          {/* Glucose Chart */}
          <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-200">
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-lg font-semibold text-gray-900">Glucose Levels</h2>
              <Button variant="outline" size="sm">
                Export Data
              </Button>
            </div>
            <div className="h-80">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={glucoseData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#eee" />
                  <XAxis dataKey="date" />
                  <YAxis domain={[70, 140]} />
                  <Tooltip
                    formatter={(value) => [`${value} mg/dL`, 'Value']}
                    labelFormatter={(label) => `Date: ${label}`}
                  />
                  <Line
                    type="monotone"
                    dataKey="glucose"
                    stroke="#10b981"
                    strokeWidth={2}
                    name="Glucose"
                    dot={{ r: 4 }}
                    activeDot={{ r: 6 }}
                  />
                  <Brush dataKey="date" height={30} stroke="#8884d8" />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <div className="mt-4 text-sm text-gray-500">
              <p>Target: 70-99 mg/dL (fasting)</p>
            </div>
          </div>

          {/* Sleep Chart */}
          <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-200">
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-lg font-semibold text-gray-900">Sleep Hours</h2>
              <Button variant="outline" size="sm">
                Export Data
              </Button>
            </div>
            <div className="h-80">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={sleepData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#eee" />
                  <XAxis dataKey="date" />
                  <YAxis domain={[0, 12]} />
                  <Tooltip
                    formatter={(value) => [`${value} hours`, 'Value']}
                    labelFormatter={(label) => `Date: ${label}`}
                  />
                  <Line
                    type="monotone"
                    dataKey="sleepHours"
                    stroke="#8b5cf6"
                    strokeWidth={2}
                    name="Sleep Hours"
                    dot={{ r: 4 }}
                    activeDot={{ r: 6 }}
                  />
                  <Brush dataKey="date" height={30} stroke="#8884d8" />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <div className="mt-4 text-sm text-gray-500">
              <p>Target: 7-9 hours per night</p>
            </div>
          </div>
        </div>
      )}

      {/* Doctor Share Section */}
      <div className="mt-8 bg-blue-50 p-6 rounded-xl border border-blue-200">
        <h2 className="text-lg font-semibold text-gray-900 mb-3">Share with Your Doctor</h2>
        <p className="text-gray-700 mb-4">
          Generate a comprehensive report to share with your healthcare provider.
          The report will include all tracked vitals for the selected time period.
        </p>
        <div className="flex flex-wrap gap-3">
          <Button className="bg-blue-600 hover:bg-blue-700 text-white">
            Generate PDF Report
          </Button>
          <Button variant="outline">
            Email Report
          </Button>
          <Button variant="outline">
            Print Report
          </Button>
        </div>
      </div>
    </div>
  );
};

export default Reports;