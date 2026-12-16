import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { ObservationForm } from '../components/ObservationForm';
import { useAuth } from '../contexts/AuthContext';
import { api } from '../services/api';
import { OfflineManager } from '../services/offlineManager';
import { Observation } from '../types';

const EditReading: React.FC = () => {
  const { observationId } = useParams<{ observationId: string }>();
  const { user, activeProfile } = useAuth();
  const navigate = useNavigate();
  const [observation, setObservation] = useState<Observation | null>(null);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (!user || !activeProfile || !observationId) {
      setIsLoading(false);
      return;
    }

    let cancelled = false;

    const load = async () => {
      setIsLoading(true);
      setError('');
      setObservation(null);

      try {
        let loaded: Observation;

        if (observationId.startsWith('local_')) {
          const cached = OfflineManager.findCachedObservation(
            user.id,
            activeProfile.id,
            observationId
          );
          if (!cached) {
            throw new Error('This reading is no longer waiting to sync.');
          }
          loaded = cached;
        } else {
          const response = await api.getObservation(
            activeProfile.id,
            observationId
          );
          loaded = response.observation;
        }

        // A reading can only ever be corrected through the profile it belongs
        // to. Never let a stale route show one patient's values under another.
        if (loaded.profileId !== activeProfile.id) {
          throw new Error('This reading belongs to a different patient.');
        }

        if (!cancelled) setObservation(loaded);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : 'Could not load this reading.'
          );
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    void load();

    return () => {
      cancelled = true;
    };
  }, [user, activeProfile, observationId]);

  if (!user || !activeProfile) return null;

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="h-8 w-8 animate-spin text-blue-700" />
      </div>
    );
  }

  const belongsToActiveProfile =
    observation !== null && observation.profileId === activeProfile.id;
  const canChange =
    belongsToActiveProfile &&
    (activeProfile.role === 'owner' ||
      (activeProfile.role === 'recorder' &&
        observation.authorAccountId === user.id));

  if (error || !belongsToActiveProfile || !canChange) {
    return (
      <div className="mx-auto max-w-md p-4">
        <h1 className="mb-3 text-2xl font-bold text-gray-900">
          Cannot change this reading
        </h1>
        <p className="mb-5 text-lg text-gray-700">
          {error ||
            'Only the owner can change any reading. A recorder can change only their own.'}
        </p>
        <Link
          to="/"
          className="inline-block min-h-[56px] rounded-xl bg-blue-700 px-6 py-3 text-lg font-semibold text-white hover:bg-blue-800"
        >
          Back to Today
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md p-4">
      <button
        type="button"
        onClick={() => navigate('/')}
        className="mb-5 min-h-[48px] text-lg font-semibold text-blue-700 underline-offset-4 hover:underline"
      >
        ← Back to Today
      </button>

      <ObservationForm
        key={`${activeProfile.id}:${observation.id}`}
        profile={activeProfile}
        kind={observation.kind}
        observation={observation}
        onSaved={() => navigate('/')}
        onCancel={() => navigate('/')}
      />
    </div>
  );
};

export default EditReading;
