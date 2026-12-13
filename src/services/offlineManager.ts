import { Observation, ObservationInput, PatientProfile } from '../types';
import { api, ApiError } from './api';

interface PendingWrite {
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
    const queuedClientIds = new Set(
      this.getPendingWrites(accountId)
        .filter((write) => !write.blockedReason && write.profileId === profileId)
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

  static getPendingCount(accountId: string): number {
    return this.getPendingWrites(accountId).filter((write) => !write.blockedReason).length;
  }

  static removePendingWrite(accountId: string, pendingId: string): void {
    const remaining = this.getPendingWrites(accountId).filter(
      (write) => write.id !== pendingId
    );
    writeJson(pendingKey(accountId), remaining);
  }

  private static blockPendingWrite(
    accountId: string,
    pendingId: string,
    reason: string
  ): void {
    const pending = this.getPendingWrites(accountId).map((write) =>
      write.id === pendingId ? { ...write, blockedReason: reason } : write
    );
    writeJson(pendingKey(accountId), pending);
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
          try {
            this.removeCachedObservation(
              accountId,
              write.profileId,
              write.input.clientObservationId ?? null
            );
          } catch {
            // The queued write is blocked; the local display copy is harmless.
          }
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
          try {
            this.blockPendingWrite(accountId, write.id, error.message);
            this.removeCachedObservation(
              accountId,
              write.profileId,
              write.input.clientObservationId ?? null
            );
          } catch {
            // Keep the entry for the next attempt.
          }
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
