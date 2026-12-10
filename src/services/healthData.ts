import { Observation, ObservationInput, PatientProfile } from '../types';
import { api, ApiError } from './api';
import { OfflineManager } from './offlineManager';

interface ReadingContext {
  accountId: string;
  profileId: string;
}

interface DateRange {
  startDate?: string;
  endDate?: string;
}

function isWithinRange(observation: Observation, range: DateRange): boolean {
  const measured = new Date(observation.measuredAt).getTime();
  if (range.startDate) {
    const start =
      range.startDate.length === 10
        ? new Date(`${range.startDate}T00:00:00.000Z`).getTime()
        : new Date(range.startDate).getTime();
    if (measured < start) return false;
  }
  if (range.endDate) {
    const end =
      range.endDate.length === 10
        ? new Date(`${range.endDate}T23:59:59.999Z`).getTime()
        : new Date(range.endDate).getTime();
    if (measured > end) return false;
  }
  return true;
}

export const healthDataService = {
  async getObservations(
    context: ReadingContext,
    range: DateRange = {}
  ): Promise<Observation[]> {
    if (!OfflineManager.isOnline()) {
      return OfflineManager.getCachedObservations(
        context.accountId,
        context.profileId
      ).filter((observation) => isWithinRange(observation, range));
    }

    try {
      const { observations } = await api.listObservations(context.profileId, range);
      OfflineManager.cacheObservations(context.accountId, context.profileId, observations);
      return observations;
    } catch (error) {
      const offline = error instanceof ApiError && error.status === 0;
      if (offline) {
        return OfflineManager.getCachedObservations(
          context.accountId,
          context.profileId
        ).filter((observation) => isWithinRange(observation, range));
      }
      throw error;
    }
  },

  async addObservation(
    context: ReadingContext,
    role: PatientProfile['role'],
    input: ObservationInput
  ): Promise<Observation> {
    if (role === 'viewer') {
      throw new Error('You have view-only access to this profile');
    }

    const queuedInput: ObservationInput = {
      ...input,
      clientObservationId: input.clientObservationId ?? crypto.randomUUID(),
    };

    if (!OfflineManager.isOnline()) {
      OfflineManager.queueWrite(context.accountId, context.profileId, queuedInput);
      const pending = OfflineManager.asPendingObservation(
        context.accountId,
        context.profileId,
        queuedInput
      );
      OfflineManager.appendCachedObservation(
        context.accountId,
        context.profileId,
        pending
      );
      return pending;
    }

    try {
      const { observation } = await api.createObservation(context.profileId, queuedInput);
      OfflineManager.appendCachedObservation(
        context.accountId,
        context.profileId,
        observation
      );
      return observation;
    } catch (error) {
      if (error instanceof ApiError && error.status === 0) {
        OfflineManager.queueWrite(context.accountId, context.profileId, queuedInput);
        const pending = OfflineManager.asPendingObservation(
          context.accountId,
          context.profileId,
          queuedInput
        );
        OfflineManager.appendCachedObservation(
          context.accountId,
          context.profileId,
          pending
        );
        return pending;
      }
      throw error;
    }
  },

  /**
   * Re-read the account's current memberships before uploading anything queued.
   * Returns the freshest profile list so the caller can update the UI.
   */
  async syncPending(accountId: string): Promise<{
    profiles: PatientProfile[];
    synced: number;
    failed: number;
    blocked: number;
  }> {
    const { profiles } = await api.listProfiles();
    const result = await OfflineManager.syncPendingWrites(accountId, profiles);
    return { profiles, ...result };
  },

  getPendingCount(accountId: string): number {
    return OfflineManager.getPendingCount(accountId);
  },
};
