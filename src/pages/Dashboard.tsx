import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, FileText, Loader2, UserPlus } from 'lucide-react';
import { VitalCard } from '../components/VitalCard';
import { useAuth } from '../contexts/AuthContext';
import { api, ApiError } from '../services/api';
import { healthDataService } from '../services/healthData';
import { Observation } from '../types';
import { toast } from 'react-hot-toast';

function describeObservation(observation: Observation): {
  type: string;
  value: string;
} {
  switch (observation.kind) {
    case 'blood_pressure':
      return {
        type: 'Blood Pressure',
        value: `${observation.bpSystolic}/${observation.bpDiastolic} mmHg${
          observation.pulse ? ` · ${observation.pulse} bpm` : ''
        }`,
      };
    case 'glucose':
      return {
        type: 'Glucose',
        value: `${observation.glucose} mg/dL${
          observation.glucoseMealContext
            ? ` · ${observation.glucoseMealContext}`
            : ''
        }`,
      };
    case 'temperature':
      return {
        type: 'Temperature',
        value: `${observation.temperatureCelsius} °C`,
      };
    case 'sleep_quality':
      return {
        type: 'Sleep Quality',
        value: `${observation.sleepQuality}/5`,
      };
    default:
      return { type: 'Reading', value: 'Recorded' };
  }
}

function weekDays(): Date[] {
  const start = new Date();
  const offset = (start.getDay() + 6) % 7;
  start.setDate(start.getDate() - offset);
  start.setHours(0, 0, 0, 0);

  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(start);
    day.setDate(start.getDate() + index);
    return day;
  });
}

const Dashboard: React.FC = () => {
  const { user, profiles, activeProfile, createProfile, refreshProfiles } = useAuth();
  const [observations, setObservations] = useState<Observation[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [profileName, setProfileName] = useState('');
  const [inviteToken, setInviteToken] = useState('');
  const [isJoining, setIsJoining] = useState(false);

  useEffect(() => {
    if (!user || !activeProfile) {
      setObservations([]);
      return;
    }

    let cancelled = false;

    const fetchRecent = async () => {
      setIsLoading(true);
      setError(null);

      try {
        const end = new Date();
        const start = new Date();
        start.setDate(start.getDate() - 7);

        const fetched = await healthDataService.getObservations(
          { accountId: user.id, profileId: activeProfile.id },
          {
            startDate: start.toISOString().slice(0, 10),
            endDate: end.toISOString().slice(0, 10),
          }
        );

        if (!cancelled) {
          setObservations(fetched);
          setPendingCount(healthDataService.getPendingCount(user.id));
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load recent readings');
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    void fetchRecent();

    return () => {
      cancelled = true;
    };
  }, [user, activeProfile]);

  const handleCreateProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!profileName.trim()) return;

    try {
      await createProfile(profileName.trim());
      setProfileName('');
      toast.success('Profile created');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not create profile');
    }
  };

  const handleAcceptInvitation = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!inviteToken.trim()) return;

    setIsJoining(true);
    try {
      const { profile } = await api.acceptInvitation(inviteToken.trim());
      await refreshProfiles();
      setInviteToken('');
      toast.success(`You can now see ${profile.displayName}`);
    } catch (err) {
      toast.error(
        err instanceof ApiError ? err.message : 'Could not accept the invitation'
      );
    } finally {
      setIsJoining(false);
    }
  };

  if (!user) return null;

  if (!activeProfile) {
    return (
      <div className="p-4 max-w-md mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Welcome, {user.name}</h1>
          <p className="text-gray-600 mt-1">
            Create a patient profile, or join one with an invitation code.
          </p>
        </div>

        {profiles.length === 0 && (
          <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-200">
            <div className="flex items-center gap-2 mb-3">
              <UserPlus className="w-5 h-5 text-blue-600" />
              <h2 className="text-lg font-semibold text-gray-900">Create a profile</h2>
            </div>
            <p className="text-sm text-gray-600 mb-4">
              For the person whose readings you will track. You become its owner.
            </p>
            <form onSubmit={handleCreateProfile} className="space-y-3">
              <input
                type="text"
                value={profileName}
                onChange={(event) => setProfileName(event.target.value)}
                placeholder="e.g. Margaret Example"
                className="w-full p-3 border border-gray-300 rounded-lg text-lg"
                maxLength={200}
                required
              />
              <button
                type="submit"
                className="w-full bg-blue-600 text-white px-4 py-3 rounded-lg font-medium hover:bg-blue-700"
              >
                Create profile
              </button>
            </form>
          </div>
        )}

        <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-200">
          <h2 className="text-lg font-semibold text-gray-900 mb-3">
            Have an invitation?
          </h2>
          <p className="text-sm text-gray-600 mb-4">
            Use the single-use code the profile owner gave you.
          </p>
          <form onSubmit={handleAcceptInvitation} className="space-y-3">
            <input
              type="text"
              value={inviteToken}
              onChange={(event) => setInviteToken(event.target.value)}
              placeholder="Invitation code"
              className="w-full p-3 border border-gray-300 rounded-lg"
              required
            />
            <button
              type="submit"
              disabled={isJoining}
              className="w-full bg-blue-600 text-white px-4 py-3 rounded-lg font-medium hover:bg-blue-700 disabled:opacity-50"
            >
              {isJoining ? 'Joining...' : 'Join profile'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const recent = observations.slice(0, 5);
  const days = weekDays();
  const today = new Date().toDateString();

  return (
    <div className="p-4 max-w-4xl mx-auto">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900">Good morning, {user.name}</h1>
        <p className="text-gray-600">
          {activeProfile.role === 'viewer'
            ? `Read-only access to ${activeProfile.displayName}`
            : `Tracking readings for ${activeProfile.displayName}`}
        </p>
        {pendingCount > 0 && (
          <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-3">
            {pendingCount} reading{pendingCount === 1 ? '' : 's'} saved on this device,
            waiting to sync.
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-4 mb-6">
        <Link
          to="/track-vitals"
          className="bg-white p-4 rounded-xl shadow-sm border border-gray-200 flex flex-col items-center justify-center"
        >
          <Activity className="w-8 h-8 text-blue-600 mb-2" />
          <span className="font-medium text-gray-900">
            {activeProfile.role === 'viewer' ? 'View Readings' : 'Track Vitals'}
          </span>
        </Link>
        <Link
          to="/reports"
          className="bg-white p-4 rounded-xl shadow-sm border border-gray-200 flex flex-col items-center justify-center"
        >
          <FileText className="w-8 h-8 text-blue-600 mb-2" />
          <span className="font-medium text-gray-900">View Reports</span>
        </Link>
      </div>

      {isLoading && (
        <div className="flex justify-center items-center py-12">
          <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
        </div>
      )}

      {error && (
        <div className="bg-red-100 border border-red-400 text-red-700 px-4 py-3 rounded mb-4">
          {error}
        </div>
      )}

      <div className="mb-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-gray-900">Recent Readings</h2>
          <Link to="/reports" className="text-blue-600 text-sm">
            View All
          </Link>
        </div>

        {recent.length > 0 ? (
          <div className="space-y-3">
            {recent.map((observation) => {
              const description = describeObservation(observation);
              return (
                <VitalCard
                  key={observation.id}
                  vital={{
                    id: observation.id,
                    type: description.type,
                    value: description.value,
                    time: `${new Date(observation.measuredAt).toLocaleString([], {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })} · ${observation.authorName}`,
                    status: 'normal',
                  }}
                />
              );
            })}
          </div>
        ) : (
          !isLoading && (
            <div className="bg-gray-50 p-6 rounded-lg text-center">
              <p className="text-gray-600">
                No readings in the last 7 days for {activeProfile.displayName}.
              </p>
              {activeProfile.role !== 'viewer' && (
                <Link
                  to="/track-vitals"
                  className="mt-3 inline-block bg-blue-600 text-white px-4 py-2 rounded-lg font-medium hover:bg-blue-700"
                >
                  Track Vitals
                </Link>
              )}
            </div>
          )
        )}
      </div>

      <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-200">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">This Week</h2>
        <div className="flex justify-between text-center">
          {days.map((day) => {
            const hasReading = observations.some(
              (observation) =>
                new Date(observation.measuredAt).toDateString() === day.toDateString()
            );
            const isToday = day.toDateString() === today;

            return (
              <div key={day.toISOString()} className="flex flex-col items-center">
                <span className="text-sm text-gray-500">
                  {day.toLocaleDateString([], { weekday: 'short' })}
                </span>
                <div
                  className={`w-8 h-8 rounded-full flex items-center justify-center mt-1 text-sm ${
                    hasReading
                      ? 'bg-blue-100 text-blue-700 font-medium'
                      : 'bg-gray-100 text-gray-500'
                  } ${isToday ? 'ring-2 ring-blue-500' : ''}`}
                >
                  {day.getDate()}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default Dashboard;
