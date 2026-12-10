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

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    console.error('Failed to write local data:', error);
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

  static cacheObservations(
    accountId: string,
    profileId: string,
    observations: Observation[]
  ): void {
    writeJson(profileCacheKey(accountId, profileId), observations);
  }

  static appendCachedObservation(
    accountId: string,
    profileId: string,
    observation: Observation
  ): void {
    const cached = this.getCachedObservations(accountId, profileId).filter(
      (item) => item.id !== observation.id
    );
    this.cacheObservations(accountId, profileId, [observation, ...cached]);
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

  static queueWrite(accountId: string, profileId: string, input: ObservationInput): string {
    const queued: ObservationInput = {
      ...input,
      clientObservationId: input.clientObservationId ?? crypto.randomUUID(),
    };

    const pending = this.getPendingWrites(accountId);
    const id = `pending_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    pending.push({ id, profileId, input: queued, createdAt: Date.now() });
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

      if (!profile || profile.role === 'viewer') {
        this.blockPendingWrite(
          accountId,
          write.id,
          profile ? 'You now have view-only access' : 'You no longer have access'
        );
        result.blocked += 1;
        continue;
      }

      try {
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
        // Network or server failure: keep the entry for the next reconnect.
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
    return {
      id: `local_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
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
      clientObservationId: input.clientObservationId ?? null,
      createdAt: now,
      updatedAt: now,
    };
  }
}
