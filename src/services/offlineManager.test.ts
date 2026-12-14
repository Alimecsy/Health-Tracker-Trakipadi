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

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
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
