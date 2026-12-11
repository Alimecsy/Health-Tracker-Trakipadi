import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from './AuthContext';
import { OfflineManager } from '../services/offlineManager';
import { healthDataService } from '../services/healthData';
import { api } from '../services/api';
import { Observation, PatientProfile } from '../types';

vi.mock('../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      me: vi.fn(),
      listProfiles: vi.fn(),
      listObservations: vi.fn(),
      createObservation: vi.fn(),
    },
  };
});

const ACCOUNT_ID = '22222222-2222-4222-8222-222222222222';
const PROFILE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER = {
  id: ACCOUNT_ID,
  name: 'Ben Viewer',
  email: 'viewer@example.test',
};

const VIEWER_PROFILE: PatientProfile = {
  id: PROFILE_ID,
  displayName: 'Margaret Example',
  role: 'viewer',
};

const CACHED_READING: Observation = {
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
};

function setOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', {
    configurable: true,
    value,
  });
}

function Probe() {
  const { profiles, activeProfile, isLoading } = useAuth();
  return (
    <div>
      <span data-testid="loading">{String(isLoading)}</span>
      <span data-testid="profiles">
        {profiles.map((profile) => profile.id).join(',')}
      </span>
      <span data-testid="active">{activeProfile?.id ?? 'none'}</span>
    </div>
  );
}

async function renderSignedInViewer() {
  localStorage.setItem('token', 'test-session-token');
  vi.mocked(api.me).mockResolvedValue({
    user: USER,
    profiles: [VIEWER_PROFILE],
  });

  render(
    <AuthProvider>
      <Probe />
    </AuthProvider>
  );

  await waitFor(() =>
    expect(screen.getByTestId('active').textContent).toBe(PROFILE_ID)
  );
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  setOnline(false);
});

describe('membership refresh', () => {
  it('applies an empty profile list and purges the only cached history', async () => {
    await renderSignedInViewer();

    OfflineManager.cacheObservations(ACCOUNT_ID, PROFILE_ID, [CACHED_READING]);

    vi.mocked(api.listProfiles).mockResolvedValue({ profiles: [] });

    await act(async () => {
      setOnline(true);
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() =>
      expect(screen.getByTestId('profiles').textContent).toBe('')
    );
    expect(screen.getByTestId('active').textContent).toBe('none');
    expect(
      OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID)
    ).toEqual([]);

    // Going offline again must not resurrect the revoked profile's history.
    setOnline(false);
    const offline = await healthDataService.getObservations({
      accountId: ACCOUNT_ID,
      profileId: PROFILE_ID,
    });
    expect(offline).toEqual([]);
  });

  it('removes a profile from the screen when a profile request denies access', async () => {
    await renderSignedInViewer();

    OfflineManager.cacheObservations(ACCOUNT_ID, PROFILE_ID, [CACHED_READING]);

    act(() => {
      window.dispatchEvent(
        new CustomEvent('profile:access-revoked', {
          detail: { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
        })
      );
    });

    await waitFor(() =>
      expect(screen.getByTestId('profiles').textContent).toBe('')
    );
    expect(screen.getByTestId('active').textContent).toBe('none');
    expect(
      OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID)
    ).toEqual([]);
  });
});
