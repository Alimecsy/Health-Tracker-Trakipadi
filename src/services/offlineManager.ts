import { Observation, ObservationInput, PatientProfile } from '../types';
import { formatTimeInZone } from '../utils/time';
import { api, ApiError } from './api';

export interface PendingWrite {
  id: string;
  profileId: string;
  input: ObservationInput;
  createdAt: number;
  /** Incremented on every local correction. Only this revision may be acknowledged. */
  revision: number;
  /**
   * Revisions of this queued reading that may already have reached the server
   * even though no response was received. A differing server row is only
   * reconciled automatically when it matches one of these (or the current
   * draft); anything else is a newer edit and needs the user to choose.
   */
  submittedInputs?: ObservationInput[];
  /** Saved server row that differs from the current draft; requires user choice. */
  conflict?: { serverObservation: Observation };
  blockedReason?: string;
}

export interface UploadOutcome {
  state: 'synced' | 'failed' | 'blocked';
  observation?: Observation;
  error?: string;
  unauthorized?: boolean;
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

function numberOrNull(value: number | null | undefined): number | null {
  return value === undefined || value === null ? null : Number(value);
}

function notesOrNull(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/**
 * Compare a server row with the exact values the client submitted. Server
 * timestamps are normalised to instants because the API returns UTC ISO while
 * the form may have submitted an offset timestamp.
 */
export function observationMatchesInput(
  observation: Observation,
  input: ObservationInput
): boolean {
  const submittedTime = new Date(input.measuredAt).getTime();
  const storedTime = new Date(observation.measuredAt).getTime();
  if (!Number.isFinite(submittedTime) || submittedTime !== storedTime) {
    return false;
  }

  return (
    observation.kind === input.kind &&
    (observation.wakingDate ?? null) === (input.wakingDate ?? null) &&
    (observation.notes ?? null) === notesOrNull(input.notes) &&
    numberOrNull(observation.bpSystolic) === numberOrNull(input.bpSystolic) &&
    numberOrNull(observation.bpDiastolic) === numberOrNull(input.bpDiastolic) &&
    numberOrNull(observation.pulse) === numberOrNull(input.pulse) &&
    numberOrNull(observation.glucose) === numberOrNull(input.glucose) &&
    (observation.glucoseMealContext ?? null) ===
      (input.glucoseMealContext ?? null) &&
    numberOrNull(observation.temperatureCelsius) ===
      numberOrNull(input.temperatureCelsius) &&
    numberOrNull(observation.sleepQuality) === numberOrNull(input.sleepQuality)
  );
}

/** Compare two locally entered drafts with the server's normalisation rules. */
export function inputsMatch(a: ObservationInput, b: ObservationInput): boolean {
  const aTime = new Date(a.measuredAt).getTime();
  const bTime = new Date(b.measuredAt).getTime();
  if (!Number.isFinite(aTime) || !Number.isFinite(bTime) || aTime !== bTime) {
    return false;
  }

  return (
    a.kind === b.kind &&
    (a.wakingDate ?? null) === (b.wakingDate ?? null) &&
    notesOrNull(a.notes) === notesOrNull(b.notes) &&
    numberOrNull(a.bpSystolic) === numberOrNull(b.bpSystolic) &&
    numberOrNull(a.bpDiastolic) === numberOrNull(b.bpDiastolic) &&
    numberOrNull(a.pulse) === numberOrNull(b.pulse) &&
    numberOrNull(a.glucose) === numberOrNull(b.glucose) &&
    (a.glucoseMealContext ?? null) === (b.glucoseMealContext ?? null) &&
    numberOrNull(a.temperatureCelsius) === numberOrNull(b.temperatureCelsius) &&
    numberOrNull(a.sleepQuality) === numberOrNull(b.sleepQuality) &&
    (a.clientObservationId ?? null) === (b.clientObservationId ?? null)
  );
}

function observationMatchesAnyInput(
  observation: Observation,
  inputs: ObservationInput[]
): boolean {
  return inputs.some((input) => observationMatchesInput(observation, input));
}

function readingSummary(observation: Observation): string {
  const time = formatTimeInZone(observation.measuredAt);
  switch (observation.kind) {
    case 'blood_pressure':
      return `${observation.bpSystolic}/${observation.bpDiastolic} mmHg at ${time}`;
    case 'glucose':
      return `${observation.glucose} mg/dL at ${time}`;
    case 'temperature':
      return `${observation.temperatureCelsius} °C at ${time}`;
    case 'sleep_quality':
      return `${observation.sleepQuality}/5 sleep for ${observation.wakingDate ?? time}`;
    default:
      return `a saved reading at ${time}`;
  }
}

export function conflictMessageFor(observation: Observation): string {
  return `The saved copy (${readingSummary(
    observation
  )}) differs from your change. Your correction is kept on this device until you choose which version to keep.`;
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
   * have a queued write. Queued drafts are rebuilt from the current write so a
   * corrected value stays visible instead of being replaced by the older
   * server row with the same clientObservationId.
   */
  static cacheObservations(
    accountId: string,
    profileId: string,
    observations: Observation[]
  ): void {
    const pendingWrites = this.getPendingWrites(accountId).filter(
      (write) => write.profileId === profileId
    );
    const queuedClientIds = new Set(
      pendingWrites
        .map((write) => write.input.clientObservationId)
        .filter((id): id is string => Boolean(id))
    );
    const localPending = pendingWrites
      .filter((write) => Boolean(write.input.clientObservationId))
      .map((write) =>
        this.asPendingObservation(accountId, profileId, write.input)
      );
    const serverRows = observations.filter(
      (observation) =>
        !(
          observation.clientObservationId &&
          queuedClientIds.has(observation.clientObservationId)
        )
    );

    writeJson(profileCacheKey(accountId, profileId), [
      ...localPending,
      ...serverRows,
    ]);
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
    input: ObservationInput,
    options: { submitted?: boolean } = {}
  ): string {
    const queued: ObservationInput = {
      ...input,
      clientObservationId: input.clientObservationId ?? crypto.randomUUID(),
    };

    const pending = this.getPendingWrites(accountId);
    const id = `pending_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    pending.push({
      id,
      profileId,
      input: queued,
      createdAt: Date.now(),
      revision: 1,
      // A create request already left this device. Its response may have been
      // lost after the server committed it, so remember the revision when the
      // queue entry is created from that failed request.
      ...(options.submitted ? { submittedInputs: [queued] } : {}),
    });

    // Throws if localStorage refuses the write, so the caller keeps the form
    // instead of reporting a queued reading that was never persisted.
    writeJson(pendingKey(accountId), pending);
    return id;
  }

  static getPendingWrites(accountId: string): PendingWrite[] {
    return readJson<PendingWrite[]>(pendingKey(accountId), []).map((write) => ({
      ...write,
      revision: write.revision ?? 1,
    }));
  }

  static getPendingCount(accountId: string, profileId?: string): number {
    return this.getPendingWrites(accountId).filter(
      (write) =>
        !write.blockedReason &&
        !write.conflict &&
        (!profileId || write.profileId === profileId)
    ).length;
  }

  static getFailedCount(accountId: string, profileId?: string): number {
    return this.getPendingWrites(accountId).filter(
      (write) =>
        (Boolean(write.blockedReason) || Boolean(write.conflict)) &&
        (!profileId || write.profileId === profileId)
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
   * Remember a revision before its request is sent so a lost response can
   * later be recognised as our own committed write instead of a foreign edit.
   */
  private static recordSubmittedInput(
    accountId: string,
    pendingId: string,
    input: ObservationInput
  ): void {
    try {
      const pending = this.getPendingWrites(accountId);
      const index = pending.findIndex((write) => write.id === pendingId);
      if (index < 0) return;
      const existing = pending[index].submittedInputs ?? [];
      if (existing.some((item) => inputsMatch(item, input))) return;
      pending[index] = {
        ...pending[index],
        submittedInputs: [...existing.slice(-9), input],
      };
      writeJson(pendingKey(accountId), pending);
    } catch {
      // The queued draft itself is still durable. Without this marker a
      // mismatching server row is kept as a visible conflict, never dropped.
    }
  }

  /**
   * Correct the values of a reading that has not reached the server yet. The
   * client observation id is preserved so the eventual upload stays idempotent,
   * and the revision changes so an in-flight upload of an older value cannot
   * acknowledge this correction.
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
      revision: (pending[index].revision ?? 1) + 1,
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
      const rest: PendingWrite = { ...write, revision: write.revision ?? 1 };
      delete rest.blockedReason;
      updated = rest;
      return updated;
    });

    writeJson(pendingKey(accountId), pending);
    return updated;
  }

  static discardPendingWrite(accountId: string, pendingId: string): void {
    this.removePendingWrite(accountId, pendingId);
  }

  /**
   * Keep the queued draft visible on screen. It replaces any cached row with
   * the same client id so a differing server copy cannot hide the correction.
   */
  private static ensurePendingCached(
    accountId: string,
    write: PendingWrite
  ): void {
    const clientId = write.input.clientObservationId;
    if (!clientId) return;

    try {
      const cached = this.getCachedObservations(
        accountId,
        write.profileId
      ).filter(
        (observation) =>
          observation.clientObservationId !== clientId &&
          observation.id !== `local_${clientId}`
      );
      writeJson(profileCacheKey(accountId, write.profileId), [
        this.asPendingObservation(accountId, write.profileId, write.input),
        ...cached,
      ]);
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
      blocked = {
        ...write,
        revision: write.revision ?? 1,
        blockedReason: reason,
      };
      return blocked;
    });
    writeJson(pendingKey(accountId), pending);
    if (blocked) this.ensurePendingCached(accountId, blocked);
  }

  private static markConflict(
    accountId: string,
    pendingId: string,
    serverObservation: Observation
  ): void {
    let conflicted: PendingWrite | null = null;
    const pending = this.getPendingWrites(accountId).map((write) => {
      if (write.id !== pendingId) return write;
      const next: PendingWrite = {
        ...write,
        revision: write.revision ?? 1,
        conflict: { serverObservation },
      };
      delete next.blockedReason;
      conflicted = next;
      return conflicted;
    });
    if (!conflicted) return;
    writeJson(pendingKey(accountId), pending);
    this.ensurePendingCached(accountId, conflicted);
  }

  /**
   * Remove a queued write only after its exact revision has been confirmed by
   * the server, and replace the local pending copy with the saved row.
   */
  static confirmPendingWrite(
    accountId: string,
    pendingId: string,
    profileId: string,
    observation: Observation
  ): void {
    if (observation.profileId !== profileId) {
      throw new Error('The saved reading belongs to a different patient.');
    }
    this.appendCachedObservation(accountId, profileId, observation);
    this.removePendingWrite(accountId, pendingId);
  }

  /**
   * Apply the current draft to a server row we already own, guarded by the
   * row's optimistic version. A 409 means another edit won: keep the local
   * correction visibly and wait for the user to choose a version.
   */
  private static async applyPendingDraft(
    accountId: string,
    writeId: string,
    base: Observation,
    options: { blockOnError?: boolean; retryOwnSubmittedOnConflict?: boolean } = {}
  ): Promise<UploadOutcome> {
    let server = base;

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const current =
        this.getPendingWrites(accountId).find((write) => write.id === writeId) ??
        null;

      if (!current) {
        // The user discarded locally while the request was in flight. The
        // server already has this submitted revision, so keep the cache honest.
        if (
          server.profileId === base.profileId &&
          server.authorAccountId === accountId
        ) {
          try {
            this.appendCachedObservation(accountId, server.profileId, server);
          } catch {
            // Cache is best effort after a completed server write.
          }
        }
        return { state: 'synced', observation: server };
      }

      const clientId = current.input.clientObservationId;
      if (!clientId) {
        const error = 'This reading cannot be corrected.';
        this.blockPendingWrite(accountId, current.id, error);
        return { state: 'blocked', error };
      }

      if (
        server.profileId !== current.profileId ||
        server.clientObservationId !== clientId ||
        server.authorAccountId !== accountId
      ) {
        const error = conflictMessageFor(server);
        this.markConflict(accountId, current.id, server);
        return { state: 'blocked', error };
      }

      if (observationMatchesInput(server, current.input)) {
        this.confirmPendingWrite(accountId, current.id, current.profileId, server);
        return { state: 'synced', observation: server };
      }

      if (typeof server.version !== 'number') {
        const error = conflictMessageFor(server);
        this.markConflict(accountId, current.id, server);
        return { state: 'blocked', error };
      }

      const draft = current.input;
      this.recordSubmittedInput(accountId, current.id, draft);

      try {
        const { observation: updated } = await api.updateObservation(
          current.profileId,
          server.id,
          draft,
          { expectedVersion: server.version }
        );

        if (updated.profileId !== current.profileId) {
          const error = conflictMessageFor(server);
          this.markConflict(accountId, current.id, server);
          return { state: 'blocked', error };
        }
        if (
          updated.clientObservationId !== clientId ||
          updated.authorAccountId !== accountId ||
          updated.authorAccountId !== server.authorAccountId
        ) {
          const error = conflictMessageFor(updated);
          this.markConflict(accountId, current.id, updated);
          return { state: 'blocked', error };
        }

        server = updated;
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          let latest: Observation;
          try {
            ({ observation: latest } = await api.getObservation(
              current.profileId,
              server.id
            ));
          } catch (fetchError) {
            const message =
              fetchError instanceof Error
                ? fetchError.message
                : 'Could not check the saved reading';
            if (options.blockOnError) {
              this.blockPendingWrite(accountId, current.id, message);
            }
            return { state: 'failed', error: message };
          }

          const latestIsOurs =
            latest.profileId === current.profileId &&
            latest.clientObservationId === clientId &&
            latest.authorAccountId === accountId;

          if (latestIsOurs && observationMatchesInput(latest, current.input)) {
            this.confirmPendingWrite(
              accountId,
              current.id,
              current.profileId,
              latest
            );
            return { state: 'synced', observation: latest };
          }

          if (
            latestIsOurs &&
            options.retryOwnSubmittedOnConflict !== false &&
            observationMatchesAnyInput(latest, current.submittedInputs ?? [])
          ) {
            // Our own earlier attempt committed while its response was lost.
            // Re-apply the current draft against that known base.
            server = latest;
            continue;
          }

          const conflictObservation =
            latest.profileId === current.profileId ? latest : server;
          const message = conflictMessageFor(conflictObservation);
          this.markConflict(accountId, current.id, conflictObservation);
          return { state: 'blocked', error: message };
        }

        if (error instanceof ApiError && error.status === 401) {
          return {
            state: 'failed',
            error: error.message,
            unauthorized: true,
          };
        }

        if (error instanceof ApiError && [400, 403, 404].includes(error.status)) {
          this.blockPendingWrite(accountId, current.id, error.message);
          return { state: 'blocked', error: error.message };
        }

        const message =
          error instanceof Error
            ? error.message
            : 'Could not save the correction';
        if (options.blockOnError) {
          this.blockPendingWrite(accountId, current.id, message);
        }
        return { state: 'failed', error: message };
      }
    }

    const remaining = this.getPendingWrites(accountId).find(
      (write) => write.id === writeId
    );
    if (remaining) {
      const error = 'This reading kept changing while saving. Try again.';
      if (options.blockOnError) {
        this.blockPendingWrite(accountId, remaining.id, error);
      }
      return { state: 'failed', error };
    }
    return { state: 'synced', observation: server };
  }

  /**
   * Submit one queued write and reconcile its response against the current
   * draft. Shared by automatic reconnect sync and manual retry so both paths
   * acknowledge only the exact revision that was uploaded.
   */
  static async uploadPendingWrite(
    accountId: string,
    writeId: string,
    profiles: PatientProfile[],
    options: { blockOnError?: boolean } = {}
  ): Promise<UploadOutcome> {
    const write =
      this.getPendingWrites(accountId).find((item) => item.id === writeId) ??
      null;

    if (!write) {
      return { state: 'failed', error: 'This reading is no longer waiting to sync.' };
    }

    if (write.conflict) {
      return {
        state: 'blocked',
        error: conflictMessageFor(write.conflict.serverObservation),
      };
    }

    const profile = profiles.find((item) => item.id === write.profileId);
    if (!profile || profile.role === 'viewer') {
      const reason = profile
        ? 'You now have view-only access'
        : 'You no longer have access';
      this.blockPendingWrite(accountId, write.id, reason);
      return { state: 'blocked', error: reason };
    }

    const submittedInput = write.input;
    const clientId = submittedInput.clientObservationId;
    if (!clientId) {
      const error = 'This reading cannot be corrected.';
      this.blockPendingWrite(accountId, write.id, error);
      return { state: 'blocked', error };
    }

    // Record the exact revision before sending it. If the response is lost
    // after the server commits, a later retry can tell that row apart from a
    // newer edit made elsewhere.
    this.recordSubmittedInput(accountId, write.id, submittedInput);

    let response: Observation;
    try {
      ({ observation: response } = await api.createObservation(
        write.profileId,
        submittedInput
      ));
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        return { state: 'failed', error: error.message, unauthorized: true };
      }
      if (error instanceof ApiError && [400, 403, 404].includes(error.status)) {
        this.blockPendingWrite(accountId, write.id, error.message);
        return { state: 'blocked', error: error.message };
      }
      const message =
        error instanceof Error ? error.message : 'Could not save the reading';
      if (options.blockOnError) {
        this.blockPendingWrite(accountId, write.id, message);
      }
      return { state: 'failed', error: message };
    }

    // The correction may have been edited or discarded while the request was
    // in flight. Re-read the queue before acknowledging anything.
    const current =
      this.getPendingWrites(accountId).find((item) => item.id === writeId) ??
      null;
    if (!current) {
      if (
        response.profileId === write.profileId &&
        response.authorAccountId === accountId
      ) {
        try {
          this.appendCachedObservation(accountId, response.profileId, response);
        } catch {
          // Cache is best effort after a completed server write.
        }
      }
      return { state: 'synced', observation: response };
    }

    if (
      response.profileId !== current.profileId ||
      response.clientObservationId !== clientId ||
      response.authorAccountId !== accountId
    ) {
      const error = conflictMessageFor(response);
      this.markConflict(accountId, current.id, response);
      return { state: 'blocked', error };
    }

    if (observationMatchesInput(response, current.input)) {
      this.confirmPendingWrite(accountId, current.id, current.profileId, response);
      return { state: 'synced', observation: response };
    }

    const submittedInputs = current.submittedInputs ?? [];
    const responseMatchesSubmitted =
      observationMatchesInput(response, submittedInput) ||
      observationMatchesAnyInput(response, submittedInputs);
    const untouchedOwnCreate =
      response.authorAccountId === accountId &&
      response.profileId === current.profileId &&
      (response.version === 1 ||
        (response.version === undefined &&
          response.updatedAt === response.createdAt));

    if (responseMatchesSubmitted || untouchedOwnCreate) {
      return this.applyPendingDraft(accountId, current.id, response, options);
    }

    // A differing server row that is neither our submitted revision nor our
    // untouched create is a newer edit. Never overwrite it automatically.
    const error = conflictMessageFor(response);
    this.markConflict(accountId, current.id, response);
    return { state: 'blocked', error };
  }

  /**
   * Explicit user choice: keep the local correction only over the saved
   * revision the user was actually shown. If the saved row has moved beyond
   * that version since it was displayed, the draft is kept, the displayed
   * conflict is refreshed to the newer row, and the user must choose again
   * against what they now see. The guarded update still refuses to overwrite
   * an edit that lands between this check and the save.
   */
  static async resolveConflictKeepLocal(
    accountId: string,
    writeId: string,
    profiles: PatientProfile[]
  ): Promise<UploadOutcome> {
    const write =
      this.getPendingWrites(accountId).find((item) => item.id === writeId) ??
      null;

    if (!write) {
      return { state: 'failed', error: 'This reading is no longer waiting to sync.' };
    }
    if (!write.conflict) {
      return { state: 'failed', error: 'This reading has no conflict to resolve.' };
    }

    const profile = profiles.find((item) => item.id === write.profileId);
    if (!profile || profile.role === 'viewer') {
      const reason = profile
        ? 'You now have view-only access'
        : 'You no longer have access';
      return { state: 'blocked', error: reason };
    }

    const clientId = write.input.clientObservationId;
    if (!clientId) {
      return { state: 'blocked', error: 'This reading cannot be corrected.' };
    }

    // The exact saved row the user saw when they tapped "Keep my change".
    // Their decision is bound to this version, not to whatever a fresh read
    // happens to return.
    const displayed = write.conflict.serverObservation;

    let latest: Observation;
    try {
      ({ observation: latest } = await api.getObservation(
        write.profileId,
        displayed.id
      ));
    } catch (error) {
      if (error instanceof ApiError && [400, 403, 404].includes(error.status)) {
        this.blockPendingWrite(accountId, write.id, error.message);
        return { state: 'blocked', error: error.message };
      }
      const message =
        error instanceof Error
          ? error.message
          : 'Could not check the saved reading';
      return { state: 'failed', error: message };
    }

    if (
      latest.profileId !== write.profileId ||
      latest.clientObservationId !== clientId ||
      latest.authorAccountId !== accountId
    ) {
      const error = conflictMessageFor(latest);
      this.markConflict(accountId, write.id, latest);
      return { state: 'blocked', error };
    }

    if (observationMatchesInput(latest, write.input)) {
      this.confirmPendingWrite(accountId, write.id, write.profileId, latest);
      return { state: 'synced', observation: latest };
    }

    // Another device may have saved a newer revision after the user was
    // shown `displayed` but before they tapped "Keep my change". Overwriting
    // that unseen revision would silently lose it, so refresh the conflict
    // to the newer row and require another explicit choice against it. A
    // missing displayed version cannot prove the user saw this revision, so
    // it is treated the same way; the matches-draft case above still
    // confirms without a second choice because nothing would be overwritten.
    if (
      typeof displayed.version !== 'number' ||
      latest.version !== displayed.version
    ) {
      const error = conflictMessageFor(latest);
      this.markConflict(accountId, write.id, latest);
      return { state: 'blocked', error };
    }

    if (typeof latest.version !== 'number') {
      const error = conflictMessageFor(latest);
      this.markConflict(accountId, write.id, latest);
      return { state: 'blocked', error };
    }

    return this.applyPendingDraft(accountId, write.id, latest, {
      blockOnError: true,
      retryOwnSubmittedOnConflict: false,
    });
  }

  /** Explicit user choice: keep the saved server version and drop the draft. */
  static async resolveConflictWithServer(
    accountId: string,
    writeId: string
  ): Promise<Observation> {
    const write =
      this.getPendingWrites(accountId).find((item) => item.id === writeId) ??
      null;

    if (!write) throw new Error('This reading is no longer waiting to sync.');
    if (!write.conflict) {
      throw new Error('This reading has no conflict to resolve.');
    }

    let server = write.conflict.serverObservation;
    if (this.isOnline()) {
      try {
        ({ observation: server } = await api.getObservation(
          write.profileId,
          server.id
        ));
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 0)) throw error;
        // A network failure while re-checking must not undo the user's choice:
        // adopt the saved snapshot already shown to them.
      }
    }

    if (server.profileId !== write.profileId) {
      throw new Error('The saved reading belongs to a different patient.');
    }
    if (server.clientObservationId !== write.input.clientObservationId) {
      throw new Error('The saved reading no longer matches this entry.');
    }

    this.confirmPendingWrite(accountId, write.id, write.profileId, server);
    return server;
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
      (write) => !write.blockedReason && !write.conflict
    );

    for (const snapshot of pendingWrites) {
      const current = this.getPendingWrites(accountId).find(
        (write) => write.id === snapshot.id
      );
      if (!current || current.blockedReason || current.conflict) continue;

      try {
        const outcome = await this.uploadPendingWrite(
          accountId,
          snapshot.id,
          profiles,
          { blockOnError: false }
        );
        if (outcome.state === 'synced') {
          result.synced += 1;
        } else if (outcome.state === 'blocked') {
          result.blocked += 1;
        } else {
          result.failed += 1;
          if (outcome.unauthorized) break;
        }
      } catch {
        // Storage, network or unexpected failure: keep the entry for next time.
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
