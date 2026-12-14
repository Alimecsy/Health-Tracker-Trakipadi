import { Observation, ObservationInput, PatientProfile } from '../types';
import { api, ApiError } from './api';

export interface PendingWrite {
  id: string;
  profileId: string;
  input: ObservationInput;
  createdAt: number;
  blockedReason?: string;
}

const KEY_PREFIX = 'health-tracker';

function profileCacheKey(accountId: string, profileId: string): string {
  return `${KEY_PREFIX}:${accountId}:profile:${profileId}:observations`;
}

function pendingKey(accountId: string): string {
  return `${KEY_PREFIX}:${accountId}:pending-writes`;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const stored = localStorage.getItem(key);
    return stored ? (JSON.parse(stored) as T) : fallback;
  } catch {
    return fallback;
  }
}

export class OfflineStorageError extends Error {
  constructor() {
    super(
      'Could not save on this device. Free up storage space and try again; your reading is still in the form.'
    );
    this.name = 'OfflineStorageError';
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Callers must know the write was not durable. Showing "queued" after a
    // swallowed storage failure would silently lose a health reading.
    throw new OfflineStorageError();
  }
}

export interface SyncResult {
  synced: number;
  failed: number;
  blocked: number;
}

export class OfflineManager {
  static isOnline(): boolean {
    return typeof navigator === 'undefined' ? true : navigator.onLine;
  }

  static getCachedObservations(accountId: string, profileId: string): Observation[] {
    return readJson<Observation[]>(profileCacheKey(accountId, profileId), []);
  }

  /**
   * Replace the server-backed cache while preserving local copies that still
   * have a queued write and have not yet been confirmed by the server.
   */
  static cacheObservations(
    accountId: string,
    profileId: string,
    observations: Observation[]
  ): void {
    const serverClientIds = new Set(
      observations
        .map((observation) => observation.clientObservationId)
        .filter((id): id is string => Boolean(id))
    );
    // Preserve every queued copy, including blocked ones: a reading that needs
    // attention must stay visible until the user retries or discards it.
    const queuedClientIds = new Set(
      this.getPendingWrites(accountId)
        .filter((write) => write.profileId === profileId)
        .map((write) => write.input.clientObservationId)
        .filter((id): id is string => Boolean(id))
    );
    const localOnly = this.getCachedObservations(accountId, profileId).filter(
      (observation) =>
        observation.clientObservationId !== null &&
        queuedClientIds.has(observation.clientObservationId) &&
        !serverClientIds.has(observation.clientObservationId)
    );

    writeJson(profileCacheKey(accountId, profileId), [...localOnly, ...observations]);
  }

  /**
   * Add or replace one observation. Confirmed server rows replace their local
   * pending twin by clientObservationId even though the ids differ.
   */
  static appendCachedObservation(
    accountId: string,
    profileId: string,
    observation: Observation
  ): void {
    const clientId = observation.clientObservationId;
    const cached = this.getCachedObservations(accountId, profileId).filter(
      (item) =>
        item.id !== observation.id &&
        (!clientId || item.clientObservationId !== clientId)
    );

    writeJson(profileCacheKey(accountId, profileId), [observation, ...cached]);
  }

  static removeCachedObservation(
    accountId: string,
    profileId: string,
    clientObservationId: string | null
  ): void {
    const key = profileCacheKey(accountId, profileId);
    const remaining = this.getCachedObservations(accountId, profileId).filter(
      (observation) =>
        !clientObservationId ||
        observation.clientObservationId !== clientObservationId
    );

    if (remaining.length === 0) {
      localStorage.removeItem(key);
    } else {
      writeJson(key, remaining);
    }
  }

  static removeCachedProfile(accountId: string, profileId: string): void {
    try {
      localStorage.removeItem(profileCacheKey(accountId, profileId));
    } catch {
      // Storage may be unavailable; there is nothing else to clear here.
    }
  }

  static retainCachedProfiles(accountId: string, profileIds: string[]): void {
    const keep = new Set(profileIds);
    const prefix = `${KEY_PREFIX}:${accountId}:profile:`;
    const keys: string[] = [];

    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key && key.startsWith(prefix)) keys.push(key);
    }

    keys.forEach((key) => {
      const profileId = key.slice(prefix.length).split(':')[0];
      if (!keep.has(profileId)) {
        try {
          localStorage.removeItem(key);
        } catch {
          // Ignore storage removal failures; the in-memory screen is still cleared.
        }
      }
    });
  }

  static clearCachedObservations(accountId: string): void {
    const prefix = `${KEY_PREFIX}:${accountId}:profile:`;
    const keys: string[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key && key.startsWith(prefix)) keys.push(key);
    }
    keys.forEach((key) => localStorage.removeItem(key));
  }

  /**
   * A 404 from a profile-scoped endpoint means the account is no longer a
   * member. Drop its cached readings immediately and let the auth context
   * remove the profile from the visible screen.
   */
  static notifyAccessRevoked(accountId: string, profileId: string): void {
    this.removeCachedProfile(accountId, profileId);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('profile:access-revoked', {
          detail: { accountId, profileId },
        })
      );
    }
  }

  static queueWrite(
    accountId: string,
    profileId: string,
    input: ObservationInput
  ): string {
    const queued: ObservationInput = {
      ...input,
      clientObservationId: input.clientObservationId ?? crypto.randomUUID(),
    };

    const pending = this.getPendingWrites(accountId);
    const id = `pending_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    pending.push({ id, profileId, input: queued, createdAt: Date.now() });

    // Throws if localStorage refuses the write, so the caller keeps the form
    // instead of reporting a queued reading that was never persisted.
    writeJson(pendingKey(accountId), pending);
    return id;
  }

  static getPendingWrites(accountId: string): PendingWrite[] {
    return readJson<PendingWrite[]>(pendingKey(accountId), []);
  }

  static getPendingCount(accountId: string, profileId?: string): number {
    return this.getPendingWrites(accountId).filter(
      (write) =>
        !write.blockedReason && (!profileId || write.profileId === profileId)
    ).length;
  }

  static getFailedCount(accountId: string, profileId?: string): number {
    return this.getPendingWrites(accountId).filter(
      (write) =>
        Boolean(write.blockedReason) && (!profileId || write.profileId === profileId)
    ).length;
  }

  static getPendingWrite(
    accountId: string,
    clientObservationId: string
  ): PendingWrite | null {
    return (
      this.getPendingWrites(accountId).find(
        (write) => write.input.clientObservationId === clientObservationId
      ) ?? null
    );
  }

  static findCachedObservation(
    accountId: string,
    profileId: string,
    observationId: string
  ): Observation | null {
    return (
      this.getCachedObservations(accountId, profileId).find(
        (observation) => observation.id === observationId
      ) ?? null
    );
  }

  static removePendingWrite(accountId: string, pendingId: string): void {
    const remaining = this.getPendingWrites(accountId).filter(
      (write) => write.id !== pendingId
    );
    writeJson(pendingKey(accountId), remaining);
  }

  /**
   * Correct the values of a reading that has not reached the server yet. The
   * client observation id is preserved so the eventual upload stays idempotent.
   */
  static updatePendingWrite(
    accountId: string,
    clientObservationId: string,
    input: ObservationInput
  ): PendingWrite {
    const pending = this.getPendingWrites(accountId);
    const index = pending.findIndex(
      (write) => write.input.clientObservationId === clientObservationId
    );

    if (index < 0) {
      throw new Error('This reading is no longer waiting to sync.');
    }

    const corrected: PendingWrite = {
      ...pending[index],
      input: { ...input, clientObservationId },
    };
    pending[index] = corrected;
    writeJson(pendingKey(accountId), pending);
    return corrected;
  }

  /** Allow a failed reading to be uploaded again after the user retries. */
  static unblockPendingWrite(accountId: string, pendingId: string): PendingWrite | null {
    let updated: PendingWrite | null = null;

    const pending = this.getPendingWrites(accountId).map((write) => {
      if (write.id !== pendingId) return write;
      const cleared: PendingWrite = {
        id: write.id,
        profileId: write.profileId,
        input: write.input,
        createdAt: write.createdAt,
      };
      updated = cleared;
      return cleared;
    });

    writeJson(pendingKey(accountId), pending);
    return updated;
  }

  static discardPendingWrite(accountId: string, pendingId: string): void {
    this.removePendingWrite(accountId, pendingId);
  }

  /**
   * A queued reading that could not be uploaded stays on screen as "Not saved"
   * with its entered values, so it can be retried or corrected without loss.
   */
  private static ensurePendingCached(
    accountId: string,
    write: PendingWrite
  ): void {
    const clientId = write.input.clientObservationId;
    const alreadyCached = this.getCachedObservations(
      accountId,
      write.profileId
    ).some((observation) => observation.clientObservationId === clientId);

    if (alreadyCached) return;

    try {
      this.appendCachedObservation(
        accountId,
        write.profileId,
        this.asPendingObservation(accountId, write.profileId, write.input)
      );
    } catch {
      // Storage may be full; the queued write itself is still durable.
    }
  }

  static blockPendingWrite(
    accountId: string,
    pendingId: string,
    reason: string
  ): void {
    let blocked: PendingWrite | null = null;
    const pending = this.getPendingWrites(accountId).map((write) => {
      if (write.id !== pendingId) return write;
      blocked = { ...write, blockedReason: reason };
      return blocked;
    });
    writeJson(pendingKey(accountId), pending);
    if (blocked) this.ensurePendingCached(accountId, blocked);
  }

  /**
   * Upload queued readings for one account. Membership is re-checked against
   * the server's current profile list before every write, so a viewer or a
   * removed member never pushes stale local data into a profile.
   */
  static async syncPendingWrites(
    accountId: string,
    profiles: PatientProfile[]
  ): Promise<SyncResult> {
    const result: SyncResult = { synced: 0, failed: 0, blocked: 0 };
    if (!this.isOnline()) return result;

    const pendingWrites = this.getPendingWrites(accountId).filter(
      (write) => !write.blockedReason
    );

    for (const write of pendingWrites) {
      const profile = profiles.find((item) => item.id === write.profileId);

      try {
        if (!profile || profile.role === 'viewer') {
          const reason = profile
            ? 'You now have view-only access'
            : 'You no longer have access';
          this.blockPendingWrite(accountId, write.id, reason);
          result.blocked += 1;
          continue;
        }

        const { observation } = await api.createObservation(write.profileId, write.input);
        this.appendCachedObservation(accountId, write.profileId, observation);
        this.removePendingWrite(accountId, write.id);
        result.synced += 1;
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          result.failed += 1;
          break;
        }
        if (error instanceof ApiError && [400, 403, 404].includes(error.status)) {
          this.blockPendingWrite(accountId, write.id, error.message);
          result.blocked += 1;
          continue;
        }
        // Network, server or storage failure: keep the entry for the next reconnect.
        result.failed += 1;
      }
    }

    return result;
  }

  /**
   * Local copy of a queued reading, shaped like a server observation so the UI
   * can show it immediately while offline.
   */
  static asPendingObservation(
    accountId: string,
    profileId: string,
    input: ObservationInput
  ): Observation {
    const now = new Date().toISOString();
    const clientId = input.clientObservationId ?? crypto.randomUUID();
    return {
      id: `local_${clientId}`,
      profileId,
      authorAccountId: accountId,
      authorName: 'Waiting to sync',
      kind: input.kind,
      measuredAt: input.measuredAt,
      wakingDate: input.wakingDate ?? null,
      notes: input.notes ?? null,
      bpSystolic: input.bpSystolic ?? null,
      bpDiastolic: input.bpDiastolic ?? null,
      pulse: input.pulse ?? null,
      glucose: input.glucose ?? null,
      glucoseMealContext: input.glucoseMealContext ?? null,
      temperatureCelsius: input.temperatureCelsius ?? null,
      sleepQuality: input.sleepQuality ?? null,
      clientObservationId: clientId,
      createdAt: now,
      updatedAt: now,
    };
  }
}
