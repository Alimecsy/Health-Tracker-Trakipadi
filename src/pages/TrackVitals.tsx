import React from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ChevronRight,
  Droplet,
  HeartPulse,
  Moon,
  Thermometer,
} from 'lucide-react';
import { ObservationForm } from '../components/ObservationForm';
import { useAuth } from '../contexts/AuthContext';
import { ObservationKind } from '../types';

interface KindChoice {
  kind: ObservationKind;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}

const CHOICES: KindChoice[] = [
  {
    kind: 'blood_pressure',
    label: 'Blood pressure',
    description: 'Top and bottom numbers · mmHg',
    icon: HeartPulse,
  },
  {
    kind: 'glucose',
    label: 'Blood sugar',
    description: 'Meter reading · mg/dL',
    icon: Droplet,
  },
  {
    kind: 'temperature',
    label: 'Temperature',
    description: 'Degrees Celsius · °C',
    icon: Thermometer,
  },
  {
    kind: 'sleep_quality',
    label: 'Sleep',
    description: 'How last night went · 1 to 5',
    icon: Moon,
  },
];

const KINDS = new Set<string>(CHOICES.map((choice) => choice.kind));

const TrackVitals: React.FC = () => {
  const { user, activeProfile } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  if (!user) return null;

  if (!activeProfile) {
    return (
      <div className="mx-auto max-w-md p-4">
        <h1 className="mb-3 text-2xl font-bold text-gray-900">No patient selected</h1>
        <p className="mb-5 text-lg text-gray-700">
          Create or join a patient profile before recording a reading.
        </p>
        <Link
          to="/"
          className="inline-block min-h-[56px] rounded-xl bg-blue-700 px-6 py-3 text-lg font-semibold text-white hover:bg-blue-800"
        >
          Go to Today
        </Link>
      </div>
    );
  }

  if (activeProfile.role === 'viewer') {
    return (
      <div className="mx-auto max-w-md p-4">
        <h1 className="mb-3 text-2xl font-bold text-gray-900">
          {activeProfile.displayName}
        </h1>
        <div className="rounded-xl border-2 border-gray-200 bg-gray-50 p-6">
          <p className="text-lg text-gray-800">
            You can see readings for this patient, but only the owner or a
            recorder can add them.
          </p>
          <Link
            to="/"
            className="mt-5 inline-block min-h-[56px] rounded-xl bg-blue-700 px-6 py-3 text-lg font-semibold text-white hover:bg-blue-800"
          >
            Back to Today
          </Link>
        </div>
      </div>
    );
  }

  const requestedKind = searchParams.get('type');
  const selectedKind =
    requestedKind && KINDS.has(requestedKind)
      ? (requestedKind as ObservationKind)
      : null;

  if (selectedKind) {
    return (
      <div className="mx-auto max-w-md p-4">
        <button
          type="button"
          onClick={() => setSearchParams({})}
          className="mb-5 min-h-[48px] text-lg font-semibold text-blue-700 underline-offset-4 hover:underline"
        >
          ← Choose a different reading
        </button>

        <ObservationForm
          key={`${activeProfile.id}:${selectedKind}`}
          profile={activeProfile}
          kind={selectedKind}
          onSaved={() => navigate('/')}
          onCancel={() => setSearchParams({})}
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md p-4">
      <h1 className="text-3xl font-bold text-gray-900">Record a reading</h1>
      <p className="mt-2 text-lg text-gray-700">
        For <span className="font-semibold">{activeProfile.displayName}</span>
      </p>

      <div className="mt-6 space-y-4">
        {CHOICES.map((choice) => {
          const Icon = choice.icon;
          return (
            <button
              key={choice.kind}
              type="button"
              onClick={() => setSearchParams({ type: choice.kind })}
              className="flex min-h-[84px] w-full items-center gap-4 rounded-xl border-2 border-gray-300 bg-white px-5 py-4 text-left hover:border-blue-500 hover:bg-blue-50 focus:outline-none focus:ring-4 focus:ring-blue-100"
            >
              <Icon className="h-9 w-9 shrink-0 text-blue-700" />
              <span className="min-w-0 flex-1">
                <span className="block text-xl font-bold text-gray-900">
                  {choice.label}
                </span>
                <span className="block text-base text-gray-600">
                  {choice.description}
                </span>
              </span>
              <ChevronRight className="h-7 w-7 shrink-0 text-gray-400" />
            </button>
          );
        })}
      </div>

      <p className="mt-6 text-base text-gray-600">
        Each reading is saved on its own. You can record another one straight
        after.
      </p>
    </div>
  );
};

export default TrackVitals;
