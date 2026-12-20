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
  getReportObservations: vi.fn(),
  error: vi.fn(),
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => mocks.auth,
}));

vi.mock('../services/healthData', () => ({
  healthDataService: {
    getReportObservations: mocks.getReportObservations,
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
    LineChart: ({
      data,
      margin,
      children,
    }: {
      data?: unknown;
      margin?: unknown;
      children?: React.ReactNode;
    }) => (
      <div data-testid="chart-data" data-margin={JSON.stringify(margin)}>
        {JSON.stringify(data)}
        {children}
      </div>
    ),
    Line: () => null,
    CartesianGrid: () => null,
    XAxis: (props: Record<string, unknown>) => (
      <div
        data-testid="chart-x-axis"
        data-axis={JSON.stringify({
          dataKey: props.dataKey,
          type: props.type,
          domain: props.domain,
          ticks: props.ticks,
        })}
      />
    ),
    YAxis: (props: Record<string, unknown>) => (
      <div
        data-testid="chart-y-axis"
        data-orientation={(props.orientation as string) ?? 'left'}
        data-width={String(props.width)}
      />
    ),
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

function mockReport(
  options: { observations?: Observation[]; unconfirmedCount?: number } = {}
) {
  mocks.getReportObservations.mockResolvedValue({
    observations: options.observations ?? [],
    unconfirmedCount: options.unconfirmedCount ?? 0,
  });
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
  mocks.getReportObservations.mockReset();
  mocks.error.mockReset();
});

describe('report patient binding', () => {
  it("never shows one profile's readings under another profile after an unfinished range", async () => {
    mockReport({ observations: [DAD_READING] });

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
    mockReport({ observations: [OWN_READING] });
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
    let resolveOld: (value: {
      observations: Observation[];
      unconfirmedCount: number;
    }) => void = () => undefined;
    const oldRequest = new Promise<{
      observations: Observation[];
      unconfirmedCount: number;
    }>((resolve) => {
      resolveOld = resolve;
    });
    mocks.getReportObservations.mockReturnValueOnce(oldRequest);

    const { rerender } = renderPage();

    mockReport({ observations: [OWN_READING] });
    setProfile(OWN_PROFILE);
    rerender(<Reports />);
    chooseRange('2026-12-09', '2026-12-09');

    await waitFor(() =>
      expect(screen.getByTestId('chart-data').textContent).toContain('120')
    );

    resolveOld({ observations: [DAD_READING], unconfirmedCount: 0 });
    await Promise.resolve();
    await Promise.resolve();

    expect(screen.getByText('My Example')).toBeTruthy();
    expect(screen.queryByText('150/95')).toBeNull();
    expect(screen.getByTestId('chart-data').textContent).toContain('120');
  });

  it('lets an invited viewer read the selected patient report', async () => {
    setProfile(DAD_PROFILE, 'viewer');
    mockReport({ observations: [DAD_READING] });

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
    mockReport({ observations: fixtureA });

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
    mockReport({ observations: fixtureB });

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

    // A complete load enables printing; the report and print view share the
    // same dated record and charts.
    expect(
      (
        screen.getByRole('button', {
          name: 'Print report',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(false);
  });
});

describe('report chart alignment', () => {
  it('gives every chart the same Lagos day axis and plot bounds', async () => {
    const rows = [
      observation(DAD_PROFILE.id, '2026-12-10T07:00:00.000Z', 122, 78, {
        pulse: 68,
      }),
      observation(DAD_PROFILE.id, '2026-12-10T19:00:00.000Z', 128, 82, {
        pulse: 72,
      }),
      sleep('2026-12-10', '2026-12-10T05:30:00.000Z', 4),
      glucose('2026-12-10T06:00:00.000Z', 96, 'fasting'),
      observation(DAD_PROFILE.id, '2026-12-10T06:30:00.000Z', 0, 0, {
        kind: 'temperature',
        bpSystolic: null,
        bpDiastolic: null,
        pulse: null,
        temperatureCelsius: 36.8,
      }),
      observation(DAD_PROFILE.id, '2026-12-11T07:00:00.000Z', 124, 80),
      sleep('2026-12-11', '2026-12-11T05:30:00.000Z', 3),
      observation(DAD_PROFILE.id, '2026-12-13T07:00:00.000Z', 126, 80),
      sleep('2026-12-13', '2026-12-13T05:30:00.000Z', 2),
    ];
    mockReport({ observations: rows });

    renderPage();
    chooseRange('2026-12-10', '2026-12-13');

    await waitFor(() =>
      expect(screen.getAllByTestId('chart-x-axis')).toHaveLength(4)
    );

    const expectedAxis = JSON.stringify({
      dataKey: 'x',
      type: 'number',
      domain: [-0.5, 3.5],
      ticks: [0, 1, 2, 3],
    });
    for (const axis of screen.getAllByTestId('chart-x-axis')) {
      expect(axis.getAttribute('data-axis')).toBe(expectedAxis);
    }

    // Effective left/right plot bounds stay identical even though the blood
    // pressure chart has a pulse axis on the right and the others do not.
    for (const testId of [
      'chart-blood-pressure',
      'chart-glucose',
      'chart-temperature',
      'chart-sleep',
    ]) {
      const chart = screen.getByTestId(testId);
      const line = within(chart).getByTestId('chart-data');
      const margin = JSON.parse(line.getAttribute('data-margin') ?? '{}') as {
        left: number;
        right: number;
      };
      const yAxes = within(chart).getAllByTestId('chart-y-axis');
      const leftAxis = yAxes.find(
        (axis) => axis.getAttribute('data-orientation') === 'left'
      );
      const rightAxis = yAxes.find(
        (axis) => axis.getAttribute('data-orientation') === 'right'
      );
      expect(margin.left + Number(leftAxis?.getAttribute('data-width'))).toBe(44);
      expect(
        margin.right + Number(rightAxis?.getAttribute('data-width') ?? 0)
      ).toBe(44);
    }

    // Repeated BP readings keep distinct x positions in day one's slot, sleep
    // has one point on that day, and both charts put the gap at x=2.
    const bpSeries = JSON.parse(
      within(screen.getByTestId('chart-blood-pressure'))
        .getByTestId('chart-data')
        .textContent ?? '[]'
    ) as Array<{ dayIndex: number; x: number; systolic: number | null }>;
    const sleepSeries = JSON.parse(
      within(screen.getByTestId('chart-sleep'))
        .getByTestId('chart-data')
        .textContent ?? '[]'
    ) as Array<{ dayIndex: number; x: number; sleepQuality: number | null }>;
    const bpDayOne = bpSeries.filter((point) => point.dayIndex === 0);
    expect(bpDayOne).toHaveLength(2);
    expect(bpDayOne[0].x).not.toBe(bpDayOne[1].x);
    expect(
      sleepSeries.filter((point) => point.dayIndex === 0)
    ).toHaveLength(1);
    expect(sleepSeries.find((point) => point.dayIndex === 0)?.x).toBe(0);
    expect(bpSeries.find((point) => point.dayIndex === 2)).toMatchObject({
      x: 2,
      systolic: null,
    });
    expect(sleepSeries.find((point) => point.dayIndex === 2)).toMatchObject({
      x: 2,
      sleepQuality: null,
    });
  });
});

describe('blood pressure chart key', () => {
  it('names systolic, diastolic and pulse beside the chart', async () => {
    mockReport({
      observations: [
        observation(DAD_PROFILE.id, '2026-12-09T08:00:00.000Z', 150, 95, {
          pulse: 76,
        }),
      ],
    });

    renderPage();
    chooseRange('2026-12-09', '2026-12-09');

    await waitFor(() =>
      expect(screen.getByTestId('blood-pressure-key')).toBeTruthy()
    );
    const key = screen.getByTestId('blood-pressure-key');
    expect(within(key).getByText('Systolic (mmHg)')).toBeTruthy();
    expect(within(key).getByText('Diastolic (mmHg)')).toBeTruthy();
    expect(within(key).getByText('Pulse (bpm, right axis)')).toBeTruthy();
    // Each entry carries a coloured swatch matching its plotted line.
    expect(key.querySelectorAll('span[aria-hidden="true"]')).toHaveLength(3);
  });

  it('omits the pulse key entry when no pulse was recorded', async () => {
    mockReport({
      observations: [
        observation(DAD_PROFILE.id, '2026-12-09T08:00:00.000Z', 150, 95, {
          pulse: null,
        }),
      ],
    });

    renderPage();
    chooseRange('2026-12-09', '2026-12-09');

    await waitFor(() =>
      expect(screen.getByTestId('blood-pressure-key')).toBeTruthy()
    );
    const key = screen.getByTestId('blood-pressure-key');
    expect(within(key).getByText('Systolic (mmHg)')).toBeTruthy();
    expect(within(key).getByText('Diastolic (mmHg)')).toBeTruthy();
    expect(within(key).queryByText(/Pulse/)).toBeNull();
    expect(key.querySelectorAll('span[aria-hidden="true"]')).toHaveLength(2);
  });
});

describe('report availability', () => {
  it('keeps a 30-day report unavailable offline after only one week was cached', async () => {
    mocks.getReportObservations.mockRejectedValue(
      new Error(
        'Connect to the internet to load the full date range. Dates that were not loaded are not shown as days without readings.'
      )
    );

    renderPage();
    chooseRange('2026-12-01', '2026-12-30');

    await screen.findByRole('heading', { name: 'Report unavailable' });
    expect(
      screen.getByText(
        /Connect to the internet to load the full date range/
      )
    ).toBeTruthy();
    expect(
      screen.getByText(
        /Tue 1 Dec – Wed 30 Dec 2026: these dates are unavailable, not confirmed days without readings\./
      )
    ).toBeTruthy();
    expect(screen.queryByText('No saved readings in this range.')).toBeNull();
    expect(screen.queryByText('No readings recorded')).toBeNull();
    expect(screen.queryByTestId('chart-data')).toBeNull();
    expect(
      (
        screen.getByRole('button', {
          name: 'Print report',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    expect(mocks.error).toHaveBeenCalledWith('Could not load the health report');
  });

  it('keeps the report unavailable when the network fails instead of using partial cache', async () => {
    mocks.getReportObservations.mockRejectedValue(
      new Error(
        'The server could not be reached to load the full date range. Dates that were not loaded are not shown as days without readings.'
      )
    );

    renderPage();
    chooseRange('2026-12-01', '2026-12-30');

    await screen.findByRole('heading', { name: 'Report unavailable' });
    expect(
      screen.getByText(/The server could not be reached to load the full date range/)
    ).toBeTruthy();
    expect(screen.queryByText('No readings recorded')).toBeNull();
    expect(screen.queryByTestId('chart-data')).toBeNull();
    expect(
      (
        screen.getByRole('button', {
          name: 'Print report',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
  });

  it('refuses to print an incomplete paginated load', async () => {
    mocks.getReportObservations.mockRejectedValue(
      new Error(
        'The full date range could not be loaded. Dates that were not loaded are not shown as days without readings.'
      )
    );

    renderPage();
    chooseRange('2026-12-01', '2026-12-30');

    await screen.findByRole('heading', { name: 'Report unavailable' });
    expect(
      screen.getByText(/The full date range could not be loaded/)
    ).toBeTruthy();
    expect(screen.queryByText('No saved readings in this range.')).toBeNull();
    expect(screen.queryByText('No readings recorded')).toBeNull();
    expect(
      (
        screen.getByRole('button', {
          name: 'Print report',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
  });
});

describe('report trust and correction', () => {
  it('refreshes the report with corrected values', async () => {
    mockReport({
      observations: [
        observation(DAD_PROFILE.id, '2026-12-09T08:00:00.000Z', 150, 95),
      ],
    });

    const { unmount } = renderPage();
    chooseRange('2026-12-09', '2026-12-09');
    await waitFor(() => expect(screen.getByText('150/95')).toBeTruthy());

    // Returning to the report after a correction shows the new saved values only.
    unmount();
    mockReport({
      observations: [
        observation(DAD_PROFILE.id, '2026-12-09T08:00:00.000Z', 138, 88),
      ],
    });

    renderPage();
    chooseRange('2026-12-09', '2026-12-09');

    await waitFor(() => expect(screen.getByText('138/88')).toBeTruthy());
    expect(screen.queryByText('150/95')).toBeNull();
  });

  it('flags unsynced local readings instead of printing them as saved history', async () => {
    mockReport({ observations: [DAD_READING], unconfirmedCount: 1 });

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
    mockReport({ observations: [DAD_READING] });

    renderPage();
    await waitFor(() =>
      expect(mocks.getReportObservations).toHaveBeenCalledTimes(1)
    );
    mocks.getReportObservations.mockClear();

    chooseRange('2026-12-10', '2026-12-09');

    expect(
      screen.getByText('The start date must be on or before the end date.')
    ).toBeTruthy();
    expect(mocks.getReportObservations).not.toHaveBeenCalled();
  });
});
