import { Observation, ObservationInput, PatientProfile } from '../types';
import { api, ApiError } from './api';
import { OfflineManager, SyncResult } from './offlineManager';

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
      try {
        OfflineManager.cacheObservations(context.accountId, context.profileId, observations);
      } catch {
        // A full device cache must not hide readings the server just returned.
      }
      return observations;
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        // A successful sign-in can outlive a revoked membership. Drop the
        // cached history and let the auth context remove the profile.
        OfflineManager.notifyAccessRevoked(context.accountId, context.profileId);
      }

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
      return this.queueOffline(context, queuedInput);
    }

    try {
      const { observation } = await api.createObservation(context.profileId, queuedInput);
      try {
        OfflineManager.appendCachedObservation(
          context.accountId,
          context.profileId,
          observation
        );
      } catch {
        // The server has the reading; the local cache is best effort.
      }
      return observation;
    } catch (error) {
      if (error instanceof ApiError && error.status === 0) {
        return this.queueOffline(context, queuedInput);
      }
      if (error instanceof ApiError && error.status === 404) {
        OfflineManager.notifyAccessRevoked(context.accountId, context.profileId);
      }
      throw error;
    }
  },

  queueOffline(context: ReadingContext, input: ObservationInput): Observation {
    // The queue write is the durable save. If storage refuses it, the error
    // propagates and the form keeps its values for a retry.
    OfflineManager.queueWrite(context.accountId, context.profileId, input);

    const pending = OfflineManager.asPendingObservation(
      context.accountId,
      context.profileId,
      input
    );

    try {
      OfflineManager.appendCachedObservation(
        context.accountId,
        context.profileId,
        pending
      );
    } catch {
      // The queued write is durable; the display cache is best effort.
    }

    return pending;
  },

  /**
   * Re-read the account's current memberships before uploading anything queued.
   * Returns the freshest profile list so the caller can update the UI even when
   * the queue is empty or every membership has been revoked.
   */
  async syncPending(accountId: string): Promise<{
    profiles: PatientProfile[];
    synced: number;
    failed: number;
    blocked: number;
  }> {
    const { profiles } = await api.listProfiles();

    let result: SyncResult;
    try {
      result = await OfflineManager.syncPendingWrites(accountId, profiles);
    } catch {
      // A storage failure must not hide a successful membership refresh.
      result = {
        synced: 0,
        failed: OfflineManager.getPendingCount(accountId),
        blocked: 0,
      };
    }

    return { profiles, ...result };
  },

  getPendingCount(accountId: string): number {
    return OfflineManager.getPendingCount(accountId);
  },
};
