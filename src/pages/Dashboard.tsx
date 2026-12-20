import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity,
  Droplet,
  HeartPulse,
  Loader2,
  Moon,
  Thermometer,
  UserPlus,
} from 'lucide-react';
import { ReadingCard } from '../components/ReadingCard';
import { JoinProfileForm } from '../components/JoinProfileForm';
import { useAuth } from '../contexts/AuthContext';
import { healthDataService } from '../services/healthData';
import { Observation, ObservationKind } from '../types';
import { toast } from 'react-hot-toast';
import {
  addDaysToDateKey,
  dayEndIso,
  dayLabel,
  dayStartIso,
  formatDateKey,
  greetingForNow,
  observationDateKey,
  todayDateKey,
} from '../utils/time';

const QUICK_ACTIONS: {
  kind: ObservationKind;
  label: string;
  unit: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { kind: 'blood_pressure', label: 'Blood pressure', unit: 'mmHg', icon: HeartPulse },
  { kind: 'glucose', label: 'Blood sugar', unit: 'mg/dL', icon: Droplet },
  { kind: 'temperature', label: 'Temperature', unit: '°C', icon: Thermometer },
  { kind: 'sleep_quality', label: 'Sleep', unit: '1–5', icon: Moon },
];

const Dashboard: React.FC = () => {
  const { user, profiles, activeProfile, createProfile } = useAuth();
  const navigate = useNavigate();
  const [observations, setObservations] = useState<Observation[]>([]);
  const [loadedContext, setLoadedContext] = useState<{
    accountId: string;
    profileId: string;
  } | null>(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [failedCount, setFailedCount] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [profileName, setProfileName] = useState('');
  // Responses can arrive out of order when the active patient changes mid-load.
  // Only the newest request is allowed to update the screen.
  const requestSeq = useRef(0);

  const todayKey = todayDateKey();

  const loadReadings = useCallback(async () => {
    const requestId = ++requestSeq.current;

    if (!user || !activeProfile) {
      setObservations([]);
      setLoadedContext(null);
      setPendingCount(0);
      setFailedCount(0);
      return;
    }

    const context = { accountId: user.id, profileId: activeProfile.id };
    setIsLoading(true);
    setError(null);

    try {
      const startKey = addDaysToDateKey(todayKey, -6);
      const fetched = await healthDataService.getObservations(context, {
        startDate: dayStartIso(startKey),
        endDate: dayEndIso(todayKey),
      });

      if (requestId !== requestSeq.current) return;

      setObservations(fetched);
      setLoadedContext(context);
      setPendingCount(healthDataService.getPendingCount(user.id, context.profileId));
      setFailedCount(healthDataService.getFailedCount(user.id, context.profileId));
    } catch (err) {
      if (requestId !== requestSeq.current) return;
      setError(
        err instanceof Error ? err.message : 'Failed to load recent readings'
      );
    } finally {
      if (requestId === requestSeq.current) setIsLoading(false);
    }
  }, [user, activeProfile, todayKey]);

  useEffect(() => {
    void loadReadings();
  }, [loadReadings]);

  useEffect(() => {
    const refresh = () => {
      void loadReadings();
    };

    window.addEventListener('online', refresh);
    window.addEventListener('health:sync-complete', refresh);
    window.addEventListener('profile:permissions-changed', refresh);

    return () => {
      window.removeEventListener('online', refresh);
      window.removeEventListener('health:sync-complete', refresh);
      window.removeEventListener('profile:permissions-changed', refresh);
    };
  }, [loadReadings]);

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

  const canChange = (observation: Observation): boolean =>
    Boolean(
      activeProfile &&
        user &&
        (activeProfile.role === 'owner' ||
          (activeProfile.role === 'recorder' &&
            observation.authorAccountId === user.id))
    );

  const handleRetry = async (observation: Observation) => {
    if (!user || !activeProfile) return;
    await healthDataService.retryObservation(
      { accountId: user.id, profileId: activeProfile.id },
      observation
    );
    await loadReadings();
  };

  const handleDiscard = (observation: Observation) => {
    if (!user || !activeProfile) return;
    healthDataService.discardObservation(
      { accountId: user.id, profileId: activeProfile.id },
      observation
    );
    void loadReadings();
  };

  const handleResolveConflict = async (
    observation: Observation,
    choice: 'keep_local' | 'keep_saved'
  ) => {
    if (!user || !activeProfile) return;
    try {
      await healthDataService.resolveObservationConflict(
        { accountId: user.id, profileId: activeProfile.id },
        observation,
        choice
      );
    } finally {
      await loadReadings();
    }
  };

  if (!user) return null;

  if (!activeProfile) {
    return (
      <div className="mx-auto max-w-md space-y-6 p-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Welcome, {user.name}</h1>
          <p className="mt-1 text-lg text-gray-700">
            Create a patient profile, or join one with an invitation code.
          </p>
        </div>

        {profiles.length === 0 && (
          <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
            <div className="mb-3 flex items-center gap-2">
              <UserPlus className="h-5 w-5 text-blue-700" />
              <h2 className="text-lg font-semibold text-gray-900">Create a profile</h2>
            </div>
            <p className="mb-4 text-base text-gray-600">
              For the person whose readings you will track. You become its owner.
            </p>
            <form onSubmit={handleCreateProfile} className="space-y-3">
              <input
                type="text"
                value={profileName}
                onChange={(event) => setProfileName(event.target.value)}
                placeholder="e.g. Margaret Example"
                className="min-h-[56px] w-full rounded-xl border-2 border-gray-300 p-3 text-lg"
                maxLength={200}
                required
              />
              <button
                type="submit"
                className="min-h-[56px] w-full rounded-xl bg-blue-700 px-4 py-3 text-lg font-bold text-white hover:bg-blue-800"
              >
                Create profile
              </button>
            </form>
          </div>
        )}

        <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          <h2 className="mb-3 text-lg font-semibold text-gray-900">
            Have an invitation?
          </h2>
          <p className="mb-4 text-base text-gray-600">
            Use the single-use code the profile owner gave you.
          </p>
          <JoinProfileForm />
        </div>
      </div>
    );
  }

  // Never show one patient's readings under another patient's name, even for
  // the single render before the new profile's load begins.
  const scopedObservations =
    loadedContext &&
    loadedContext.accountId === user.id &&
    loadedContext.profileId === activeProfile.id
      ? observations
      : [];

  const todayObservations = scopedObservations.filter(
    (observation) => observationDateKey(observation) === todayKey
  );
  const earlierObservations = scopedObservations.filter(
    (observation) => observationDateKey(observation) !== todayKey
  );

  const weekDays = Array.from({ length: 7 }, (_, index) =>
    addDaysToDateKey(todayKey, index - 6)
  );
  const readingDays = new Set(
    scopedObservations.map((observation) => observationDateKey(observation))
  );

  return (
    <div className="mx-auto max-w-4xl p-4">
      <div className="mb-5">
        <h1 className="text-3xl font-bold text-gray-900">
          {greetingForNow()}, {user.name}
        </h1>
        <p className="mt-1 text-lg text-gray-700">
          {activeProfile.role === 'viewer'
            ? `Read-only access to ${activeProfile.displayName}`
            : `Today for ${activeProfile.displayName}`}
        </p>
      </div>

      {failedCount > 0 && (
        <div
          role="alert"
          className="mb-3 rounded-xl border-2 border-red-300 bg-red-50 px-4 py-3 text-base font-semibold text-red-800"
        >
          {failedCount} reading{failedCount === 1 ? '' : 's'}{' '}
          {failedCount === 1 ? 'needs' : 'need'} attention. Look for “Not saved”
          below.
        </div>
      )}

      {pendingCount > 0 && (
        <div className="mb-3 rounded-xl border-2 border-amber-300 bg-amber-50 px-4 py-3 text-base font-semibold text-amber-900">
          {pendingCount} reading{pendingCount === 1 ? '' : 's'} saved on this
          device, waiting to sync.
        </div>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3">
        {QUICK_ACTIONS.map((action) => {
          const Icon = action.icon;
          return (
            <Link
              key={action.kind}
              to={`/track-vitals?type=${action.kind}`}
              className="flex min-h-[96px] flex-col items-center justify-center rounded-xl border-2 border-gray-200 bg-white px-2 py-3 text-center shadow-sm hover:border-blue-400 hover:bg-blue-50 focus:outline-none focus:ring-4 focus:ring-blue-100"
            >
              <Icon className="mb-1 h-7 w-7 text-blue-700" />
              <span className="text-base font-bold leading-tight text-gray-900">
                {action.label}
              </span>
              <span className="text-sm text-gray-600">{action.unit}</span>
            </Link>
          );
        })}
      </div>

      {isLoading && (
        <div className="flex items-center justify-center py-10">
          <Loader2 className="h-8 w-8 animate-spin text-blue-700" />
        </div>
      )}

      {error && (
        <div className="mb-4 rounded-xl border-2 border-red-300 bg-red-50 px-4 py-3 text-base font-semibold text-red-800">
          {error}
        </div>
      )}

      <section className="mb-8" aria-labelledby="today-heading">
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <h2 id="today-heading" className="text-2xl font-bold text-gray-900">
            Today
          </h2>
          <span className="text-base text-gray-600">
            {formatDateKey(todayKey)} · Lagos time
          </span>
        </div>

        {!isLoading && todayObservations.length === 0 && (
          <div className="rounded-xl border border-gray-200 bg-gray-50 p-6 text-center">
            <p className="text-lg text-gray-700">
              No readings yet today for {activeProfile.displayName}.
            </p>
            <Link
              to="/track-vitals"
              className="mt-4 inline-block min-h-[56px] rounded-xl bg-blue-700 px-6 py-3 text-lg font-bold text-white hover:bg-blue-800"
            >
              Record the first one
            </Link>
          </div>
        )}

        <div className="space-y-3">
          {todayObservations.map((observation) => (
            <ReadingCard
              key={observation.id}
              observation={observation}
              status={healthDataService.getStatus(user.id, observation)}
              canChange={canChange(observation)}
              onChange={() => navigate(`/readings/${observation.id}`)}
              onRetry={() => handleRetry(observation)}
              onDiscard={() => handleDiscard(observation)}
              onResolveConflict={(choice) =>
                handleResolveConflict(observation, choice)
              }
            />
          ))}
        </div>
      </section>

      {earlierObservations.length > 0 && (
        <section className="mb-8" aria-labelledby="earlier-heading">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h2 id="earlier-heading" className="text-2xl font-bold text-gray-900">
              Earlier readings
            </h2>
            <Link
              to="/reports"
              className="min-h-[44px] text-base font-semibold text-blue-700 underline-offset-4 hover:underline"
            >
              See reports
            </Link>
          </div>

          <div className="space-y-3">
            {earlierObservations.map((observation) => (
              <ReadingCard
                key={observation.id}
                observation={observation}
                status={healthDataService.getStatus(user.id, observation)}
                showDate={dayLabel(observationDateKey(observation), todayKey)}
                canChange={canChange(observation)}
                onChange={() => navigate(`/readings/${observation.id}`)}
                onRetry={() => handleRetry(observation)}
                onDiscard={() => handleDiscard(observation)}
                onResolveConflict={(choice) =>
                  handleResolveConflict(observation, choice)
                }
              />
            ))}
          </div>
        </section>
      )}

      <section className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
        <h2 className="mb-4 flex items-center gap-2 text-lg font-semibold text-gray-900">
          <Activity className="h-5 w-5 text-blue-700" />
          Last 7 days
        </h2>
        <div className="flex justify-between text-center">
          {weekDays.map((dateKey) => {
            const hasReading = readingDays.has(dateKey);
            const isToday = dateKey === todayKey;

            return (
              <div key={dateKey} className="flex flex-col items-center">
                <span className="text-sm text-gray-600">
                  {new Intl.DateTimeFormat('en-GB', {
                    timeZone: 'UTC',
                    weekday: 'short',
                  }).format(new Date(`${dateKey}T12:00:00.000Z`))}
                </span>
                <div
                  aria-label={`${formatDateKey(dateKey)}${
                    hasReading ? ', reading recorded' : ', no reading'
                  }`}
                  className={`mt-1 flex h-9 w-9 items-center justify-center rounded-full text-base ${
                    hasReading
                      ? 'bg-blue-100 font-bold text-blue-800'
                      : 'bg-gray-100 text-gray-600'
                  } ${isToday ? 'ring-2 ring-blue-600' : ''}`}
                >
                  {Number(dateKey.slice(8, 10))}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};

export default Dashboard;
