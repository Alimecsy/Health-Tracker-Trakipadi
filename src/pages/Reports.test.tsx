import React from 'react';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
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

let nextId = 1;

function observation(
  profileId: string,
  measuredAt: string,
  systolic: number,
  diastolic: number,
  overrides: Partial<Observation> = {}
): Observation {
  return {
    id: `obs-${nextId++}`,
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
    ...overrides,
  };
}

function glucose(
  measuredAt: string,
  value: number,
  context: string | null
): Observation {
  return observation(DAD_PROFILE.id, measuredAt, 0, 0, {
    kind: 'glucose',
    bpSystolic: null,
    bpDiastolic: null,
    pulse: null,
    glucose: value,
    glucoseMealContext: context,
  });
}

function sleep(
  wakingDate: string,
  measuredAt: string,
  quality: number
): Observation {
  return observation(DAD_PROFILE.id, measuredAt, 0, 0, {
    kind: 'sleep_quality',
    wakingDate,
    bpSystolic: null,
    bpDiastolic: null,
    pulse: null,
    sleepQuality: quality,
  });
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

function setProfile(
  profile: typeof DAD_PROFILE | typeof OWN_PROFILE | null,
  role?: 'owner' | 'recorder' | 'viewer'
) {
  mocks.auth = {
    ...mocks.auth,
    activeProfile: profile ? { ...profile, role: role ?? profile.role } : null,
  };
}

function chooseRange(startDate: string, endDate: string) {
  fireEvent.click(screen.getByRole('button', { name: 'Custom Range' }));
  fireEvent.change(screen.getByLabelText('Start Date'), {
    target: { value: startDate },
  });
  fireEvent.change(screen.getByLabelText('End Date'), {
    target: { value: endDate },
  });
}

function renderPage() {
  return render(<Reports />);
}

function cardFor(headingText: string): HTMLElement {
  const heading = screen.getByRole('heading', { name: headingText });
  const card = heading.closest('li');
  if (!card) throw new Error(`No day card for ${headingText}`);
  return card;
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
  it("never shows one profile's readings under another profile after an unfinished range", async () => {
    mocks.getObservations.mockResolvedValue([DAD_READING]);

    const { rerender } = renderPage();
    chooseRange('2026-12-02', '2026-12-09');

    await waitFor(() =>
      expect(screen.getByTestId('chart-data').textContent).toContain('150')
    );
    expect(screen.getByText('Dad Example')).toBeTruthy();

    // Clear one end of the range so the report has no complete range to show.
    fireEvent.change(screen.getByLabelText('Start Date'), {
      target: { value: '' },
    });

    await waitFor(() => expect(screen.queryByTestId('chart-data')).toBeNull());
    expect(
      screen.getByText('Choose both a start and end date to view this report.')
    ).toBeTruthy();

    // Switch to the second profile while the custom range is still unfinished.
    mocks.getObservations.mockResolvedValue([OWN_READING]);
    setProfile(OWN_PROFILE);
    rerender(<Reports />);

    expect(screen.getByText('My Example')).toBeTruthy();
    expect(screen.queryByTestId('chart-data')).toBeNull();
    expect(screen.queryByText('Blood pressure and pulse')).toBeNull();

    // Completing the range must load only the active profile's distinct reading.
    fireEvent.change(screen.getByLabelText('Start Date'), {
      target: { value: '2026-12-09' },
    });

    await waitFor(() => {
      const chart = screen.getByTestId('chart-data');
      expect(chart.textContent).toContain('120');
      expect(chart.textContent).toContain('80');
      expect(chart.textContent).not.toContain('150');
      expect(chart.textContent).not.toContain('95');
    });
  });

  it('ignores a slower response from the previously active patient', async () => {
    let resolveOld: (value: Observation[]) => void = () => undefined;
    const oldRequest = new Promise<Observation[]>((resolve) => {
      resolveOld = resolve;
    });
    mocks.getObservations.mockReturnValueOnce(oldRequest);

    const { rerender } = renderPage();

    mocks.getObservations.mockResolvedValue([OWN_READING]);
    setProfile(OWN_PROFILE);
    rerender(<Reports />);
    chooseRange('2026-12-09', '2026-12-09');

    await waitFor(() =>
      expect(screen.getByTestId('chart-data').textContent).toContain('120')
    );

    resolveOld([DAD_READING]);
    await Promise.resolve();
    await Promise.resolve();

    expect(screen.getByText('My Example')).toBeTruthy();
    expect(screen.queryByText('150/95')).toBeNull();
    expect(screen.getByTestId('chart-data').textContent).toContain('120');
  });

  it('lets an invited viewer read the selected patient report', async () => {
    setProfile(DAD_PROFILE, 'viewer');
    mocks.getObservations.mockResolvedValue([DAD_READING]);

    renderPage();
    chooseRange('2026-12-09', '2026-12-09');

    await waitFor(() =>
      expect(screen.getAllByText('150/95').length).toBeGreaterThan(0)
    );
    expect(screen.getByText('Dad Example')).toBeTruthy();
    expect(cardFor('Wed 9 Dec 2026')).toBeTruthy();
  });
});

describe('acceptance fixture A: blood pressure rises from 120–130 to 150', () => {
  const fixtureA = [
    observation(DAD_PROFILE.id, '2026-12-01T07:00:00.000Z', 120, 78),
    observation(DAD_PROFILE.id, '2026-12-02T07:00:00.000Z', 122, 78),
    observation(DAD_PROFILE.id, '2026-12-03T07:00:00.000Z', 124, 80),
    observation(DAD_PROFILE.id, '2026-12-04T07:00:00.000Z', 126, 80),
    observation(DAD_PROFILE.id, '2026-12-05T07:00:00.000Z', 128, 82),
    observation(DAD_PROFILE.id, '2026-12-06T07:00:00.000Z', 130, 82),
    observation(DAD_PROFILE.id, '2026-12-07T07:00:00.000Z', 128, 80),
    observation(DAD_PROFILE.id, '2026-12-08T07:10:00.000Z', 150, 95, {
      pulse: 76,
    }),
    observation(DAD_PROFILE.id, '2026-12-09T07:20:00.000Z', 150, 95, {
      pulse: 78,
    }),
    observation(DAD_PROFILE.id, '2026-12-09T18:40:00.000Z', 150, 95, {
      pulse: 80,
    }),
  ];

  it('shows when the change began and both 150 readings with timestamps', async () => {
    mocks.getObservations.mockResolvedValue(fixtureA);

    renderPage();
    chooseRange('2026-12-01', '2026-12-09');

    await waitFor(() =>
      expect(screen.getAllByText('150/95').length).toBeGreaterThanOrEqual(2)
    );

    expect(screen.getByText('Dad Example')).toBeTruthy();
    expect(screen.getByText('Tue 1 Dec – Wed 9 Dec 2026')).toBeTruthy();

    // The high readings keep both times on the same day.
    const ninth = cardFor('Wed 9 Dec 2026');
    expect(within(ninth).getAllByText('150/95')).toHaveLength(2);
    expect(within(ninth).getByText(/08:20/)).toBeTruthy();
    expect(within(ninth).getByText(/19:40/)).toBeTruthy();
    expect(within(ninth).getByText(/Pulse 78 bpm/)).toBeTruthy();
    expect(within(ninth).getByText(/Pulse 80 bpm/)).toBeTruthy();

    // The day before is the first 150, following a 128.
    const eighth = cardFor('Tue 8 Dec 2026');
    expect(within(eighth).getByText('150/95')).toBeTruthy();
    expect(within(eighth).getByText(/08:10/)).toBeTruthy();

    const seventh = cardFor('Mon 7 Dec 2026');
    expect(within(seventh).getByText('128/80')).toBeTruthy();
    expect(within(seventh).getByText(/08:00/)).toBeTruthy();

    expect(screen.getByText('Blood pressure and pulse')).toBeTruthy();
  });
});

describe('acceptance fixture B: low sleep, rising blood pressure and a missing day', () => {
  const fixtureB = [
    observation(DAD_PROFILE.id, '2026-12-10T07:00:00.000Z', 130, 84),
    observation(DAD_PROFILE.id, '2026-12-11T07:00:00.000Z', 140, 90),
    observation(DAD_PROFILE.id, '2026-12-12T07:00:00.000Z', 148, 94),
    observation(DAD_PROFILE.id, '2026-12-14T07:00:00.000Z', 152, 96),
    sleep('2026-12-10', '2026-12-10T05:30:00.000Z', 2),
    sleep('2026-12-11', '2026-12-11T05:40:00.000Z', 1),
    sleep('2026-12-12', '2026-12-12T05:50:00.000Z', 2),
    glucose('2026-12-11T07:30:00.000Z', 96, 'fasting'),
    glucose('2026-12-12T16:00:00.000Z', 138, null),
  ];

  it('aligns sleep and blood pressure by local date and shows the gap', async () => {
    mocks.getObservations.mockResolvedValue(fixtureB);

    renderPage();
    chooseRange('2026-12-08', '2026-12-14');

    await waitFor(() =>
      expect(screen.getByText('Sun 13 Dec 2026')).toBeTruthy()
    );

    // Dec 13 has no readings; Dec 8–9 form a two-day gap.
    const gaps = screen.getAllByText('No readings recorded');
    expect(gaps).toHaveLength(2);
    expect(screen.getByText('Sun 13 Dec 2026')).toBeTruthy();
    expect(screen.getByText('Tue 8 Dec – Wed 9 Dec 2026')).toBeTruthy();

    // Three consecutive low sleep scores, filed under their waking dates.
    const tenth = cardFor('Thu 10 Dec 2026');
    expect(within(tenth).getByText('Bad')).toBeTruthy();
    expect(within(tenth).getByText('2/5')).toBeTruthy();
    expect(within(tenth).getByText(/Woke 10 Dec · entered 06:30/)).toBeTruthy();
    expect(within(tenth).getByText('130/84')).toBeTruthy();

    const eleventh = cardFor('Fri 11 Dec 2026');
    expect(within(eleventh).getAllByText('Very bad').length).toBeGreaterThan(0);
    expect(within(eleventh).getByText('1/5')).toBeTruthy();
    expect(within(eleventh).getByText('140/90')).toBeTruthy();

    const twelfth = cardFor('Sat 12 Dec 2026');
    expect(within(twelfth).getByText('Bad')).toBeTruthy();
    expect(within(twelfth).getByText('148/94')).toBeTruthy();

    // Glucose context stays explicit: reported fasting is not inferred.
    expect(within(eleventh).getByText('96')).toBeTruthy();
    expect(within(eleventh).getByText('Fasting (reported)')).toBeTruthy();
    expect(within(twelfth).getByText('138')).toBeTruthy();
    expect(within(twelfth).getByText('Context unknown')).toBeTruthy();

    // Chart data breaks on the missing day instead of plotting a zero.
    const bpChart = within(
      screen.getByTestId('chart-blood-pressure')
    ).getByTestId('chart-data').textContent;
    expect(bpChart).toContain('"dateKey":"2026-12-13"');
    expect(bpChart).toContain('"systolic":null');
    expect(bpChart).not.toContain('"systolic":0');

    const sleepChart = within(
      screen.getByTestId('chart-sleep')
    ).getByTestId('chart-data').textContent;
    expect(sleepChart).toContain('"sleepQuality":null');
    expect(sleepChart).not.toContain('"sleepQuality":0');
  });
});

describe('report trust and correction', () => {
  it('refreshes the report with corrected values', async () => {
    mocks.getObservations.mockResolvedValue([
      observation(DAD_PROFILE.id, '2026-12-09T08:00:00.000Z', 150, 95),
    ]);

    const { unmount } = renderPage();
    chooseRange('2026-12-09', '2026-12-09');
    await waitFor(() => expect(screen.getByText('150/95')).toBeTruthy());

    // Returning to the report after a correction shows the new saved values only.
    unmount();
    mocks.getObservations.mockResolvedValue([
      observation(DAD_PROFILE.id, '2026-12-09T08:00:00.000Z', 138, 88),
    ]);

    renderPage();
    chooseRange('2026-12-09', '2026-12-09');

    await waitFor(() => expect(screen.getByText('138/88')).toBeTruthy());
    expect(screen.queryByText('150/95')).toBeNull();
  });

  it('flags unsynced local readings instead of printing them as saved history', async () => {
    const pending = observation(
      DAD_PROFILE.id,
      '2026-12-09T10:00:00.000Z',
      199,
      110,
      { id: 'local_client-1', clientObservationId: 'client-1' }
    );
    mocks.getObservations.mockResolvedValue([DAD_READING, pending]);

    renderPage();
    chooseRange('2026-12-09', '2026-12-09');

    await waitFor(() =>
      expect(screen.getByText('150/95')).toBeTruthy()
    );
    expect(
      screen.getByText(
        '1 reading on this device is not yet saved to the server and are not included in this report.'
      )
    ).toBeTruthy();
    expect(screen.queryByText('199/110')).toBeNull();
  });

  it('rejects an inverted custom range without fetching', async () => {
    mocks.getObservations.mockResolvedValue([DAD_READING]);

    renderPage();
    await waitFor(() => expect(mocks.getObservations).toHaveBeenCalledTimes(1));
    mocks.getObservations.mockClear();

    chooseRange('2026-12-10', '2026-12-09');

    expect(
      screen.getByText('The start date must be on or before the end date.')
    ).toBeTruthy();
    expect(mocks.getObservations).not.toHaveBeenCalled();
  });
});
