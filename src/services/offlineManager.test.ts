import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from './api';
import { healthDataService } from './healthData';
import { OfflineManager } from './offlineManager';
import { Observation, ObservationInput, PatientProfile } from '../types';

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      createObservation: vi.fn(),
      updateObservation: vi.fn(),
      getObservation: vi.fn(),
      listObservations: vi.fn(),
      listProfiles: vi.fn(),
    },
  };
});

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';
const PROFILE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_PROFILE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function setOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', {
    configurable: true,
    value,
  });
}

function bloodPressure(overrides: Partial<ObservationInput> = {}): ObservationInput {
  return {
    kind: 'blood_pressure',
    measuredAt: '2026-12-10T08:30:00.000Z',
    bpSystolic: 121,
    bpDiastolic: 79,
    pulse: 70,
    clientObservationId: 'c0000000-0000-4000-8000-000000000001',
    ...overrides,
  };
}

function profile(role: PatientProfile['role'] = 'owner'): PatientProfile {
  return { id: PROFILE_ID, displayName: 'Margaret Example', role };
}

function serverReading(
  overrides: Partial<Observation> &
    Pick<Observation, 'id' | 'measuredAt'> & { kind: Observation['kind'] }
): Observation {
  return {
    profileId: PROFILE_ID,
    authorAccountId: ACCOUNT_ID,
    authorName: 'Amina Owner',
    wakingDate: null,
    notes: null,
    bpSystolic: null,
    bpDiastolic: null,
    pulse: null,
    glucose: null,
    glucoseMealContext: null,
    temperatureCelsius: null,
    sleepQuality: null,
    clientObservationId: null,
    createdAt: overrides.measuredAt,
    updatedAt: overrides.measuredAt,
    version: 1,
    ...overrides,
  };
}

function reportReading(index: number): Observation {
  const dayOffset = Math.floor(index / 4);
  const slot = index % 4;
  // 08:00 in Lagos is 07:00 UTC. Every slot on a day shares the same instant
  // and creation time, exercising the full tie-break tuple in pagination.
  const measuredAt = new Date(
    Date.UTC(2026, 0, 1 + dayOffset, 7, 0, 0)
  ).toISOString();
  return serverReading({
    id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    kind: 'blood_pressure',
    measuredAt,
    bpSystolic: 110 + (dayOffset % 20),
    bpDiastolic: 70 + slot,
    pulse: 60 + slot,
  });
}

function weekOfReadings(): Observation[] {
  const rows: Observation[] = [];
  for (let day = 0; day < 7; day += 1) {
    for (let slot = 0; slot < 4; slot += 1) {
      const measuredAt = new Date(
        Date.UTC(2026, 11, 10 + day, 7 + slot, 0, 0)
      ).toISOString();
      rows.push(
        serverReading({
          id: `10000000-0000-4000-8000-${String(day * 4 + slot + 1).padStart(
            12,
            '0'
          )}`,
          kind: 'blood_pressure',
          measuredAt,
          bpSystolic: 120 + slot,
          bpDiastolic: 75 + slot,
          pulse: 65 + slot,
        })
      );
    }
  }
  return rows.reverse();
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  vi.mocked(api.createObservation).mockReset();
  vi.mocked(api.updateObservation).mockReset();
  vi.mocked(api.getObservation).mockReset();
  vi.mocked(api.listObservations).mockReset();
  vi.mocked(api.listProfiles).mockReset();
  setOnline(true);
});

describe('durable offline queue', () => {
  it('refuses to report a queued reading when storage rejects the write', async () => {
    setOnline(false);
    const setItem = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new Error('QuotaExceededError');
      });

    await expect(
      healthDataService.addObservation(
        { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
        'owner',
        bloodPressure()
      )
    ).rejects.toThrow(/Could not save on this device/);

    setItem.mockRestore();

    expect(OfflineManager.getPendingWrites(ACCOUNT_ID)).toEqual([]);
    expect(
      OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID)
    ).toEqual([]);
  });

  it('replaces the pending copy with the confirmed row and stays single after reconnecting again', async () => {
    setOnline(false);
    const input = bloodPressure();

    const pending = await healthDataService.addObservation(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      'owner',
      input
    );

    expect(pending.id).toBe(`local_${input.clientObservationId}`);
    expect(
      OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID)
    ).toHaveLength(1);

    const confirmed: Observation = {
      ...pending,
      id: '99999999-9999-4999-8999-999999999999',
      authorName: 'Amina Owner',
    };

    vi.mocked(api.createObservation).mockResolvedValue({ observation: confirmed });
    vi.mocked(api.listProfiles).mockResolvedValue({ profiles: [profile()] });
    setOnline(true);

    const firstSync = await healthDataService.syncPending(ACCOUNT_ID);
    expect(firstSync.synced).toBe(1);
    expect(firstSync.profiles).toEqual([profile()]);

    const cachedAfterSync = OfflineManager.getCachedObservations(
      ACCOUNT_ID,
      PROFILE_ID
    );
    expect(cachedAfterSync).toHaveLength(1);
    expect(cachedAfterSync[0].id).toBe(confirmed.id);
    expect(cachedAfterSync[0].clientObservationId).toBe(input.clientObservationId);

    // Second disconnect: exactly one cached reading, not a pending/server pair.
    setOnline(false);
    const offline = await healthDataService.getObservations({
      accountId: ACCOUNT_ID,
      profileId: PROFILE_ID,
    });
    expect(offline).toHaveLength(1);
    expect(offline[0].id).toBe(confirmed.id);

    // Reconnecting with an empty queue must not append the confirmed row again.
    setOnline(true);
    await healthDataService.syncPending(ACCOUNT_ID);
    expect(
      OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID)
    ).toHaveLength(1);
  });

  it('files a catch-up sleep entry under its waking date, not its entry time', async () => {
    setOnline(false);
    await healthDataService.addObservation(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      'owner',
      {
        kind: 'sleep_quality',
        // 00:20 on 13 Dec in Lagos belongs to the night of 12 Dec.
        measuredAt: '2026-12-13T00:20:00+01:00',
        wakingDate: '2026-12-12',
        sleepQuality: 4,
        clientObservationId: 'c0000000-0000-4000-8000-000000000009',
      }
    );

    const wakingDay = await healthDataService.getObservations(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      {
        startDate: '2026-12-12T00:00:00+01:00',
        endDate: '2026-12-12T23:59:59.999+01:00',
      }
    );
    expect(wakingDay).toHaveLength(1);

    const entryDay = await healthDataService.getObservations(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      {
        startDate: '2026-12-13T00:00:00+01:00',
        endDate: '2026-12-13T23:59:59.999+01:00',
      }
    );
    expect(entryDay).toHaveLength(0);
  });

  it('counts waiting readings against the patient they belong to', async () => {
    setOnline(false);

    await healthDataService.addObservation(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      'owner',
      bloodPressure()
    );
    await healthDataService.addObservation(
      { accountId: ACCOUNT_ID, profileId: OTHER_PROFILE_ID },
      'owner',
      bloodPressure({
        clientObservationId: 'c0000000-0000-4000-8000-000000000010',
      })
    );

    expect(healthDataService.getPendingCount(ACCOUNT_ID, PROFILE_ID)).toBe(1);
    expect(healthDataService.getPendingCount(ACCOUNT_ID, OTHER_PROFILE_ID)).toBe(1);
    expect(healthDataService.getPendingCount(ACCOUNT_ID)).toBe(2);
    expect(healthDataService.getFailedCount(ACCOUNT_ID, PROFILE_ID)).toBe(0);
  });
});

describe('readings that need attention', () => {
  it('keeps a blocked reading visible with entered values and retries it once', async () => {
    setOnline(false);
    const input = bloodPressure({ bpSystolic: 148 });
    await healthDataService.addObservation(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      'owner',
      input
    );

    vi.mocked(api.listProfiles).mockResolvedValue({
      profiles: [profile('viewer')],
    });
    setOnline(true);
    const blocked = await healthDataService.syncPending(ACCOUNT_ID);

    expect(blocked.blocked).toBe(1);
    expect(healthDataService.getFailedCount(ACCOUNT_ID)).toBe(1);

    const cached = OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID);
    expect(cached).toHaveLength(1);
    expect(cached[0].bpSystolic).toBe(148);
    expect(healthDataService.getStatus(ACCOUNT_ID, cached[0])).toEqual({
      state: 'failed',
      error: 'You now have view-only access',
    });

    // Today's online fetch must include the blocked reading, not only the
    // server's list, so its entered values remain visible for a retry.
    vi.mocked(api.listObservations).mockResolvedValue({ observations: [] });
    const visible = await healthDataService.getObservations(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      {}
    );
    expect(visible.map((item) => item.bpSystolic)).toContain(148);
    expect(
      visible.filter((item) => item.clientObservationId === input.clientObservationId)
    ).toHaveLength(1);

    const confirmed: Observation = {
      ...cached[0],
      id: '99999999-9999-4999-8999-999999999999',
      authorName: 'Amina Owner',
    };
    vi.mocked(api.createObservation).mockResolvedValue({ observation: confirmed });
    vi.mocked(api.listProfiles).mockResolvedValue({ profiles: [profile('owner')] });

    const saved = await healthDataService.retryObservation(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      cached[0]
    );

    expect(saved.id).toBe(confirmed.id);
    expect(api.createObservation).toHaveBeenCalledWith(PROFILE_ID, {
      ...input,
      clientObservationId: input.clientObservationId,
    });
    expect(healthDataService.getFailedCount(ACCOUNT_ID)).toBe(0);
    expect(healthDataService.getPendingCount(ACCOUNT_ID)).toBe(0);

    const afterRetry = OfflineManager.getCachedObservations(
      ACCOUNT_ID,
      PROFILE_ID
    );
    expect(afterRetry).toHaveLength(1);
    expect(afterRetry[0].id).toBe(confirmed.id);
    expect(healthDataService.getStatus(ACCOUNT_ID, afterRetry[0])).toEqual({
      state: 'saved',
      error: null,
    });
  });

  it('keeps pending writes attached to their original patient while another profile is active', async () => {
    const otherProfile = {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      displayName: 'Tom Example',
      role: 'owner' as const,
    };

    setOnline(false);
    const input = bloodPressure({ bpSystolic: 139 });
    await healthDataService.addObservation(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      'owner',
      input
    );

    const confirmed: Observation = {
      ...OfflineManager.asPendingObservation(ACCOUNT_ID, PROFILE_ID, input),
      id: '77777777-7777-4777-8777-777777777777',
      authorName: 'Amina Owner',
    };
    vi.mocked(api.createObservation).mockResolvedValue({ observation: confirmed });
    vi.mocked(api.listProfiles).mockResolvedValue({
      profiles: [otherProfile, profile()],
    });

    setOnline(true);
    await healthDataService.syncPending(ACCOUNT_ID);

    expect(api.createObservation).toHaveBeenCalledTimes(1);
    expect(api.createObservation).toHaveBeenCalledWith(PROFILE_ID, expect.anything());
    expect(
      OfflineManager.getCachedObservations(ACCOUNT_ID, otherProfile.id)
    ).toHaveLength(0);
    expect(
      OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID)
    ).toHaveLength(1);
  });

  it('corrects a queued reading in place without a new client id', async () => {
    setOnline(false);
    const input = bloodPressure({ bpSystolic: 150, bpDiastolic: 95 });
    const pending = await healthDataService.addObservation(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      'owner',
      input
    );

    const corrected = await healthDataService.updateObservation(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      pending,
      {
        ...input,
        bpSystolic: 144,
        bpDiastolic: 88,
      }
    );

    expect(corrected.id).toBe(pending.id);
    expect(corrected.bpSystolic).toBe(144);
    expect(corrected.bpDiastolic).toBe(88);
    expect(corrected.clientObservationId).toBe(input.clientObservationId);

    const cached = OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID);
    expect(cached).toHaveLength(1);
    expect(cached[0].bpSystolic).toBe(144);

    const queued = OfflineManager.getPendingWrites(ACCOUNT_ID);
    expect(queued).toHaveLength(1);
    expect(queued[0].input.bpSystolic).toBe(144);
    expect(queued[0].input.clientObservationId).toBe(input.clientObservationId);
    expect(api.createObservation).not.toHaveBeenCalled();
  });

  it('discards a failed reading only after an explicit action', async () => {
    setOnline(false);
    const pending = await healthDataService.addObservation(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      'owner',
      bloodPressure()
    );

    vi.mocked(api.listProfiles).mockResolvedValue({
      profiles: [profile('viewer')],
    });
    setOnline(true);
    await healthDataService.syncPending(ACCOUNT_ID);
    expect(OfflineManager.getFailedCount(ACCOUNT_ID)).toBe(1);

    healthDataService.discardObservation(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      pending
    );

    expect(healthDataService.getFailedCount(ACCOUNT_ID)).toBe(0);
    expect(
      OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID)
    ).toEqual([]);
  });
});

describe('pending correction reconciliation', () => {
  function fakeServer() {
    const rows: Observation[] = [];
    let counter = 1;
    const clone = (row: Observation): Observation => ({ ...row });
    const find = (profileId: string, observationId: string): Observation => {
      const row = rows.find(
        (item) => item.id === observationId && item.profileId === profileId
      );
      if (!row) {
        throw new ApiError(404, 'Observation not found', 'observation_not_found');
      }
      return row;
    };

    return {
      rows,
      async create(profileId: string, input: ObservationInput) {
        const existing = rows.find(
          (row) =>
            row.profileId === profileId &&
            row.clientObservationId === input.clientObservationId
        );
        if (existing) return { observation: clone(existing) };

        const now = new Date().toISOString();
        const row: Observation = {
          id: `99999999-9999-4999-8999-${String(counter++).padStart(12, '0')}`,
          profileId,
          authorAccountId: ACCOUNT_ID,
          authorName: 'Amina Owner',
          kind: input.kind,
          measuredAt: new Date(input.measuredAt).toISOString(),
          wakingDate: input.wakingDate ?? null,
          notes: input.notes?.trim() || null,
          bpSystolic: input.bpSystolic ?? null,
          bpDiastolic: input.bpDiastolic ?? null,
          pulse: input.pulse ?? null,
          glucose: input.glucose ?? null,
          glucoseMealContext: input.glucoseMealContext ?? null,
          temperatureCelsius: input.temperatureCelsius ?? null,
          sleepQuality: input.sleepQuality ?? null,
          clientObservationId: input.clientObservationId ?? null,
          version: 1,
          createdAt: now,
          updatedAt: now,
        };
        rows.push(row);
        return { observation: clone(row) };
      },
      async update(
        profileId: string,
        observationId: string,
        input: ObservationInput,
        options: { expectedVersion?: number } = {}
      ) {
        const row = find(profileId, observationId);
        if (
          options.expectedVersion !== undefined &&
          options.expectedVersion !== row.version
        ) {
          throw new ApiError(
            409,
            'This reading changed on another device. Reload it before saving.',
            'observation_conflict'
          );
        }

        const nextVersion = (row.version ?? 1) + 1;
        Object.assign(row, {
          kind: input.kind,
          measuredAt: new Date(input.measuredAt).toISOString(),
          wakingDate: input.wakingDate ?? null,
          notes: input.notes?.trim() || null,
          bpSystolic: input.bpSystolic ?? null,
          bpDiastolic: input.bpDiastolic ?? null,
          pulse: input.pulse ?? null,
          glucose: input.glucose ?? null,
          glucoseMealContext: input.glucoseMealContext ?? null,
          temperatureCelsius: input.temperatureCelsius ?? null,
          sleepQuality: input.sleepQuality ?? null,
          version: nextVersion,
          updatedAt: new Date(Date.now() + nextVersion * 1000).toISOString(),
        });
        return { observation: clone(row) };
      },
      async get(profileId: string, observationId: string) {
        return { observation: clone(find(profileId, observationId)) };
      },
      async list(profileId: string) {
        return {
          observations: rows
            .filter((row) => row.profileId === profileId)
            .map(clone),
        };
      },
    };
  }

  type FakeServer = ReturnType<typeof fakeServer>;

  function wireServer(server: FakeServer) {
    vi.mocked(api.createObservation).mockImplementation((profileId, input) =>
      server.create(profileId, input)
    );
    vi.mocked(api.updateObservation).mockImplementation(
      (profileId, observationId, input, options) =>
        server.update(profileId, observationId, input, options ?? {})
    );
    vi.mocked(api.getObservation).mockImplementation((profileId, observationId) =>
      server.get(profileId, observationId)
    );
    vi.mocked(api.listObservations).mockImplementation((profileId) =>
      server.list(profileId)
    );
    vi.mocked(api.listProfiles).mockResolvedValue({ profiles: [profile()] });
  }

  function loseCreateResponseAfterCommit(
    server: FakeServer,
    message = 'Cannot reach the server. Check your connection.'
  ) {
    vi.mocked(api.createObservation).mockImplementationOnce(
      async (profileId, input) => {
        await server.create(profileId, input);
        throw new ApiError(0, message, 'network_error');
      }
    );
  }

  function delayedCreateResponse(server: FakeServer) {
    let finish!: () => Promise<void>;
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });

    vi.mocked(api.createObservation).mockImplementationOnce(
      (profileId, input) =>
        new Promise<{ observation: Observation }>((resolve) => {
          finish = async () => {
            resolve(await server.create(profileId, input));
          };
          markStarted();
        })
    );

    return {
      started,
      finish: async () => {
        await finish();
      },
    };
  }

  async function reachableConflict(input: ObservationInput) {
    const server = fakeServer();
    wireServer(server);

    setOnline(false);
    await healthDataService.addObservation(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      'owner',
      input
    );

    setOnline(true);
    loseCreateResponseAfterCommit(server);
    const firstSync = await healthDataService.syncPending(ACCOUNT_ID);
    expect(firstSync.failed).toBe(1);
    expect(server.rows).toHaveLength(1);

    // Another device edits the already saved row on the server.
    await server.update(
      PROFILE_ID,
      server.rows[0].id,
      { ...input, bpSystolic: 165, bpDiastolic: 100 },
      { expectedVersion: 1 }
    );
    expect(server.rows[0]).toMatchObject({ bpSystolic: 165, version: 2 });

    const local = OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID)[0];
    await healthDataService.updateObservation(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      local,
      { ...input, bpSystolic: 144, bpDiastolic: 88 }
    );

    vi.mocked(api.updateObservation).mockClear();
    const secondSync = await healthDataService.syncPending(ACCOUNT_ID);
    expect(secondSync.blocked).toBe(1);
    expect(vi.mocked(api.updateObservation)).not.toHaveBeenCalled();
    expect(server.rows[0]).toMatchObject({ bpSystolic: 165, version: 2 });

    const visible = OfflineManager.getCachedObservations(
      ACCOUNT_ID,
      PROFILE_ID
    );
    expect(visible).toHaveLength(1);
    expect(visible[0].bpSystolic).toBe(144);
    expect(OfflineManager.getPendingWrites(ACCOUNT_ID)).toHaveLength(1);

    return { server, visible: visible[0] };
  }

  it('reconciles a correction after the create response was lost before reconnect sync', async () => {
    const server = fakeServer();
    wireServer(server);
    const input = bloodPressure({ bpSystolic: 150, bpDiastolic: 95 });
    loseCreateResponseAfterCommit(server);

    setOnline(true);
    const queued = await healthDataService.addObservation(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      'owner',
      input
    );
    expect(queued.id).toBe(`local_${input.clientObservationId}`);
    expect(server.rows).toHaveLength(1);
    expect(server.rows[0].bpSystolic).toBe(150);

    const corrected = await healthDataService.updateObservation(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      queued,
      { ...input, bpSystolic: 144, bpDiastolic: 88 }
    );
    expect(corrected.bpSystolic).toBe(144);
    expect(OfflineManager.getPendingWrites(ACCOUNT_ID)[0].revision).toBe(2);

    const result = await healthDataService.syncPending(ACCOUNT_ID);
    expect(result.synced).toBe(1);
    expect(server.rows).toHaveLength(1);
    expect(server.rows[0]).toMatchObject({
      bpSystolic: 144,
      bpDiastolic: 88,
      version: 2,
      authorAccountId: ACCOUNT_ID,
      profileId: PROFILE_ID,
    });
    expect(OfflineManager.getPendingWrites(ACCOUNT_ID)).toEqual([]);

    const cached = OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID);
    expect(cached).toHaveLength(1);
    expect(cached[0]).toMatchObject({
      id: server.rows[0].id,
      bpSystolic: 144,
      authorAccountId: ACCOUNT_ID,
      profileId: PROFILE_ID,
    });
    expect(healthDataService.getStatus(ACCOUNT_ID, cached[0])).toEqual({
      state: 'saved',
      error: null,
    });

    // Today's reading list and the date range used by the report both show
    // the corrected value after the server fetch.
    const today = await healthDataService.getObservations({
      accountId: ACCOUNT_ID,
      profileId: PROFILE_ID,
    });
    expect(today).toHaveLength(1);
    expect(today[0].bpSystolic).toBe(144);

    const reportRange = await healthDataService.getObservations(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      { startDate: '2026-12-01', endDate: '2026-12-31' }
    );
    expect(reportRange).toHaveLength(1);
    expect(reportRange[0].bpSystolic).toBe(144);

    setOnline(false);
    const offline = await healthDataService.getObservations({
      accountId: ACCOUNT_ID,
      profileId: PROFILE_ID,
    });
    expect(offline).toHaveLength(1);
    expect(offline[0].bpSystolic).toBe(144);
  });

  it('reconciles the same lost response through the manual retry path', async () => {
    const server = fakeServer();
    wireServer(server);
    const input = bloodPressure({ bpSystolic: 152, bpDiastolic: 96 });

    setOnline(false);
    const pending = await healthDataService.addObservation(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      'owner',
      input
    );

    setOnline(true);
    loseCreateResponseAfterCommit(server);
    await expect(
      healthDataService.retryObservation(
        { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
        pending
      )
    ).rejects.toThrow(/Cannot reach the server/);

    expect(healthDataService.getFailedCount(ACCOUNT_ID)).toBe(1);
    const stored = OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID)[0];
    expect(stored.bpSystolic).toBe(152);

    const corrected = await healthDataService.updateObservation(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      stored,
      { ...input, bpSystolic: 146, bpDiastolic: 90 }
    );
    expect(corrected.bpSystolic).toBe(146);

    const saved = await healthDataService.retryObservation(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      corrected
    );
    expect(saved.bpSystolic).toBe(146);
    expect(server.rows).toHaveLength(1);
    expect(server.rows[0]).toMatchObject({
      bpSystolic: 146,
      bpDiastolic: 90,
      version: 2,
      authorAccountId: ACCOUNT_ID,
    });
    expect(OfflineManager.getPendingWrites(ACCOUNT_ID)).toEqual([]);

    const cached = OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID);
    expect(cached).toHaveLength(1);
    expect(cached[0].bpSystolic).toBe(146);
    expect(healthDataService.getStatus(ACCOUNT_ID, cached[0])).toEqual({
      state: 'saved',
      error: null,
    });
  });

  it('keeps a correction made while a reconnect upload is still pending', async () => {
    const server = fakeServer();
    wireServer(server);
    const input = bloodPressure({ bpSystolic: 148, bpDiastolic: 92 });

    setOnline(false);
    const pending = await healthDataService.addObservation(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      'owner',
      input
    );

    const delayed = delayedCreateResponse(server);
    setOnline(true);
    const syncPromise = healthDataService.syncPending(ACCOUNT_ID);
    await delayed.started;

    const corrected = await healthDataService.updateObservation(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      pending,
      { ...input, bpSystolic: 142, bpDiastolic: 86 }
    );
    expect(corrected.bpSystolic).toBe(142);
    expect(OfflineManager.getPendingWrites(ACCOUNT_ID)[0].revision).toBe(2);

    await delayed.finish();
    const result = await syncPromise;
    expect(result.synced).toBe(1);
    expect(server.rows).toHaveLength(1);
    expect(server.rows[0]).toMatchObject({
      bpSystolic: 142,
      bpDiastolic: 86,
      version: 2,
    });
    expect(OfflineManager.getPendingWrites(ACCOUNT_ID)).toEqual([]);

    const cached = OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID);
    expect(cached).toHaveLength(1);
    expect(cached[0].bpSystolic).toBe(142);
  });

  it('keeps a correction made while a manual retry upload is still pending', async () => {
    const server = fakeServer();
    wireServer(server);
    const input = bloodPressure({ bpSystolic: 138, bpDiastolic: 84 });

    setOnline(false);
    const pending = await healthDataService.addObservation(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      'owner',
      input
    );

    const delayed = delayedCreateResponse(server);
    setOnline(true);
    const retryPromise = healthDataService.retryObservation(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      pending
    );
    await delayed.started;

    const corrected = await healthDataService.updateObservation(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      pending,
      { ...input, bpSystolic: 132, bpDiastolic: 80 }
    );
    expect(corrected.bpSystolic).toBe(132);
    expect(OfflineManager.getPendingWrites(ACCOUNT_ID)[0].revision).toBe(2);

    await delayed.finish();
    const saved = await retryPromise;
    expect(saved.bpSystolic).toBe(132);
    expect(server.rows).toHaveLength(1);
    expect(server.rows[0]).toMatchObject({
      bpSystolic: 132,
      bpDiastolic: 80,
      version: 2,
    });
    expect(OfflineManager.getPendingWrites(ACCOUNT_ID)).toEqual([]);

    const cached = OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID);
    expect(cached).toHaveLength(1);
    expect(cached[0].bpSystolic).toBe(132);
  });

  it('keeps a differing correction visible and lets the user adopt the saved version', async () => {
    const input = bloodPressure({ bpSystolic: 150, bpDiastolic: 95 });
    const { visible } = await reachableConflict(input);

    const status = healthDataService.getStatus(ACCOUNT_ID, visible);
    expect(status.state).toBe('failed');
    expect(status.conflict).toBe(true);
    expect(status.error).toContain('165/100 mmHg');

    const adopted = await healthDataService.resolveObservationConflict(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      visible,
      'keep_saved'
    );
    expect(adopted.bpSystolic).toBe(165);
    expect(adopted.bpDiastolic).toBe(100);
    expect(OfflineManager.getPendingWrites(ACCOUNT_ID)).toEqual([]);

    const cached = OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID);
    expect(cached).toHaveLength(1);
    expect(cached[0]).toMatchObject({
      id: adopted.id,
      bpSystolic: 165,
      authorAccountId: ACCOUNT_ID,
    });
    expect(healthDataService.getStatus(ACCOUNT_ID, cached[0])).toEqual({
      state: 'saved',
      error: null,
    });
  });

  it('keeps the local correction over the saved version only after an explicit choice', async () => {
    const input = bloodPressure({ bpSystolic: 150, bpDiastolic: 95 });
    const { server, visible } = await reachableConflict(input);

    const saved = await healthDataService.resolveObservationConflict(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      visible,
      'keep_local'
    );

    expect(saved.bpSystolic).toBe(144);
    expect(saved.bpDiastolic).toBe(88);
    expect(server.rows).toHaveLength(1);
    expect(server.rows[0]).toMatchObject({
      bpSystolic: 144,
      bpDiastolic: 88,
      version: 3,
      authorAccountId: ACCOUNT_ID,
      profileId: PROFILE_ID,
    });
    expect(OfflineManager.getPendingWrites(ACCOUNT_ID)).toEqual([]);

    const cached = OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID);
    expect(cached).toHaveLength(1);
    expect(cached[0].bpSystolic).toBe(144);
    expect(healthDataService.getStatus(ACCOUNT_ID, cached[0])).toEqual({
      state: 'saved',
      error: null,
    });
  });

  it('does not overwrite an edit that lands while the user resolves a conflict', async () => {
    const input = bloodPressure({ bpSystolic: 150, bpDiastolic: 95 });
    const { server, visible } = await reachableConflict(input);

    vi.mocked(api.updateObservation).mockImplementationOnce(
      async (profileId, observationId, payload, options) => {
        // A newer server edit lands between the read and the guarded save.
        await server.update(
          profileId,
          observationId,
          { ...input, bpSystolic: 172, bpDiastolic: 104 },
          { expectedVersion: 2 }
        );
        return server.update(profileId, observationId, payload, options ?? {});
      }
    );

    await expect(
      healthDataService.resolveObservationConflict(
        { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
        visible,
        'keep_local'
      )
    ).rejects.toThrow(/172\/104 mmHg/);

    expect(server.rows[0]).toMatchObject({
      bpSystolic: 172,
      bpDiastolic: 104,
      version: 3,
    });
    expect(OfflineManager.getPendingWrites(ACCOUNT_ID)).toHaveLength(1);

    const afterRace = OfflineManager.getCachedObservations(
      ACCOUNT_ID,
      PROFILE_ID
    );
    expect(afterRace[0].bpSystolic).toBe(144);
    const status = healthDataService.getStatus(ACCOUNT_ID, afterRace[0]);
    expect(status.state).toBe('failed');
    expect(status.conflict).toBe(true);
    expect(status.error).toContain('172/104 mmHg');
  });

  it('does not overwrite a newer edit saved before Keep my change is tapped', async () => {
    const input = bloodPressure({ bpSystolic: 150, bpDiastolic: 95 });
    const { server, visible } = await reachableConflict(input);

    // The user was shown the saved 165/100 (version 2) against their local
    // 144/88 draft. Another device saves 172/104 (version 3) before they tap
    // "Keep my change", so that first tap must not overwrite version 3.
    await server.update(
      PROFILE_ID,
      server.rows[0].id,
      { ...input, bpSystolic: 172, bpDiastolic: 104 },
      { expectedVersion: 2 }
    );
    expect(server.rows[0]).toMatchObject({
      bpSystolic: 172,
      bpDiastolic: 104,
      version: 3,
    });

    vi.mocked(api.updateObservation).mockClear();
    await expect(
      healthDataService.resolveObservationConflict(
        { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
        visible,
        'keep_local'
      )
    ).rejects.toThrow(/172\/104 mmHg/);

    // No update was sent: version 3 is intact and the local draft is kept.
    expect(vi.mocked(api.updateObservation)).not.toHaveBeenCalled();
    expect(server.rows[0]).toMatchObject({
      bpSystolic: 172,
      bpDiastolic: 104,
      version: 3,
    });
    const writes = OfflineManager.getPendingWrites(ACCOUNT_ID);
    expect(writes).toHaveLength(1);
    expect(writes[0].input).toMatchObject({
      bpSystolic: 144,
      bpDiastolic: 88,
      clientObservationId: input.clientObservationId,
    });
    expect(writes[0].conflict?.serverObservation).toMatchObject({
      bpSystolic: 172,
      bpDiastolic: 104,
      version: 3,
    });

    // The refreshed conflict is what Today now shows.
    const afterFirstChoice = OfflineManager.getCachedObservations(
      ACCOUNT_ID,
      PROFILE_ID
    );
    expect(afterFirstChoice).toHaveLength(1);
    expect(afterFirstChoice[0].bpSystolic).toBe(144);
    const status = healthDataService.getStatus(ACCOUNT_ID, afterFirstChoice[0]);
    expect(status.state).toBe('failed');
    expect(status.conflict).toBe(true);
    expect(status.error).toContain('172/104 mmHg');

    // A second explicit choice, now made against version 3, succeeds through
    // the guarded update.
    const saved = await healthDataService.resolveObservationConflict(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      afterFirstChoice[0],
      'keep_local'
    );
    expect(saved).toMatchObject({
      bpSystolic: 144,
      bpDiastolic: 88,
      version: 4,
    });
    expect(vi.mocked(api.updateObservation)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.updateObservation)).toHaveBeenCalledWith(
      PROFILE_ID,
      server.rows[0].id,
      expect.objectContaining({ bpSystolic: 144, bpDiastolic: 88 }),
      { expectedVersion: 3 }
    );
    expect(server.rows).toHaveLength(1);
    expect(server.rows[0]).toMatchObject({
      bpSystolic: 144,
      bpDiastolic: 88,
      version: 4,
    });
    expect(OfflineManager.getPendingWrites(ACCOUNT_ID)).toEqual([]);
    expect(
      OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID)[0]
    ).toMatchObject({ bpSystolic: 144, bpDiastolic: 88 });
  });

  it('confirms without overwriting when the newest saved row already matches the draft', async () => {
    const input = bloodPressure({ bpSystolic: 150, bpDiastolic: 95 });
    const { server, visible } = await reachableConflict(input);

    // Another device saves exactly the values in the local draft before the
    // user taps "Keep my change": confirming it overwrites nothing.
    await server.update(
      PROFILE_ID,
      server.rows[0].id,
      { ...input, bpSystolic: 144, bpDiastolic: 88 },
      { expectedVersion: 2 }
    );
    expect(server.rows[0]).toMatchObject({
      bpSystolic: 144,
      bpDiastolic: 88,
      version: 3,
    });

    vi.mocked(api.updateObservation).mockClear();
    const saved = await healthDataService.resolveObservationConflict(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      visible,
      'keep_local'
    );

    expect(saved).toMatchObject({
      bpSystolic: 144,
      bpDiastolic: 88,
      version: 3,
    });
    expect(vi.mocked(api.updateObservation)).not.toHaveBeenCalled();
    expect(server.rows[0]).toMatchObject({ bpSystolic: 144, version: 3 });
    expect(OfflineManager.getPendingWrites(ACCOUNT_ID)).toEqual([]);
    expect(
      healthDataService.getStatus(
        ACCOUNT_ID,
        OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID)[0]
      )
    ).toEqual({ state: 'saved', error: null });
  });

  it('preserves author ownership instead of applying a correction to another author’s row', async () => {
    const server = fakeServer();
    wireServer(server);
    const input = bloodPressure({ bpSystolic: 150, bpDiastolic: 95 });

    setOnline(false);
    await healthDataService.addObservation(
      { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
      'owner',
      input
    );

    // Simulate a conflicting server row with the same client id but another
    // author. The client must never rewrite it.
    const foreign: Observation = {
      ...(await server.create(PROFILE_ID, input)).observation,
      authorAccountId: '33333333-3333-4333-8333-333333333333',
      authorName: 'Chidi Recorder',
      bpSystolic: 160,
    };
    server.rows.splice(0, server.rows.length, foreign);
    vi.mocked(api.createObservation).mockResolvedValue({
      observation: { ...foreign },
    });

    setOnline(true);
    const result = await healthDataService.syncPending(ACCOUNT_ID);
    expect(result.blocked).toBe(1);
    expect(vi.mocked(api.updateObservation)).not.toHaveBeenCalled();
    expect(server.rows).toHaveLength(1);
    expect(server.rows[0].authorAccountId).toBe(foreign.authorAccountId);
    expect(server.rows[0].bpSystolic).toBe(160);
    expect(OfflineManager.getPendingWrites(ACCOUNT_ID)).toHaveLength(1);
    expect(
      OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID)[0].bpSystolic
    ).toBe(150);
  });
});

describe('revoked access', () => {
  it('purges the cached history and announces a 404 from a profile endpoint', async () => {
    OfflineManager.cacheObservations(ACCOUNT_ID, PROFILE_ID, [
      {
        id: '99999999-9999-4999-8999-999999999999',
        profileId: PROFILE_ID,
        authorAccountId: ACCOUNT_ID,
        authorName: 'Amina Owner',
        kind: 'blood_pressure',
        measuredAt: '2026-12-10T08:30:00.000Z',
        wakingDate: null,
        notes: null,
        bpSystolic: 121,
        bpDiastolic: 79,
        pulse: 70,
        glucose: null,
        glucoseMealContext: null,
        temperatureCelsius: null,
        sleepQuality: null,
        clientObservationId: null,
        createdAt: '2026-12-10T08:30:00.000Z',
        updatedAt: '2026-12-10T08:30:00.000Z',
      },
    ]);

    vi.mocked(api.listObservations).mockRejectedValue(
      new ApiError(404, 'Profile not found', 'profile_not_found')
    );

    const events: CustomEvent[] = [];
    const handler = (event: Event) => events.push(event as CustomEvent);
    window.addEventListener('profile:access-revoked', handler);

    await expect(
      healthDataService.getObservations({
        accountId: ACCOUNT_ID,
        profileId: PROFILE_ID,
      })
    ).rejects.toThrow('Profile not found');

    window.removeEventListener('profile:access-revoked', handler);

    expect(
      OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID)
    ).toEqual([]);
    expect(events).toHaveLength(1);
    expect(events[0].detail).toEqual({
      accountId: ACCOUNT_ID,
      profileId: PROFILE_ID,
    });
  });
});

describe('complete report loading', () => {
  const REPORT_RANGE = {
    startDate: '2026-01-01T00:00:00+01:00',
    endDate: '2026-05-06T23:59:59.999+01:00',
  };
  const CONTEXT = { accountId: ACCOUNT_ID, profileId: PROFILE_ID };

  function fullRangeServer() {
    const bloodPressureRows = Array.from({ length: 504 }, (_, index) =>
      reportReading(index)
    );
    const sleepRow = serverReading({
      id: '20000000-0000-4000-8000-000000000001',
      kind: 'sleep_quality',
      measuredAt: '2026-05-06T23:20:00.000Z',
      wakingDate: '2026-01-01',
      sleepQuality: 2,
      createdAt: '2026-05-06T23:20:00.000Z',
    });
    const ordered = [...bloodPressureRows, sleepRow].sort((left, right) => {
      const measured =
        new Date(right.measuredAt).getTime() -
        new Date(left.measuredAt).getTime();
      if (measured !== 0) return measured;
      const created =
        new Date(right.createdAt).getTime() -
        new Date(left.createdAt).getTime();
      if (created !== 0) return created;
      return right.id.localeCompare(left.id);
    });
    return {
      all: ordered,
      firstPage: ordered.slice(0, 500),
      secondPage: ordered.slice(500),
    };
  }

  it('follows the cursor through all 504 tied readings and the waking-date sleep entry', async () => {
    const server = fullRangeServer();
    expect(server.secondPage).toHaveLength(5);
    expect(
      server.firstPage.some(
        (row) =>
          row.kind === 'blood_pressure' &&
          row.measuredAt === '2026-01-01T07:00:00.000Z'
      )
    ).toBe(false);

    vi.mocked(api.listObservations)
      .mockResolvedValueOnce({
        observations: server.firstPage,
        pagination: { limit: 500, hasMore: true, nextCursor: 'cursor-page-2' },
      })
      .mockResolvedValueOnce({
        observations: server.secondPage,
        pagination: { limit: 500, hasMore: false, nextCursor: null },
      });

    const result = await healthDataService.getReportObservations(
      CONTEXT,
      REPORT_RANGE
    );

    expect(result.observations).toHaveLength(505);
    expect(new Set(result.observations.map((row) => row.id)).size).toBe(505);
    expect(result.unconfirmedCount).toBe(0);

    // The earliest day survived the page boundary and keeps all four readings.
    const firstDay = result.observations.filter(
      (row) =>
        row.kind === 'blood_pressure' &&
        row.measuredAt === '2026-01-01T07:00:00.000Z'
    );
    expect(firstDay).toHaveLength(4);
    const sleep = result.observations.filter(
      (row) => row.kind === 'sleep_quality'
    );
    expect(sleep).toHaveLength(1);
    expect(sleep[0].wakingDate).toBe('2026-01-01');

    const calls = vi.mocked(api.listObservations).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0][1]).toEqual({
      ...REPORT_RANGE,
      limit: 500,
    });
    expect(calls[1][1]).toEqual({
      ...REPORT_RANGE,
      limit: 500,
      cursor: 'cursor-page-2',
    });
    expect(
      OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID)
    ).toHaveLength(505);
  });

  it('rejects a truncated first page instead of returning a complete-looking report', async () => {
    vi.mocked(api.listObservations).mockResolvedValue({
      observations: [reportReading(0)],
      pagination: { limit: 500, hasMore: true, nextCursor: null },
    });

    await expect(
      healthDataService.getReportObservations(CONTEXT, REPORT_RANGE)
    ).rejects.toThrow(/The full date range could not be loaded/);
    expect(
      OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID)
    ).toEqual([]);
  });

  it('rejects a repeated cursor and an unpaginated 500-row page', async () => {
    vi.mocked(api.listObservations)
      .mockResolvedValueOnce({
        observations: [reportReading(0)],
        pagination: { limit: 500, hasMore: true, nextCursor: 'same-cursor' },
      })
      .mockResolvedValueOnce({
        observations: [reportReading(1)],
        pagination: { limit: 500, hasMore: true, nextCursor: 'same-cursor' },
      });

    await expect(
      healthDataService.getReportObservations(CONTEXT, REPORT_RANGE)
    ).rejects.toThrow(/The full date range could not be loaded/);

    vi.mocked(api.listObservations).mockReset();
    vi.mocked(api.listObservations).mockResolvedValue({
      observations: Array.from({ length: 500 }, (_, index) =>
        reportReading(index)
      ),
    });

    // A server that caps at 500 rows without a continuation indicator cannot
    // prove completeness, so the report refuses it.
    await expect(
      healthDataService.getReportObservations(CONTEXT, REPORT_RANGE)
    ).rejects.toThrow(/The full date range could not be loaded/);
  });

  it('rejects when a later page fails mid-load', async () => {
    vi.mocked(api.listObservations)
      .mockResolvedValueOnce({
        observations: [reportReading(0)],
        pagination: { limit: 500, hasMore: true, nextCursor: 'cursor-page-2' },
      })
      .mockRejectedValueOnce(
        new ApiError(0, 'Cannot reach the server. Check your connection.', 'network_error')
      );

    await expect(
      healthDataService.getReportObservations(CONTEXT, REPORT_RANGE)
    ).rejects.toThrow(/The server could not be reached to load the full date range/);
    expect(
      OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID)
    ).toEqual([]);
  });

  it('does not build a 30-day report from a cache holding only one week when offline', async () => {
    const week = weekOfReadings();
    expect(week).toHaveLength(28);
    vi.mocked(api.listObservations).mockResolvedValue({
      observations: week,
      pagination: { limit: 500, hasMore: false, nextCursor: null },
    });

    const loadedWeek = await healthDataService.getObservations(CONTEXT, {
      startDate: '2026-12-10T00:00:00+01:00',
      endDate: '2026-12-16T23:59:59.999+01:00',
    });
    expect(loadedWeek).toHaveLength(28);
    expect(
      OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID)
    ).toHaveLength(28);

    vi.mocked(api.listObservations).mockClear();
    setOnline(false);

    await expect(
      healthDataService.getReportObservations(CONTEXT, {
        startDate: '2026-11-17T00:00:00+01:00',
        endDate: '2026-12-16T23:59:59.999+01:00',
      })
    ).rejects.toThrow(/Connect to the internet to load the full date range/);
    expect(api.listObservations).not.toHaveBeenCalled();
    // The partial cache still exists for Today, but it is never substituted
    // for the complete report range.
    expect(
      OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID)
    ).toHaveLength(28);
  });

  it('does not build a 30-day report from a cache holding only one week when the network fails', async () => {
    const week = weekOfReadings();
    vi.mocked(api.listObservations).mockResolvedValueOnce({
      observations: week,
      pagination: { limit: 500, hasMore: false, nextCursor: null },
    });
    await healthDataService.getObservations(CONTEXT, {
      startDate: '2026-12-10T00:00:00+01:00',
      endDate: '2026-12-16T23:59:59.999+01:00',
    });
    expect(
      OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID)
    ).toHaveLength(28);

    vi.mocked(api.listObservations).mockRejectedValue(
      new ApiError(0, 'Cannot reach the server. Check your connection.', 'network_error')
    );
    setOnline(true);

    await expect(
      healthDataService.getReportObservations(CONTEXT, {
        startDate: '2026-11-17T00:00:00+01:00',
        endDate: '2026-12-16T23:59:59.999+01:00',
      })
    ).rejects.toThrow(/The server could not be reached to load the full date range/);
    expect(
      OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID)
    ).toHaveLength(28);
  });
});
