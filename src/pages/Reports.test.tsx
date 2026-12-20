import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Reports from './Reports';
import { Observation } from '../types';

const mocks = vi.hoisted(() => ({
  auth: {
    user: {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Amina Owner',
      email: 'owner@example.test',
    },
    activeProfile: {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      displayName: 'Dad Example',
      role: 'owner',
    } as { id: string; displayName: string; role: 'owner' | 'recorder' | 'viewer' } | null,
  },
  getObservations: vi.fn(),
  error: vi.fn(),
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => mocks.auth,
}));

vi.mock('../services/healthData', () => ({
  healthDataService: {
    getObservations: mocks.getObservations,
  },
}));

vi.mock('react-hot-toast', () => ({
  toast: {
    error: mocks.error,
  },
}));

vi.mock('recharts', () => {
  const Container = ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  );

  return {
    ResponsiveContainer: Container,
    LineChart: ({ data }: { data?: unknown }) => (
      <div data-testid="chart-data">{JSON.stringify(data)}</div>
    ),
    Line: () => null,
    CartesianGrid: () => null,
    XAxis: () => null,
    YAxis: () => null,
    Tooltip: () => null,
    Brush: () => null,
  };
});

const DAD_PROFILE = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  displayName: 'Dad Example',
  role: 'owner' as const,
};

const OWN_PROFILE = {
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  displayName: 'My Example',
  role: 'owner' as const,
};

function observation(
  profileId: string,
  measuredAt: string,
  systolic: number,
  diastolic: number
): Observation {
  return {
    id: `obs-${profileId}`,
    profileId,
    authorAccountId: mocks.auth.user.id,
    authorName: 'Amina Owner',
    kind: 'blood_pressure',
    measuredAt,
    wakingDate: null,
    notes: null,
    bpSystolic: systolic,
    bpDiastolic: diastolic,
    pulse: 70,
    glucose: null,
    glucoseMealContext: null,
    temperatureCelsius: null,
    sleepQuality: null,
    clientObservationId: null,
    createdAt: measuredAt,
    updatedAt: measuredAt,
  };
}

const DAD_READING = observation(
  DAD_PROFILE.id,
  '2026-12-09T08:00:00.000Z',
  150,
  95
);
const OWN_READING = observation(
  OWN_PROFILE.id,
  '2026-12-09T09:00:00.000Z',
  120,
  80
);

function setProfile(profile: typeof DAD_PROFILE | typeof OWN_PROFILE | null) {
  mocks.auth = { ...mocks.auth, activeProfile: profile };
}

function renderPage() {
  return render(<Reports />);
}

beforeEach(() => {
  mocks.auth = {
    user: {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Amina Owner',
      email: 'owner@example.test',
    },
    activeProfile: DAD_PROFILE,
  };
  mocks.getObservations.mockReset();
  mocks.error.mockReset();
});

describe('report patient binding', () => {
  it('never shows one profile\'s readings under another profile after an unfinished range', async () => {
    mocks.getObservations.mockResolvedValue([DAD_READING]);

    const { rerender } = renderPage();

    await waitFor(() =>
      expect(screen.getByTestId('chart-data').textContent).toContain('150')
    );
    expect(screen.getByText('Dad Example')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Custom Range' }));

    await waitFor(() =>
      expect(screen.queryByTestId('chart-data')).toBeNull()
    );
    expect(
      screen.getByText('Choose both a start and end date to view this report.')
    ).toBeTruthy();

    // Switch to the second profile while the custom range is still unfinished.
    mocks.getObservations.mockResolvedValue([OWN_READING]);
    setProfile(OWN_PROFILE);
    rerender(<Reports />);

    expect(screen.getByText('My Example')).toBeTruthy();
    expect(screen.queryByTestId('chart-data')).toBeNull();
    expect(screen.queryByText('Blood Pressure')).toBeNull();

    // Completing the range must load only the active profile's distinct reading.
    fireEvent.click(screen.getByRole('button', { name: 'Last 7 Days' }));

    await waitFor(() => {
      const chart = screen.getByTestId('chart-data');
      expect(chart.textContent).toContain('120');
      expect(chart.textContent).toContain('80');
      expect(chart.textContent).not.toContain('150');
      expect(chart.textContent).not.toContain('95');
    });
  });
});
