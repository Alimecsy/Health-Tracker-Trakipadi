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
