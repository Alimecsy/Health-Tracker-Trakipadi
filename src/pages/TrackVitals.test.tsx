import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TrackVitals from './TrackVitals';
import { Observation } from '../types';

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
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => mocks.auth,
}));

vi.mock('../services/healthData', () => ({
  healthDataService: {
    addObservation: mocks.addObservation,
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
  profileId: PROFILE_B.id,
  authorAccountId: mocks.auth.user.id,
  authorName: 'Amina Owner',
  kind: 'blood_pressure',
  measuredAt: '2026-12-10T08:30:00.000Z',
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

function renderPage() {
  return render(
    <MemoryRouter>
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
  fireEvent.click(screen.getByRole('button', { name: 'Save Reading' }));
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
  mocks.success.mockReset();
  mocks.error.mockReset();
  localStorage.clear();
});

describe('profile-bound drafts', () => {
  it('clears one patient\'s draft when switching to another and saves to the new profile', async () => {
    mocks.addObservation.mockResolvedValue(SAVED_OBSERVATION);

    const { rerender } = renderPage();

    enterBloodPressure('150', '95');
    expect((screen.getByPlaceholderText('120') as HTMLInputElement).value).toBe('150');

    setProfile(PROFILE_B);
    rerender(
      <MemoryRouter>
        <TrackVitals />
      </MemoryRouter>
    );

    expect((screen.getByPlaceholderText('120') as HTMLInputElement).value).toBe('');
    expect((screen.getByPlaceholderText('80') as HTMLInputElement).value).toBe('');

    enterBloodPressure('118', '76');
    save();

    await waitFor(() => expect(mocks.addObservation).toHaveBeenCalledTimes(1));

    const [context, role, payload] = mocks.addObservation.mock.calls[0];
    expect(context).toEqual({
      accountId: mocks.auth.user.id,
      profileId: PROFILE_B.id,
    });
    expect(role).toBe('owner');
    expect(payload).toMatchObject({
      kind: 'blood_pressure',
      bpSystolic: 118,
      bpDiastolic: 76,
    });
    expect(payload.bpSystolic).not.toBe(150);
    expect(payload.bpDiastolic).not.toBe(95);
  });

  it('keeps the draft when storage fails and lets the carer retry', async () => {
    mocks.addObservation.mockRejectedValue(
      new Error('Could not save on this device. Free up storage space and try again.')
    );

    renderPage();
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
});
