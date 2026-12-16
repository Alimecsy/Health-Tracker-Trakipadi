import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Dashboard from './Dashboard';
import { Observation } from '../types';
import {
  addDaysToDateKey,
  todayDateKey,
  zonedDateTimeToIso,
} from '../utils/time';

const mocks = vi.hoisted(() => ({
  auth: {
    user: {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Amina Owner',
      email: 'owner@example.test',
    },
    profiles: [] as { id: string; displayName: string; role: string }[],
    activeProfile: {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      displayName: 'Margaret Example',
      role: 'owner',
    } as { id: string; displayName: string; role: 'owner' | 'recorder' | 'viewer' } | null,
    createProfile: vi.fn(),
  },
  navigate: vi.fn(),
  getObservations: vi.fn(),
  getPendingCount: vi.fn(),
  getFailedCount: vi.fn(),
  getStatus: vi.fn(),
  retryObservation: vi.fn(),
  discardObservation: vi.fn(),
  resolveObservationConflict: vi.fn(),
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => mocks.auth,
}));

vi.mock('../services/healthData', () => ({
  healthDataService: {
    getObservations: mocks.getObservations,
    getPendingCount: mocks.getPendingCount,
    getFailedCount: mocks.getFailedCount,
    getStatus: mocks.getStatus,
    retryObservation: mocks.retryObservation,
    discardObservation: mocks.discardObservation,
    resolveObservationConflict: mocks.resolveObservationConflict,
  },
}));

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return {
    ...actual,
    useNavigate: () => mocks.navigate,
  };
});

vi.mock('react-hot-toast', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const PROFILE = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  displayName: 'Margaret Example',
  role: 'owner' as const,
};

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function observation(overrides: Partial<Observation> = {}): Observation {
  return {
    id: '99999999-9999-4999-8999-999999999999',
    profileId: PROFILE.id,
    authorAccountId: ACCOUNT_ID,
    authorName: 'Amina Owner',
    kind: 'blood_pressure',
    measuredAt: zonedDateTimeToIso(`${todayDateKey()}T23:55`),
    wakingDate: null,
    notes: null,
    bpSystolic: 118,
    bpDiastolic: 76,
    pulse: 68,
    glucose: null,
    glucoseMealContext: null,
    temperatureCelsius: null,
    sleepQuality: null,
    clientObservationId: null,
    createdAt: '2026-12-13T22:55:00.000Z',
    updatedAt: '2026-12-13T22:55:00.000Z',
    ...overrides,
  };
}

function renderPage() {
  return render(
    <MemoryRouter>
      <Dashboard />
    </MemoryRouter>
  );
}

beforeEach(() => {
  mocks.auth = {
    user: {
      id: ACCOUNT_ID,
      name: 'Amina Owner',
      email: 'owner@example.test',
    },
    profiles: [PROFILE],
    activeProfile: PROFILE,
    createProfile: vi.fn(),
  };
  mocks.navigate.mockReset();
  mocks.getObservations.mockReset();
  mocks.getPendingCount.mockReset();
  mocks.getFailedCount.mockReset();
  mocks.getStatus.mockReset();
  mocks.retryObservation.mockReset();
  mocks.discardObservation.mockReset();
  mocks.resolveObservationConflict.mockReset();
  mocks.getPendingCount.mockReturnValue(0);
  mocks.getFailedCount.mockReturnValue(0);
  mocks.getStatus.mockReturnValue({ state: 'saved', error: null });
  localStorage.clear();
});

describe('Today', () => {
  it('shows saved values, units, local time and author for today', async () => {
    mocks.getObservations.mockResolvedValue([observation()]);

    renderPage();

    await screen.findByText('118/76 mmHg');
    expect(screen.getByText(/23:55/)).toBeTruthy();
    expect(screen.getByText('Amina Owner')).toBeTruthy();
    expect(screen.getByText('Saved')).toBeTruthy();
    expect(screen.getByText(/Lagos time/)).toBeTruthy();
  });

  it('keeps a late-evening reading on today’s local date', async () => {
    const nearMidnight = observation({
      measuredAt: zonedDateTimeToIso(`${todayDateKey()}T23:55`),
    });
    const afterMidnight = observation({
      id: '88888888-8888-4888-8888-888888888888',
      kind: 'glucose',
      measuredAt: zonedDateTimeToIso(`${todayDateKey()}T00:15`),
      bpSystolic: null,
      bpDiastolic: null,
      pulse: null,
      glucose: 101,
    });

    mocks.getObservations.mockResolvedValue([nearMidnight, afterMidnight]);

    renderPage();

    await screen.findByText('118/76 mmHg');
    expect(screen.getByText('101 mg/dL')).toBeTruthy();
    expect(screen.getByText(/23:55/)).toBeTruthy();
    expect(screen.getByText(/00:15/)).toBeTruthy();
    expect(screen.queryByText('Yesterday')).toBeNull();
  });

  it('labels yesterday’s reading as Yesterday, not Today', async () => {
    const yesterday = addDaysToDateKey(todayDateKey(), -1);
    mocks.getObservations.mockResolvedValue([
      observation({
        id: '77777777-7777-4777-8777-777777777777',
        measuredAt: zonedDateTimeToIso(`${yesterday}T23:50`),
      }),
    ]);

    renderPage();

    await screen.findByText('118/76 mmHg');
    expect(screen.getByText('Yesterday')).toBeTruthy();
    expect(
      screen.getByText('No readings yet today for Margaret Example.')
    ).toBeTruthy();
  });

  it('distinguishes a waiting reading from a saved one', async () => {
    const pending = observation({
      id: 'local_c0000000-0000-4000-8000-000000000001',
      measuredAt: zonedDateTimeToIso(`${todayDateKey()}T08:30`),
      authorName: 'Waiting to sync',
      clientObservationId: 'c0000000-0000-4000-8000-000000000001',
    });
    mocks.getObservations.mockResolvedValue([pending]);
    mocks.getPendingCount.mockReturnValue(1);
    mocks.getStatus.mockReturnValue({ state: 'pending', error: null });

    renderPage();

    await screen.findByText('Waiting to sync');
    expect(
      screen.getByText(/reading saved on this device, waiting to sync/)
    ).toBeTruthy();
    expect(mocks.getPendingCount).toHaveBeenCalledWith(ACCOUNT_ID, PROFILE.id);
    expect(screen.getByText(/08:30/)).toBeTruthy();
    expect(screen.getByText('You')).toBeTruthy();
  });

  it('shows a failed reading with its reason and retries it in place', async () => {
    const failed = observation({
      id: 'local_c0000000-0000-4000-8000-000000000002',
      measuredAt: zonedDateTimeToIso(`${todayDateKey()}T09:10`),
      bpSystolic: 163,
      bpDiastolic: 101,
      authorName: 'Waiting to sync',
      clientObservationId: 'c0000000-0000-4000-8000-000000000002',
    });
    mocks.getObservations.mockResolvedValue([failed]);
    mocks.getFailedCount.mockReturnValue(1);
    mocks.getStatus.mockReturnValue({
      state: 'failed',
      error: 'You now have view-only access',
    });
    mocks.retryObservation.mockResolvedValue({ ...failed, authorName: 'Amina Owner' });

    renderPage();

    await screen.findByText('Not saved');
    expect(screen.getByText('You now have view-only access')).toBeTruthy();
    expect(
      screen.getByText('1 reading needs attention. Look for “Not saved” below.')
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() =>
      expect(mocks.retryObservation).toHaveBeenCalledWith(
        { accountId: ACCOUNT_ID, profileId: PROFILE.id },
        failed
      )
    );
    await waitFor(() => expect(mocks.getObservations).toHaveBeenCalledTimes(2));
  });

  it('offers explicit choices when a saved reading conflicts with a local correction', async () => {
    const conflicted = observation({
      id: 'local_c0000000-0000-4000-8000-000000000004',
      bpSystolic: 144,
      bpDiastolic: 88,
      authorName: 'Waiting to sync',
      clientObservationId: 'c0000000-0000-4000-8000-000000000004',
    });
    mocks.getObservations.mockResolvedValue([conflicted]);
    mocks.getFailedCount.mockReturnValue(1);
    mocks.getStatus.mockReturnValue({
      state: 'failed',
      error:
        'The saved copy (165/100 mmHg at 09:30) differs from your change. Your correction is kept on this device until you choose which version to keep.',
      conflict: true,
    });
    mocks.resolveObservationConflict.mockResolvedValue({
      ...conflicted,
      id: '99999999-9999-4999-8999-999999999999',
      authorName: 'Amina Owner',
    });

    renderPage();

    await screen.findByText('Not saved');
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.getByText(/165\/100 mmHg/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Keep my change' }));
    await waitFor(() =>
      expect(mocks.resolveObservationConflict).toHaveBeenCalledWith(
        { accountId: ACCOUNT_ID, profileId: PROFILE.id },
        conflicted,
        'keep_local'
      )
    );
    await waitFor(() => expect(mocks.getObservations).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(
        (screen.getByRole('button', {
          name: 'Use saved version',
        }) as HTMLButtonElement).disabled
      ).toBe(false)
    );

    fireEvent.click(screen.getByRole('button', { name: 'Use saved version' }));
    await waitFor(() =>
      expect(mocks.resolveObservationConflict).toHaveBeenCalledWith(
        { accountId: ACCOUNT_ID, profileId: PROFILE.id },
        conflicted,
        'keep_saved'
      )
    );
  });

  it('requires confirmation before discarding a failed reading', async () => {
    const failed = observation({
      id: 'local_c0000000-0000-4000-8000-000000000003',
      authorName: 'Waiting to sync',
      clientObservationId: 'c0000000-0000-4000-8000-000000000003',
    });
    mocks.getObservations.mockResolvedValue([failed]);
    mocks.getFailedCount.mockReturnValue(1);
    mocks.getStatus.mockReturnValue({ state: 'failed', error: 'Could not save' });

    renderPage();

    await screen.findByText('Not saved');
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(mocks.discardObservation).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Yes, discard' }));
    expect(mocks.discardObservation).toHaveBeenCalledWith(
      { accountId: ACCOUNT_ID, profileId: PROFILE.id },
      failed
    );
  });

  it('opens the correction screen for a reading the owner may change', async () => {
    const saved = observation();
    mocks.getObservations.mockResolvedValue([saved]);

    renderPage();

    await screen.findByText('118/76 mmHg');
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));

    expect(mocks.navigate).toHaveBeenCalledWith(`/readings/${saved.id}`);
  });

  it('hides correction controls from a viewer', async () => {
    mocks.auth = {
      ...mocks.auth,
      activeProfile: { ...PROFILE, role: 'viewer' },
    };
    mocks.getObservations.mockResolvedValue([observation()]);

    renderPage();

    await screen.findByText('118/76 mmHg');
    expect(screen.queryByRole('button', { name: 'Change' })).toBeNull();
  });

  it('lets a recorder change only their own entry', async () => {
    mocks.auth = {
      ...mocks.auth,
      activeProfile: { ...PROFILE, role: 'recorder' },
    };
    mocks.getObservations.mockResolvedValue([
      observation({
        id: '11111111-2222-4333-8444-555555555555',
        authorAccountId: '33333333-3333-4333-8333-333333333333',
        authorName: 'Chidi Recorder',
        bpSystolic: 130,
        bpDiastolic: 84,
      }),
      observation({ id: '22222222-3333-4444-8555-666666666666' }),
    ]);

    renderPage();

    await screen.findByText('118/76 mmHg');
    expect(screen.getAllByRole('button', { name: 'Change' })).toHaveLength(1);
  });

  it('offers one-tap entry links for each measurement type', async () => {
    mocks.getObservations.mockResolvedValue([]);

    renderPage();

    const links = [
      screen.getByRole('link', { name: /Blood pressure/ }),
      screen.getByRole('link', { name: /Blood sugar/ }),
      screen.getByRole('link', { name: /Temperature/ }),
      screen.getByRole('link', { name: /Sleep/ }),
    ];

    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/track-vitals?type=blood_pressure',
      '/track-vitals?type=glucose',
      '/track-vitals?type=temperature',
      '/track-vitals?type=sleep_quality',
    ]);
  });

  it('never shows one patient’s readings while another patient is active', async () => {
    const margaretReading = observation();
    const margaretLoad = deferred<Observation[]>();
    const otherLoad = deferred<Observation[]>();
    const margaretReload = deferred<Observation[]>();
    mocks.getObservations
      .mockReturnValueOnce(margaretLoad.promise)
      .mockReturnValueOnce(otherLoad.promise)
      .mockReturnValueOnce(margaretReload.promise);

    const { rerender } = renderPage();

    const otherProfile = {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      displayName: 'Test Patient B',
      role: 'owner' as const,
    };
    mocks.auth = { ...mocks.auth, activeProfile: otherProfile };
    rerender(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>
    );

    // The first patient's slower response must not appear under the second.
    margaretLoad.resolve([margaretReading]);
    await waitFor(() => expect(mocks.getObservations).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('118/76 mmHg')).toBeNull();

    otherLoad.resolve([]);
    await screen.findByText('No readings yet today for Test Patient B.');
    expect(screen.queryByText('118/76 mmHg')).toBeNull();

    mocks.auth = { ...mocks.auth, activeProfile: PROFILE };
    rerender(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>
    );
    margaretReload.resolve([margaretReading]);

    await screen.findByText('118/76 mmHg');
    expect(
      screen.queryByText('No readings yet today for Test Patient B.')
    ).toBeNull();
  });
});
