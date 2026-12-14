import React, { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
      acceptInvitation: vi.fn(),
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

const PRIVATE_PROFILE: PatientProfile = {
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  displayName: 'Tom Example',
  role: 'owner',
};

const SHARED_PROFILE: PatientProfile = {
  id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  displayName: 'Shared Example',
  role: 'viewer',
};

const CACHED_READING: Observation = {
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
};

function setOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', {
    configurable: true,
    value,
  });
}

function Probe() {
  const { profiles, activeProfile, isLoading, acceptInvitation } = useAuth();
  const [acceptance, setAcceptance] = useState('');
  return (
    <div>
      <span data-testid="loading">{String(isLoading)}</span>
      <span data-testid="profiles">
        {profiles.map((profile) => profile.id).join(',')}
      </span>
      <span data-testid="roles">
        {profiles.map((profile) => `${profile.id}:${profile.role}`).join(',')}
      </span>
      <span data-testid="active">{activeProfile?.id ?? 'none'}</span>
      <span data-testid="acceptance">{acceptance}</span>
      <button
        onClick={() => {
          void acceptInvitation('invitation-code-for-tests').then((result) =>
            setAcceptance(`${result.profile.id}:${result.isMember}`)
          );
        }}
      >
        accept invitation
      </button>
    </div>
  );
}

async function renderSignedIn(profile: PatientProfile) {
  localStorage.setItem('token', 'test-session-token');
  vi.mocked(api.me).mockResolvedValue({
    user: USER,
    profiles: [profile],
  });

  render(
    <AuthProvider>
      <Probe />
    </AuthProvider>
  );

  await waitFor(() =>
    expect(screen.getByTestId('active').textContent).toBe(profile.id)
  );
}

async function renderSignedInViewer() {
  await renderSignedIn(VIEWER_PROFILE);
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

describe('invitation acceptance', () => {
  it('keeps a private profile and activates the joined shared profile', async () => {
    await renderSignedIn(PRIVATE_PROFILE);

    vi.mocked(api.acceptInvitation).mockResolvedValue({ profile: SHARED_PROFILE });
    vi.mocked(api.listProfiles).mockResolvedValue({
      profiles: [PRIVATE_PROFILE, SHARED_PROFILE],
    });

    fireEvent.click(screen.getByRole('button', { name: 'accept invitation' }));

    await waitFor(() =>
      expect(screen.getByTestId('active').textContent).toBe(SHARED_PROFILE.id)
    );

    expect(screen.getByTestId('acceptance').textContent).toBe(
      `${SHARED_PROFILE.id}:true`
    );
    expect(screen.getByTestId('profiles').textContent).toBe(
      `${PRIVATE_PROFILE.id},${SHARED_PROFILE.id}`
    );
    expect(api.acceptInvitation).toHaveBeenCalledWith('invitation-code-for-tests');
  });

  it('still shows the joined profile when the follow-up refresh fails', async () => {
    await renderSignedIn(PRIVATE_PROFILE);

    vi.mocked(api.acceptInvitation).mockResolvedValue({ profile: SHARED_PROFILE });
    vi.mocked(api.listProfiles).mockRejectedValue(new Error('offline'));

    fireEvent.click(screen.getByRole('button', { name: 'accept invitation' }));

    await waitFor(() =>
      expect(screen.getByTestId('active').textContent).toBe(SHARED_PROFILE.id)
    );

    const ids = screen.getByTestId('profiles').textContent ?? '';
    expect(ids).toContain(PRIVATE_PROFILE.id);
    expect(ids).toContain(SHARED_PROFILE.id);
    expect(screen.getByTestId('acceptance').textContent).toBe(
      `${SHARED_PROFILE.id}:true`
    );
  });

  it('treats a successful empty refresh as authoritative and purges stale cache', async () => {
    await renderSignedIn(PRIVATE_PROFILE);

    OfflineManager.cacheObservations(ACCOUNT_ID, PRIVATE_PROFILE.id, [
      CACHED_READING,
    ]);
    OfflineManager.cacheObservations(ACCOUNT_ID, SHARED_PROFILE.id, [
      CACHED_READING,
    ]);

    vi.mocked(api.acceptInvitation).mockResolvedValue({ profile: SHARED_PROFILE });
    vi.mocked(api.listProfiles).mockResolvedValue({ profiles: [] });

    fireEvent.click(screen.getByRole('button', { name: 'accept invitation' }));

    await waitFor(() =>
      expect(screen.getByTestId('acceptance').textContent).toBe(
        `${SHARED_PROFILE.id}:false`
      )
    );

    // The server says no membership remains, so the joined profile is not
    // re-added and neither profile's cached readings survive.
    expect(screen.getByTestId('profiles').textContent).toBe('');
    expect(screen.getByTestId('active').textContent).toBe('none');
    expect(
      OfflineManager.getCachedObservations(ACCOUNT_ID, PRIVATE_PROFILE.id)
    ).toEqual([]);
    expect(
      OfflineManager.getCachedObservations(ACCOUNT_ID, SHARED_PROFILE.id)
    ).toEqual([]);
  });

  it('keeps the remaining private profile when the joined profile is gone', async () => {
    await renderSignedIn(PRIVATE_PROFILE);

    vi.mocked(api.acceptInvitation).mockResolvedValue({ profile: SHARED_PROFILE });
    vi.mocked(api.listProfiles).mockResolvedValue({
      profiles: [PRIVATE_PROFILE],
    });

    fireEvent.click(screen.getByRole('button', { name: 'accept invitation' }));

    await waitFor(() =>
      expect(screen.getByTestId('acceptance').textContent).toBe(
        `${SHARED_PROFILE.id}:false`
      )
    );

    expect(screen.getByTestId('profiles').textContent).toBe(PRIVATE_PROFILE.id);
    expect(screen.getByTestId('active').textContent).toBe(PRIVATE_PROFILE.id);
  });

  it('re-reads roles when the server reports a permission change', async () => {
    await renderSignedIn({ ...VIEWER_PROFILE, role: 'recorder' });

    vi.mocked(api.listProfiles).mockResolvedValue({
      profiles: [{ ...VIEWER_PROFILE, role: 'viewer' }],
    });

    act(() => {
      window.dispatchEvent(
        new CustomEvent('profile:permissions-changed', {
          detail: { accountId: ACCOUNT_ID, profileId: PROFILE_ID },
        })
      );
    });

    await waitFor(() =>
      expect(screen.getByTestId('roles').textContent).toBe(`${PROFILE_ID}:viewer`)
    );
  });
});
