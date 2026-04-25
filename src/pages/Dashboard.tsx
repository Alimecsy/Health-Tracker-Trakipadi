import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, FileText, Calendar, Loader2 } from 'lucide-react';
import { VitalCard } from '../components/VitalCard';
import { useAuth } from '../contexts/AuthContext';
import { healthDataService } from '../services/healthData';
import { UserVital } from '../types';
import { toast } from 'react-hot-toast';

const Dashboard: React.FC = () => {
  const { user } = useAuth();
  const [recentVitals, setRecentVitals] = useState<UserVital[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fetchRecentVitals = async () => {
      if (!user) return;

      try {
        setIsLoading(true);
        // Get vitals from the last 7 days
        const sevenDaysAgo = new Date();
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
        const startDate = sevenDaysAgo.toISOString().split('T')[0];
        const endDate = new Date().toISOString().split('T')[0];

        const vitals = await healthDataService.getVitals(user.id, startDate, endDate);
        setRecentVitals(vitals.slice(0, 5)); // Get most recent 5
      } catch (err) {
        console.error('Error fetching vitals:', err);
        setError('Failed to load recent vitals');
        toast.error('Could not load your health data');
      } finally {
        setIsLoading(false);
      }
    };

    fetchRecentVitals();
  }, [user]);

  if (!user) {
    return (
      <div className="p-4 text-center">
        <h1 className="text-2xl font-bold text-gray-900 mb-4">Please Log In</h1>
        <p className="text-gray-600 mb-4">To access your health tracking dashboard</p>
        <Link
          to="/login"
          className="inline-block bg-blue-600 text-white px-6 py-3 rounded-lg font-medium hover:bg-blue-700"
        >
          Sign In
        </Link>
      </div>
    );
  }

  return (
    <div className="p-4">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900">Good morning, {user.name || 'User'}</h1>
        <p className="text-gray-600">Track your health vitals and share reports with your doctor</p>
      </div>

      {/* Quick Actions */}
      <div className="grid grid-cols-2 gap-4 mb-6">
        <Link
          to="/track-vitals"
          className="bg-white p-4 rounded-xl shadow-sm border border-gray-200 flex flex-col items-center justify-center"
        >
          <Activity className="w-8 h-8 text-blue-600 mb-2" />
          <span className="font-medium text-gray-900">Track Vitals</span>
        </Link>
        <Link
          to="/reports"
          className="bg-white p-4 rounded-xl shadow-sm border border-gray-200 flex flex-col items-center justify-center"
        >
          <FileText className="w-8 h-8 text-blue-600 mb-2" />
          <span className="font-medium text-gray-900">View Reports</span>
        </Link>
      </div>

      {/* Loading state */}
      {isLoading && (
        <div className="flex justify-center items-center py-12">
          <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
        </div>
      )}

      {/* Error state */}
      {error && (
        <div className="bg-red-100 border border-red-400 text-red-700 px-4 py-3 rounded mb-4">
          {error}
        </div>
      )}

      {/* Recent Vitals */}
      <div className="mb-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-gray-900">Recent Vitals</h2>
          <Link to="/track-vitals" className="text-blue-600 text-sm">View All</Link>
        </div>

        {recentVitals.length > 0 ? (
          <div className="space-y-3">
            {recentVitals.map((vital) => {
              // Format vital data to match VitalCard interface
              const vitalCardData = {
                id: vital.id,
                type: vital.bpSystolic && vital.bpDiastolic
                  ? 'Blood Pressure'
                  : vital.glucose
                    ? 'Glucose'
                    : vital.sleepHours
                      ? 'Sleep'
                      : 'General',
                value: vital.bpSystolic && vital.bpDiastolic
                  ? `${vital.bpSystolic}/${vital.bpDiastolic}`
                  : vital.glucose
                    ? `${vital.glucose} mg/dL`
                    : vital.sleepHours
                      ? `${vital.sleepHours} hours`
                      : 'Recorded',
                time: new Date(vital.date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                status: 'normal' as const
              };
              return <VitalCard key={vital.id} vital={vitalCardData} />;
            })}
          </div>
        ) : !isLoading && (
          <div className="bg-gray-50 p-6 rounded-lg text-center">
            <p className="text-gray-600">No recent vitals recorded. Start by tracking your first vital!</p>
            <Link
              to="/track-vitals"
              className="mt-3 inline-block bg-blue-600 text-white px-4 py-2 rounded-lg font-medium hover:bg-blue-700"
            >
              Track Vitals
            </Link>
          </div>
        )}
      </div>

      {/* Calendar View */}
      <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-200">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-gray-900">This Week</h2>
          <Calendar className="w-5 h-5 text-gray-500" />
        </div>
        <div className="flex justify-between text-center">
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day, index) => (
            <div key={day} className="flex flex-col items-center">
              <span className="text-sm text-gray-500">{day}</span>
              <div className={`w-8 h-8 rounded-full flex items-center justify-center mt-1 ${index === 2 ? 'bg-blue-100 text-blue-600' : 'bg-gray-100 text-gray-500'
                }`}>
                {index + 15}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export default Dashboard;