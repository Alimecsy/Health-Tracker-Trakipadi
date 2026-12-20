import {
  Observation,
  ObservationInput,
  ObservationSyncState,
  PatientProfile,
} from '../types';
import { api, ApiError } from './api';
import { conflictMessageFor, OfflineManager, SyncResult } from './offlineManager';
import { dateKeyInZone } from '../utils/time';

export interface ObservationStatus {
  state: ObservationSyncState;
  error: string | null;
  /** True when the queued correction needs an explicit choice against a saved version. */
  conflict?: boolean;
}

interface ReadingContext {
  accountId: string;
  profileId: string;
}

interface DateRange {
  startDate?: string;
  endDate?: string;
}

function boundaryDateKey(value: string): string {
  // A date-only boundary is already a calendar day; an ISO boundary is an
  // instant whose Lagos calendar day decides the filter.
  return value.length === 10 ? value : dateKeyInZone(value);
}

function isWithinRange(observation: Observation, range: DateRange): boolean {
  if (observation.kind === 'sleep_quality' && observation.wakingDate) {
    // Sleep belongs to the morning it describes, not the moment it was
    // entered. A catch-up entry must still appear in the right day's report.
    if (range.startDate && observation.wakingDate < boundaryDateKey(range.startDate)) {
      return false;
    }
    if (range.endDate && observation.wakingDate > boundaryDateKey(range.endDate)) {
      return false;
    }
    return true;
  }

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

const OBSERVATION_PAGE_LIMIT = 500;

function incompleteReportError(): Error {
  return new Error(
    'The full date range could not be loaded. Dates that were not loaded are not shown as days without readings.'
  );
}

/**
 * Follow the server cursor until the range is complete. A response that says
 * there is more but gives no next cursor, or a page that fails midway, rejects
 * instead of returning a partial list that could look like a complete report.
 */
async function fetchAllServerObservations(
  profileId: string,
  range: DateRange,
  options: { rejectUnpaginatedCap?: boolean } = {}
): Promise<Observation[]> {
  const observations: Observation[] = [];
  const seenCursors = new Set<string>();
  let cursor: string | null = null;

  for (let page = 0; page < 10_000; page += 1) {
    const response = await api.listObservations(profileId, {
      ...range,
      limit: OBSERVATION_PAGE_LIMIT,
      ...(cursor ? { cursor } : {}),
    });

    observations.push(...response.observations);
    const pagination = response.pagination;

    if (!pagination) {
      if (
        options.rejectUnpaginatedCap &&
        response.observations.length >= OBSERVATION_PAGE_LIMIT
      ) {
        throw incompleteReportError();
      }
      return observations;
    }

    if (!pagination.hasMore) return observations;

    if (!pagination.nextCursor || seenCursors.has(pagination.nextCursor)) {
      throw incompleteReportError();
    }

    seenCursors.add(pagination.nextCursor);
    cursor = pagination.nextCursor;
  }

  throw incompleteReportError();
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
      const observations = await fetchAllServerObservations(
        context.profileId,
        range
      );
      try {
        OfflineManager.cacheObservations(context.accountId, context.profileId, observations);
        // Return the merged cache: a reading that could not upload must stay
        // on Today with its entered values until it is retried or discarded.
        return OfflineManager.getCachedObservations(
          context.accountId,
          context.profileId
        ).filter((observation) => isWithinRange(observation, range));
      } catch {
        // A full device cache must not hide readings the server just returned.
        return observations;
      }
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

  /**
   * Load the complete report range from the server. Cached partial history is
   * never substituted: offline or failed loads reject so the report and print
   * stay unavailable instead of showing loaded-outside days as empty gaps.
   */
  async getReportObservations(
    context: ReadingContext,
    range: DateRange
  ): Promise<{ observations: Observation[]; unconfirmedCount: number }> {
    if (!OfflineManager.isOnline()) {
      throw new Error(
        'Connect to the internet to load the full date range. Dates that were not loaded are not shown as days without readings.'
      );
    }

    let observations: Observation[];
    try {
      observations = await fetchAllServerObservations(
        context.profileId,
        range,
        { rejectUnpaginatedCap: true }
      );
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        OfflineManager.notifyAccessRevoked(context.accountId, context.profileId);
        throw error;
      }
      if (error instanceof ApiError && error.status === 0) {
        throw new Error(
          'The server could not be reached to load the full date range. Dates that were not loaded are not shown as days without readings.'
        );
      }
      throw error;
    }

    try {
      OfflineManager.cacheObservations(
        context.accountId,
        context.profileId,
        observations
      );
    } catch {
      // The complete server response is authoritative even if the cache is full.
    }

    const unconfirmedCount = OfflineManager.getPendingWrites(context.accountId)
      .filter((write) => write.profileId === context.profileId)
      .map((write) =>
        OfflineManager.asPendingObservation(
          context.accountId,
          context.profileId,
          write.input
        )
      )
      .filter((observation) => isWithinRange(observation, range)).length;

    return {
      observations: observations.filter(
        (observation) => !observation.id.startsWith('local_')
      ),
      unconfirmedCount,
    };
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
        // The request may have committed before its response was lost. Keep the
        // submitted revision on the queued write so a later retry can recognise
        // that server row as ours and reconcile a correction instead of losing it.
        return this.queueOffline(context, queuedInput, { submitted: true });
      }
      if (error instanceof ApiError && error.status === 404) {
        OfflineManager.notifyAccessRevoked(context.accountId, context.profileId);
      }
      throw error;
    }
  },

  /**
   * Correct a reading. A queued reading is corrected in place, keeping its
   * client id so a later upload cannot create a duplicate. A saved reading
   * needs a connection, because edits are not queued in this stage.
   */
  async updateObservation(
    context: ReadingContext,
    observation: Observation,
    input: ObservationInput
  ): Promise<Observation> {
    if (observation.id.startsWith('local_')) {
      const clientObservationId = observation.clientObservationId;
      if (!clientObservationId) {
        throw new Error('This reading cannot be corrected.');
      }

      const write = OfflineManager.getPendingWrite(
        context.accountId,
        clientObservationId
      );
      if (!write || write.profileId !== context.profileId) {
        throw new Error('This reading is no longer waiting to sync.');
      }

      OfflineManager.updatePendingWrite(
        context.accountId,
        clientObservationId,
        input
      );

      const pending = OfflineManager.asPendingObservation(
        context.accountId,
        context.profileId,
        { ...input, clientObservationId }
      );

      try {
        OfflineManager.appendCachedObservation(
          context.accountId,
          context.profileId,
          pending
        );
      } catch {
        // The corrected queue entry is durable; the display cache is best effort.
      }

      return pending;
    }

    if (!OfflineManager.isOnline()) {
      throw new Error(
        'Connect to the internet to change a saved reading. Your correction has not been lost.'
      );
    }

    const { observation: updated } = await api.updateObservation(
      context.profileId,
      observation.id,
      input,
      observation.version === undefined
        ? {}
        : { expectedVersion: observation.version }
    );

    try {
      OfflineManager.appendCachedObservation(
        context.accountId,
        context.profileId,
        updated
      );
    } catch {
      // The server has the correction; the local cache is best effort.
    }

    return updated;
  },

  /**
   * Retry one queued reading after checking current membership. This uses the
   * same revision-aware upload as reconnect sync, so a correction made while
   * an older upload is in flight or after a lost response is never discarded.
   */
  async retryObservation(
    context: ReadingContext,
    observation: Observation
  ): Promise<Observation> {
    const clientObservationId = observation.clientObservationId;
    if (!clientObservationId) {
      throw new Error('This reading is no longer waiting to sync.');
    }

    const write = OfflineManager.getPendingWrite(
      context.accountId,
      clientObservationId
    );

    if (!write || write.profileId !== context.profileId) {
      throw new Error('This reading is no longer waiting to sync.');
    }

    if (write.conflict) {
      throw new Error(conflictMessageFor(write.conflict.serverObservation));
    }

    if (!OfflineManager.isOnline()) {
      throw new Error('Connect to the internet to retry this reading.');
    }

    OfflineManager.unblockPendingWrite(context.accountId, write.id);

    let profiles: PatientProfile[];
    try {
      ({ profiles } = await api.listProfiles());
    } catch (error) {
      OfflineManager.blockPendingWrite(
        context.accountId,
        write.id,
        error instanceof Error ? error.message : 'Could not check access'
      );
      throw error;
    }

    const outcome = await OfflineManager.uploadPendingWrite(
      context.accountId,
      write.id,
      profiles,
      { blockOnError: true }
    );

    if (outcome.state === 'synced' && outcome.observation) {
      return outcome.observation;
    }

    throw new Error(outcome.error ?? 'Could not save the reading');
  },

  /**
   * Resolve a visible conflict after the user chooses which version to keep.
   * Keeping the local correction is bound to the saved version shown to the
   * user: if the saved row has since changed, the conflict refreshes and the
   * user must choose again, and its optimistic version guard still refuses
   * an edit that lands after that check.
   */
  async resolveObservationConflict(
    context: ReadingContext,
    observation: Observation,
    choice: 'keep_local' | 'keep_saved'
  ): Promise<Observation> {
    const clientObservationId = observation.clientObservationId;
    if (!clientObservationId) {
      throw new Error('This reading is no longer waiting to sync.');
    }

    const write = OfflineManager.getPendingWrite(
      context.accountId,
      clientObservationId
    );
    if (!write || write.profileId !== context.profileId) {
      throw new Error('This reading is no longer waiting to sync.');
    }
    if (!write.conflict) {
      throw new Error('This reading has no conflict to resolve.');
    }

    if (choice === 'keep_saved') {
      return OfflineManager.resolveConflictWithServer(context.accountId, write.id);
    }

    if (!OfflineManager.isOnline()) {
      throw new Error('Connect to the internet to save your change.');
    }

    const { profiles } = await api.listProfiles();

    const outcome = await OfflineManager.resolveConflictKeepLocal(
      context.accountId,
      write.id,
      profiles
    );
    if (outcome.state === 'synced' && outcome.observation) {
      return outcome.observation;
    }
    throw new Error(outcome.error ?? 'Could not save the correction');
  },

  /** Remove a reading that could not be saved, after the user confirms. */
  discardObservation(context: ReadingContext, observation: Observation): void {
    const clientObservationId = observation.clientObservationId;

    if (clientObservationId) {
      const write = OfflineManager.getPendingWrite(
        context.accountId,
        clientObservationId
      );
      if (write && write.profileId === context.profileId) {
        OfflineManager.discardPendingWrite(context.accountId, write.id);
      }

      OfflineManager.removeCachedObservation(
        context.accountId,
        context.profileId,
        clientObservationId
      );
    }
  },

  /** Saved, waiting to sync, or failed with a reason. */
  getStatus(accountId: string, observation: Observation): ObservationStatus {
    const clientObservationId = observation.clientObservationId;
    if (!clientObservationId) return { state: 'saved', error: null };

    const write = OfflineManager.getPendingWrite(accountId, clientObservationId);
    if (!write) return { state: 'saved', error: null };

    if (write.conflict) {
      return {
        state: 'failed',
        error: conflictMessageFor(write.conflict.serverObservation),
        conflict: true,
      };
    }

    return write.blockedReason
      ? { state: 'failed', error: write.blockedReason }
      : { state: 'pending', error: null };
  },

  queueOffline(
    context: ReadingContext,
    input: ObservationInput,
    options: { submitted?: boolean } = {}
  ): Observation {
    // The queue write is the durable save. If storage refuses it, the error
    // propagates and the form keeps its values for a retry.
    OfflineManager.queueWrite(
      context.accountId,
      context.profileId,
      input,
      options
    );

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

  getPendingCount(accountId: string, profileId?: string): number {
    return OfflineManager.getPendingCount(accountId, profileId);
  },

  getFailedCount(accountId: string, profileId?: string): number {
    return OfflineManager.getFailedCount(accountId, profileId);
  },
};
