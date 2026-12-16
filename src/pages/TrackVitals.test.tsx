import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TrackVitals from './TrackVitals';
import { Observation } from '../types';
import { todayDateKey } from '../utils/time';

const mocks = vi.hoisted(() => ({
  auth: {
    user: {
      id: '22222222-2222-4222-8222-222222222222',
      name: 'Ben Viewer',
      email: 'viewer@example.test',
    },
    activeProfile: {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      displayName: 'Margaret Example',
      role: 'owner',
    } as { id: string; displayName: string; role: 'owner' | 'recorder' | 'viewer' } | null,
  },
  navigate: vi.fn(),
  addObservation: vi.fn(),
  updateObservation: vi.fn(),
  getStatus: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => mocks.auth,
}));

vi.mock('../services/healthData', () => ({
  healthDataService: {
    addObservation: mocks.addObservation,
    updateObservation: mocks.updateObservation,
    getStatus: mocks.getStatus,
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
  toast: {
    success: mocks.success,
    error: mocks.error,
  },
}));

const PROFILE_A = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  displayName: 'Margaret Example',
  role: 'owner' as const,
};

const PROFILE_B = {
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  displayName: 'Tom Example',
  role: 'owner' as const,
};

const SAVED_OBSERVATION: Observation = {
  id: '99999999-9999-4999-8999-999999999999',
  profileId: PROFILE_A.id,
  authorAccountId: mocks.auth.user.id,
  authorName: 'Amina Owner',
  kind: 'blood_pressure',
  measuredAt: '2026-12-10T08:30:00.000Z',
  wakingDate: null,
  notes: null,
  bpSystolic: 118,
  bpDiastolic: 76,
  pulse: null,
  glucose: null,
  glucoseMealContext: null,
  temperatureCelsius: null,
  sleepQuality: null,
  clientObservationId: null,
  createdAt: '2026-12-10T08:30:00.000Z',
  updatedAt: '2026-12-10T08:30:00.000Z',
};

function renderPage(type?: string) {
  const entry = type ? `/track-vitals?type=${type}` : '/track-vitals';
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <TrackVitals />
    </MemoryRouter>
  );
}

function setProfile(profile: typeof PROFILE_A | typeof PROFILE_B | null) {
  mocks.auth = { ...mocks.auth, activeProfile: profile };
}

function enterBloodPressure(systolic: string, diastolic: string) {
  fireEvent.change(screen.getByPlaceholderText('120'), {
    target: { value: systolic },
  });
  fireEvent.change(screen.getByPlaceholderText('80'), {
    target: { value: diastolic },
  });
}

function save() {
  fireEvent.click(screen.getByRole('button', { name: 'Save reading' }));
}

beforeEach(() => {
  mocks.auth = {
    user: {
      id: '22222222-2222-4222-8222-222222222222',
      name: 'Ben Viewer',
      email: 'viewer@example.test',
    },
    activeProfile: PROFILE_A,
  };
  mocks.navigate.mockReset();
  mocks.addObservation.mockReset();
  mocks.updateObservation.mockReset();
  mocks.getStatus.mockReset();
  mocks.getStatus.mockReturnValue({ state: 'saved', error: null });
  mocks.success.mockReset();
  mocks.error.mockReset();
  localStorage.clear();
});

describe('daily entry', () => {
  it('offers one large, independent choice for each measurement', () => {
    renderPage();

    expect(screen.getByRole('button', { name: /Blood pressure/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Blood sugar/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Temperature/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Sleep/ })).toBeTruthy();
  });

  it('records blood pressure for the active patient and returns to Today', async () => {
    mocks.addObservation.mockResolvedValue(SAVED_OBSERVATION);

    renderPage('blood_pressure');
    enterBloodPressure('118', '76');
    fireEvent.change(screen.getByPlaceholderText('70'), {
      target: { value: '68' },
    });
    save();

    await waitFor(() => expect(mocks.addObservation).toHaveBeenCalledTimes(1));

    const [context, role, payload] = mocks.addObservation.mock.calls[0];
    expect(context).toEqual({
      accountId: mocks.auth.user.id,
      profileId: PROFILE_A.id,
    });
    expect(role).toBe('owner');
    expect(payload).toMatchObject({
      kind: 'blood_pressure',
      bpSystolic: 118,
      bpDiastolic: 76,
      pulse: 68,
    });
    expect(typeof payload.measuredAt).toBe('string');
    expect(Number.isNaN(new Date(payload.measuredAt).getTime())).toBe(false);
    expect(mocks.navigate).toHaveBeenCalledWith('/');
  });

  it('clears one patient’s draft when switching to another', () => {
    const { rerender } = renderPage('blood_pressure');

    enterBloodPressure('150', '95');
    expect((screen.getByPlaceholderText('120') as HTMLInputElement).value).toBe('150');

    setProfile(PROFILE_B);
    rerender(
      <MemoryRouter initialEntries={['/track-vitals?type=blood_pressure']}>
        <TrackVitals />
      </MemoryRouter>
    );

    expect((screen.getByPlaceholderText('120') as HTMLInputElement).value).toBe('');
    expect((screen.getByPlaceholderText('80') as HTMLInputElement).value).toBe('');
    expect(screen.getByText('Tom Example')).toBeTruthy();
  });

  it('keeps every entered value when storage fails so it can be retried', async () => {
    mocks.addObservation.mockRejectedValueOnce(
      new Error('Could not save on this device. Free up storage space and try again.')
    );

    renderPage('blood_pressure');
    enterBloodPressure('150', '95');
    save();

    await waitFor(() =>
      expect(mocks.error).toHaveBeenCalledWith(
        expect.stringMatching(/Could not save on this device/)
      )
    );

    expect((screen.getByPlaceholderText('120') as HTMLInputElement).value).toBe('150');
    expect((screen.getByPlaceholderText('80') as HTMLInputElement).value).toBe('95');
    expect(mocks.navigate).not.toHaveBeenCalled();

    mocks.addObservation.mockResolvedValue(SAVED_OBSERVATION);
    save();

    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith('/'));
  });

  it('leaves glucose context unknown unless the user taps a choice', async () => {
    mocks.addObservation.mockResolvedValue({
      ...SAVED_OBSERVATION,
      kind: 'glucose',
      bpSystolic: null,
      bpDiastolic: null,
      pulse: null,
      glucose: 104,
    });

    renderPage('glucose');
    fireEvent.change(screen.getByPlaceholderText('95'), {
      target: { value: '104' },
    });

    expect(
      (screen.getByRole('radio', { name: /Unknown/ }) as HTMLInputElement).checked
    ).toBe(true);

    save();

    await waitFor(() => expect(mocks.addObservation).toHaveBeenCalledTimes(1));
    expect(mocks.addObservation.mock.calls[0][2]).toMatchObject({
      kind: 'glucose',
      glucose: 104,
      glucoseMealContext: null,
    });
  });

  it('saves fasting only after the user taps Fasting', async () => {
    mocks.addObservation.mockResolvedValue({
      ...SAVED_OBSERVATION,
      kind: 'glucose',
      bpSystolic: null,
      bpDiastolic: null,
      pulse: null,
      glucose: 96,
      glucoseMealContext: 'fasting',
    });

    renderPage('glucose');
    fireEvent.change(screen.getByPlaceholderText('95'), {
      target: { value: '96' },
    });
    fireEvent.click(screen.getByRole('radio', { name: /Fasting/ }));
    save();

    await waitFor(() => expect(mocks.addObservation).toHaveBeenCalledTimes(1));
    expect(mocks.addObservation.mock.calls[0][2].glucoseMealContext).toBe('fasting');
  });

  it('asks how last night’s sleep was and attaches it to the waking date', async () => {
    mocks.addObservation.mockResolvedValue({
      ...SAVED_OBSERVATION,
      kind: 'sleep_quality',
      bpSystolic: null,
      bpDiastolic: null,
      pulse: null,
      sleepQuality: 4,
      wakingDate: todayDateKey(),
    });

    renderPage('sleep_quality');

    expect(screen.getByText('How was last night’s sleep?')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /4\s*Good/ }));
    save();

    await waitFor(() => expect(mocks.addObservation).toHaveBeenCalledTimes(1));

    const payload = mocks.addObservation.mock.calls[0][2];
    expect(payload).toMatchObject({
      kind: 'sleep_quality',
      sleepQuality: 4,
      wakingDate: todayDateKey(),
    });
  });

  it('shows a large readable error instead of saving an impossible value', async () => {
    renderPage('blood_pressure');
    enterBloodPressure('70', '90');
    save();

    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toMatch(
        /top number must be higher/i
      )
    );
    expect(mocks.addObservation).not.toHaveBeenCalled();
  });
});
