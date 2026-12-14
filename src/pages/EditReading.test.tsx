import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import EditReading from './EditReading';
import { api } from '../services/api';
import { OfflineManager } from '../services/offlineManager';
import { Observation, ObservationInput } from '../types';
import { todayDateKey } from '../utils/time';

const mocks = vi.hoisted(() => ({
  auth: {
    user: {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Amina Owner',
      email: 'owner@example.test',
    },
    activeProfile: {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      displayName: 'Margaret Example',
      role: 'owner',
    } as { id: string; displayName: string; role: 'owner' | 'recorder' | 'viewer' } | null,
  },
  navigate: vi.fn(),
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => mocks.auth,
}));

vi.mock('../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      getObservation: vi.fn(),
      updateObservation: vi.fn(),
    },
  };
});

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

const PROFILE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';

function observation(overrides: Partial<Observation> = {}): Observation {
  return {
    id: '99999999-9999-4999-8999-999999999999',
    profileId: PROFILE_ID,
    authorAccountId: ACCOUNT_ID,
    authorName: 'Amina Owner',
    kind: 'blood_pressure',
    measuredAt: '2026-12-13T07:30:00.000Z',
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
    createdAt: '2026-12-13T07:30:00.000Z',
    updatedAt: '2026-12-13T07:30:00.000Z',
    ...overrides,
  };
}

function pendingInput(overrides: Partial<ObservationInput> = {}): ObservationInput {
  return {
    kind: 'blood_pressure',
    measuredAt: '2026-12-13T07:30:00.000Z',
    bpSystolic: 150,
    bpDiastolic: 95,
    pulse: 72,
    clientObservationId: 'c0000000-0000-4000-8000-000000000001',
    ...overrides,
  };
}

function renderPage(observationId: string) {
  return render(
    <MemoryRouter initialEntries={[`/readings/${observationId}`]}>
      <Routes>
        <Route path="/readings/:observationId" element={<EditReading />} />
      </Routes>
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
    activeProfile: {
      id: PROFILE_ID,
      displayName: 'Margaret Example',
      role: 'owner',
    },
  };
  mocks.navigate.mockReset();
  vi.mocked(api.getObservation).mockReset();
  vi.mocked(api.updateObservation).mockReset();
  localStorage.clear();
});

describe('correcting a reading', () => {
  it('loads the saved values, shows the active patient and saves a correction', async () => {
    const saved = observation();
    vi.mocked(api.getObservation).mockResolvedValue({ observation: saved });
    vi.mocked(api.updateObservation).mockResolvedValue({
      observation: { ...saved, bpSystolic: 120 },
    });

    renderPage(saved.id);

    expect(await screen.findByDisplayValue('118')).toBeTruthy();
    expect(screen.getByText('Margaret Example')).toBeTruthy();
    expect(screen.getByText('Correcting a reading for')).toBeTruthy();

    fireEvent.change(screen.getByDisplayValue('118'), {
      target: { value: '120' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save change' }));

    await waitFor(() => expect(api.updateObservation).toHaveBeenCalledTimes(1));

    const [profileId, observationId, payload] = vi.mocked(api.updateObservation).mock
      .calls[0];
    expect(profileId).toBe(PROFILE_ID);
    expect(observationId).toBe(saved.id);
    expect(payload).toMatchObject({
      kind: 'blood_pressure',
      bpSystolic: 120,
      bpDiastolic: 76,
      pulse: 68,
    });
    expect(payload.measuredAt).toBe('2026-12-13T07:30:00.000Z');
    expect(mocks.navigate).toHaveBeenCalledWith('/');
  });

  it('corrects a timestamp before saving', async () => {
    const saved = observation();
    vi.mocked(api.getObservation).mockResolvedValue({ observation: saved });
    vi.mocked(api.updateObservation).mockResolvedValue({
      observation: { ...saved, measuredAt: '2026-12-13T06:15:00.000Z' },
    });

    renderPage(saved.id);

    const timeInput = (await screen.findByLabelText(
      'When was it measured?'
    )) as HTMLInputElement;
    expect(timeInput.value).toBe('2026-12-13T08:30');

    fireEvent.change(timeInput, { target: { value: '2026-12-13T07:15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save change' }));

    await waitFor(() => expect(api.updateObservation).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.updateObservation).mock.calls[0][2].measuredAt).toBe(
      '2026-12-13T06:15:00.000Z'
    );
  });

  it('keeps the waking date when correcting sleep', async () => {
    const saved = observation({
      kind: 'sleep_quality',
      bpSystolic: null,
      bpDiastolic: null,
      pulse: null,
      sleepQuality: 3,
      wakingDate: todayDateKey(),
      measuredAt: '2026-12-12T20:30:00.000Z',
    });
    vi.mocked(api.getObservation).mockResolvedValue({ observation: saved });
    vi.mocked(api.updateObservation).mockResolvedValue({
      observation: { ...saved, sleepQuality: 5 },
    });

    renderPage(saved.id);

    await screen.findByText('How was last night’s sleep?');
    fireEvent.click(screen.getByRole('radio', { name: /5\s*Very good/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save change' }));

    await waitFor(() => expect(api.updateObservation).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.updateObservation).mock.calls[0][2]).toMatchObject({
      kind: 'sleep_quality',
      sleepQuality: 5,
      wakingDate: todayDateKey(),
      measuredAt: '2026-12-12T20:30:00.000Z',
    });
  });

  it('corrects a reading still waiting to sync and keeps its client id', async () => {
    const input = pendingInput();
    OfflineManager.queueWrite(ACCOUNT_ID, PROFILE_ID, input);
    const pending = OfflineManager.asPendingObservation(
      ACCOUNT_ID,
      PROFILE_ID,
      input
    );
    OfflineManager.appendCachedObservation(ACCOUNT_ID, PROFILE_ID, pending);

    renderPage(pending.id);

    expect(await screen.findByDisplayValue('150')).toBeTruthy();
    fireEvent.change(screen.getByDisplayValue('150'), {
      target: { value: 144 },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save change' }));

    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith('/'));

    const cached = OfflineManager.getCachedObservations(ACCOUNT_ID, PROFILE_ID);
    expect(cached).toHaveLength(1);
    expect(cached[0].bpSystolic).toBe(144);
    expect(cached[0].clientObservationId).toBe(input.clientObservationId);

    const queued = OfflineManager.getPendingWrites(ACCOUNT_ID);
    expect(queued).toHaveLength(1);
    expect(queued[0].input.bpSystolic).toBe(144);
    expect(queued[0].input.clientObservationId).toBe(input.clientObservationId);
    expect(api.updateObservation).not.toHaveBeenCalled();
  });

  it('refuses a recorder correcting another person’s entry', async () => {
    mocks.auth = {
      ...mocks.auth,
      activeProfile: { ...mocks.auth.activeProfile!, role: 'recorder' },
    };
    const saved = observation({
      authorAccountId: '33333333-3333-4333-8333-333333333333',
      authorName: 'Chidi Recorder',
    });
    vi.mocked(api.getObservation).mockResolvedValue({ observation: saved });

    renderPage(saved.id);

    expect(await screen.findByText('Cannot change this reading')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save change' })).toBeNull();
  });

  it('does not show a reading that belongs to another patient', async () => {
    const saved = observation({
      profileId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    });
    vi.mocked(api.getObservation).mockResolvedValue({ observation: saved });

    renderPage(saved.id);

    expect(
      await screen.findByText('This reading belongs to a different patient.')
    ).toBeTruthy();
  });
});
