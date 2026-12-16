import React, { useState } from 'react';
import { AlertTriangle, CheckCircle, Clock3, Loader2 } from 'lucide-react';
import { Observation, ObservationKind } from '../types';
import { ObservationStatus } from '../services/healthData';
import {
  formatDateKey,
  formatTimeInZone,
  SLEEP_QUALITY_LABELS,
} from '../utils/time';

interface ReadingCardProps {
  observation: Observation;
  status: ObservationStatus;
  /** Short date shown when a reading is not from today. */
  showDate?: string;
  canChange: boolean;
  onChange: () => void;
  onRetry: () => Promise<void>;
  onDiscard: () => void;
  onResolveConflict?: (choice: 'keep_local' | 'keep_saved') => Promise<void>;
}

const KIND_TITLES: Record<ObservationKind, string> = {
  blood_pressure: 'Blood pressure',
  glucose: 'Blood sugar',
  temperature: 'Temperature',
  sleep_quality: 'Sleep',
};

const statusStyles = {
  saved: {
    label: 'Saved',
    className: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    Icon: CheckCircle,
  },
  pending: {
    label: 'Waiting to sync',
    className: 'bg-amber-50 text-amber-900 border-amber-300',
    Icon: Clock3,
  },
  failed: {
    label: 'Not saved',
    className: 'bg-red-50 text-red-800 border-red-300',
    Icon: AlertTriangle,
  },
} as const;

function readingValue(observation: Observation): {
  value: string;
  context: string | null;
  meta: string;
} {
  switch (observation.kind) {
    case 'blood_pressure':
      return {
        value: `${observation.bpSystolic}/${observation.bpDiastolic} mmHg`,
        context: observation.pulse ? `Pulse ${observation.pulse} bpm` : null,
        meta: formatTimeInZone(observation.measuredAt),
      };
    case 'glucose':
      return {
        value: `${observation.glucose} mg/dL`,
        context:
          observation.glucoseMealContext === 'fasting'
            ? 'Fasting'
            : observation.glucoseMealContext === 'has_eaten'
              ? 'Has eaten'
              : 'Context unknown',
        meta: formatTimeInZone(observation.measuredAt),
      };
    case 'temperature':
      return {
        value: `${observation.temperatureCelsius} °C`,
        context: null,
        meta: formatTimeInZone(observation.measuredAt),
      };
    case 'sleep_quality':
      return {
        value: `${observation.sleepQuality}/5 · ${
          SLEEP_QUALITY_LABELS[observation.sleepQuality ?? 0] ?? ''
        }`,
        context: observation.wakingDate
          ? `Morning of ${formatDateKey(observation.wakingDate)}`
          : null,
        meta: `Recorded ${formatTimeInZone(observation.measuredAt)}`,
      };
    default:
      return { value: 'Recorded', context: null, meta: '' };
  }
}

export const ReadingCard: React.FC<ReadingCardProps> = ({
  observation,
  status,
  showDate,
  canChange,
  onChange,
  onRetry,
  onDiscard,
  onResolveConflict,
}) => {
  const [isRetrying, setIsRetrying] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [retryError, setRetryError] = useState('');
  const [resolvingChoice, setResolvingChoice] = useState<
    'keep_local' | 'keep_saved' | null
  >(null);

  const { value, context, meta } = readingValue(observation);
  const badge = statusStyles[status.state];
  const BadgeIcon = badge.Icon;

  const handleRetry = async () => {
    setIsRetrying(true);
    setRetryError('');
    try {
      await onRetry();
    } catch (error) {
      setRetryError(
        error instanceof Error ? error.message : 'Could not save this reading.'
      );
    } finally {
      setIsRetrying(false);
    }
  };

  const handleResolveConflict = async (
    choice: 'keep_local' | 'keep_saved'
  ) => {
    if (!onResolveConflict) return;
    setResolvingChoice(choice);
    setRetryError('');
    try {
      await onResolveConflict(choice);
    } catch (error) {
      setRetryError(
        error instanceof Error
          ? error.message
          : 'Could not resolve this saved reading.'
      );
    } finally {
      setResolvingChoice(null);
    }
  };

  return (
    <article className="rounded-xl border-2 border-gray-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="text-lg font-bold text-gray-900">
          {KIND_TITLES[observation.kind]}
          {showDate ? (
            <span className="block text-base font-normal text-gray-600">
              {showDate}
            </span>
          ) : null}
        </h3>

        <span
          className={`inline-flex min-h-[32px] items-center gap-1 rounded-full border px-3 py-1 text-sm font-semibold ${badge.className}`}
        >
          <BadgeIcon className="h-4 w-4" />
          {badge.label}
        </span>
      </div>

      <p className="mt-3 text-3xl font-bold text-gray-900">{value}</p>
      {context && <p className="mt-1 text-base text-gray-700">{context}</p>}

      <p className="mt-2 text-base text-gray-600">
        {meta}
        {' · '}
        <span className="font-medium text-gray-800">
          {status.state === 'saved'
            ? observation.authorName
            : observation.authorName === 'Waiting to sync'
              ? 'You'
              : observation.authorName}
        </span>
      </p>

      {status.state === 'failed' && status.error && (
        <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-base font-medium text-red-800">
          {status.error}
        </p>
      )}

      {retryError && (
        <p className="mt-2 text-base font-medium text-red-800" role="alert">
          {retryError}
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-3">
        {canChange && (
          <button
            type="button"
            onClick={onChange}
            className="min-h-[48px] rounded-lg border-2 border-gray-300 bg-white px-5 text-base font-bold text-gray-900 hover:bg-gray-50 focus:outline-none focus:ring-4 focus:ring-blue-100"
          >
            Change
          </button>
        )}

        {status.state === 'failed' &&
          (status.conflict && onResolveConflict ? (
            <>
              <button
                type="button"
                onClick={() => handleResolveConflict('keep_local')}
                disabled={resolvingChoice !== null}
                className="inline-flex min-h-[48px] items-center rounded-lg bg-blue-700 px-5 text-base font-bold text-white hover:bg-blue-800 focus:outline-none focus:ring-4 focus:ring-blue-200 disabled:opacity-60"
              >
                {resolvingChoice === 'keep_local' ? (
                  <>
                    <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                    Saving your change…
                  </>
                ) : (
                  'Keep my change'
                )}
              </button>
              <button
                type="button"
                onClick={() => handleResolveConflict('keep_saved')}
                disabled={resolvingChoice !== null}
                className="inline-flex min-h-[48px] items-center rounded-lg border-2 border-blue-700 bg-white px-5 text-base font-bold text-blue-800 hover:bg-blue-50 focus:outline-none focus:ring-4 focus:ring-blue-100 disabled:opacity-60"
              >
                {resolvingChoice === 'keep_saved' ? (
                  <>
                    <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                    Loading saved version…
                  </>
                ) : (
                  'Use saved version'
                )}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={handleRetry}
                disabled={isRetrying}
                className="inline-flex min-h-[48px] items-center rounded-lg bg-blue-700 px-5 text-base font-bold text-white hover:bg-blue-800 focus:outline-none focus:ring-4 focus:ring-blue-200 disabled:opacity-60"
              >
                {isRetrying ? (
                  <>
                    <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                    Trying…
                  </>
                ) : (
                  'Try again'
                )}
              </button>

              {confirmDiscard ? (
                <>
                  <button
                    type="button"
                    onClick={onDiscard}
                    className="min-h-[48px] rounded-lg bg-red-700 px-5 text-base font-bold text-white hover:bg-red-800"
                  >
                    Yes, discard
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDiscard(false)}
                    className="min-h-[48px] rounded-lg border-2 border-gray-300 bg-white px-5 text-base font-bold text-gray-900"
                  >
                    Keep it
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDiscard(true)}
                  className="min-h-[48px] rounded-lg border-2 border-red-200 bg-white px-5 text-base font-bold text-red-800 hover:bg-red-50"
                >
                  Discard
                </button>
              )}
            </>
          ))}
      </div>
    </article>
  );
};
