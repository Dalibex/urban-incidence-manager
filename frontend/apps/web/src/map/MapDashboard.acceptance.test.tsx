import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { components } from '@urbanpulse/api-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MAP_REFRESH_INTERVAL_MS } from '../incidents/incident-queries';
import { PATHS } from '../routing/access';
import { fakeApi, FIRST_MAP_AREA, json, onePage, renderApp } from '../test-utils';
import { readStylesheet, movementOutsideNoPreference } from '../components/css-motion';
import { formatCount } from './dashboard-data';
import type { IncidentMapProps } from './IncidentMap';
import type { StatisticsChartProps } from './StatisticsChart';

type IncidentPosition = components['schemas']['IncidentPosition'];
type Incident = components['schemas']['IncidentResponse'];
type Statistics = components['schemas']['IncidentStatisticsResponse'];

// MapLibre draws with WebGL, which jsdom does not have: a stand-in shows the markers as buttons.
vi.mock('./IncidentMap', async () => {
  const { useReportFirstMapArea } = await import('../test-utils');
  return {
    IncidentMap: ({ positions, onSelect, onAreaChange }: IncidentMapProps) => {
      useReportFirstMapArea(onAreaChange);
      return (
        <div role="region" aria-label="Map stand-in">
          {positions.map((position) => (
            <button key={position.id} type="button" onClick={() => onSelect(position.id)}>
              Marker {position.id}
            </button>
          ))}
        </div>
      );
    },
  };
});

// Plotly draws SVG that means nothing here. The stand-in shows the figures of each chart in words,
// so a test reads them. The real chart is checked by hand (#258 T5), its table for a screen reader
// in StatisticsChart.test.tsx and its fallbacks in LazyStatisticsChart.test.tsx.
vi.mock('./StatisticsChart', () => ({
  StatisticsChart: ({ chart }: StatisticsChartProps) => (
    <p data-testid="chart">
      {`Incidents ${chart.title.toLowerCase()}: ${chart.bars
        .map(({ label, count }) => `${label} ${formatCount(count).full}`)
        .join(', ')}.`}
    </p>
  ),
}));

const POTHOLE: IncidentPosition = {
  id: '9b2e4f1a-3c5d-4e6f-8a7b-1c2d3e4f5a6b',
  status: 'REPORTED',
  categoryId: null,
  priority: 'HIGH',
  latitude: 36.7213,
  longitude: -4.4214,
};

const POTHOLE_DETAIL = {
  id: POTHOLE.id,
  title: 'Pothole on Calle Larios',
  description: 'A deep pothole in the middle of the street.',
  status: 'REPORTED',
  priority: 'HIGH',
  category: { id: 'c1', name: 'Pavement' },
  location: { latitude: POTHOLE.latitude, longitude: POTHOLE.longitude },
  reportedAt: '2026-11-02T09:58:31Z',
  updatedAt: '2026-11-02T09:58:31Z',
  closedAt: null,
  version: 0,
} as Incident;

const STATISTICS: Statistics = {
  total: 3,
  byStatus: [
    { status: 'REPORTED', count: 2 },
    { status: 'VALIDATED', count: 0 },
    { status: 'ASSIGNED', count: 1 },
  ],
  byPriority: [
    { priority: 'HIGH', count: 1 },
    { priority: 'MEDIUM', count: 0 },
    { priority: 'LOW', count: 0 },
    { priority: null, count: 2 },
  ],
  byCategory: [
    { categoryId: 'c1', name: 'Pavement', count: 2 },
    { categoryId: null, name: null, count: 1 },
  ],
  byDepartment: [
    { departmentId: 'd1', name: 'Public works', count: 1 },
    { departmentId: null, name: null, count: 2 },
  ],
};

const NOTHING: Statistics = {
  total: 0,
  byStatus: [{ status: 'CLOSED', count: 0 }],
  byPriority: [
    { priority: 'HIGH', count: 0 },
    { priority: 'MEDIUM', count: 0 },
    { priority: 'LOW', count: 0 },
    { priority: null, count: 0 },
  ],
  byCategory: [],
  byDepartment: [],
};

type Answer = () => Response;

const counts =
  (statistics: Statistics): Answer =>
  () =>
    json(200, statistics);

const failure: Answer = () => json(503, { status: 503 });

/** The latest incidents reported, newest first, as `listIncidents` gives them. */
const LATEST = [
  {
    id: POTHOLE.id,
    title: POTHOLE_DETAIL.title,
    status: 'REPORTED',
    priority: 'HIGH',
    category: { id: 'c1', name: 'Pavement' },
    reportedAt: '2026-11-11T11:55:00Z',
    updatedAt: '2026-11-11T11:55:00Z',
  },
  {
    id: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
    title: 'Street light off on Alameda',
    status: 'ASSIGNED',
    priority: null,
    category: null,
    reportedAt: '2026-11-10T09:00:00Z',
    updatedAt: '2026-11-10T09:00:00Z',
  },
];

const latestPage: Answer = () =>
  json(200, {
    content: LATEST,
    page: { number: 0, size: 5, totalElements: LATEST.length, totalPages: 1 },
  });

interface Requests {
  locations: URLSearchParams[];
  statistics: URLSearchParams[];
  latest: URLSearchParams[];
}

/** A fake API whose statistics come from `answers`, one per call, the last one repeated. */
function dashboardApi(
  answers: Answer[],
  requests: Requests = { locations: [], statistics: [], latest: [] },
  latest: Answer = latestPage,
) {
  let call = 0;
  return fakeApi({
    'GET /incident-locations': (request) => {
      requests.locations.push(new URL(request.url).searchParams);
      return json(200, onePage([POTHOLE]));
    },
    'GET /incident-statistics': (request) => {
      requests.statistics.push(new URL(request.url).searchParams);
      const answer = answers[Math.min(call, answers.length - 1)]!;
      call += 1;
      return answer();
    },
    'GET /incidents': (request) => {
      requests.latest.push(new URL(request.url).searchParams);
      return latest();
    },
    [`GET /incidents/${POTHOLE.id}`]: () => json(200, POTHOLE_DETAIL),
    'GET /categories': () =>
      json(200, [{ id: 'c1', name: 'Pavement', description: null, icon: 'PAVEMENT' }]),
    'GET /departments': () => json(200, [{ id: 'd1', name: 'Public works' }]),
  });
}

function summary() {
  return screen.getByRole('region', { name: 'Summary' });
}

describe('the motion of the dashboard (#384)', () => {
  it('moves nothing for people who ask for less motion', () => {
    expect(movementOutsideNoPreference(readStylesheet('../map/Map.module.css'))).toEqual([]);
  });
});

describe('staff dashboard on the map (#177, test #258)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  // T5, T3: the figures and the three charts, the groups without a value named.
  it('shows the total, the priorities and the charts beside the map', async () => {
    renderApp(PATHS.map, { role: 'MUNICIPAL_OPERATOR', fetch: dashboardApi([counts(STATISTICS)]) });

    const dashboard = await screen.findByRole('region', { name: 'Summary' });
    const charts = await within(dashboard).findAllByTestId('chart');
    expect(await screen.findByRole('region', { name: 'Map stand-in' })).toBeDefined();

    const figures = Array.from(dashboard.querySelectorAll('dt')).map(
      (term) => `${term.textContent} ${term.nextElementSibling?.textContent}`,
    );
    expect(figures).toEqual(['Incidents 3', 'High 1', 'Medium 0', 'Low 0', 'No priority 2']);
    expect(charts.map((chart) => chart.textContent)).toEqual([
      'Incidents by status: Reported 2, Validated 0, Assigned 1.',
      'Incidents by category: Pavement 2, Not classified 1.',
      'Incidents by department: Public works 1, Not assigned 2.',
    ]);
  });

  // T6: the dashboard asks with the filters of the map.
  it('asks for the counts with the same filters as the map, also when one changes', async () => {
    const requests: Requests = { locations: [], statistics: [], latest: [] };
    renderApp(`${PATHS.map}?status=REPORTED`, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: dashboardApi([counts(STATISTICS)], requests),
    });
    await within(await screen.findByRole('region', { name: 'Summary' })).findAllByTestId('chart');

    await userEvent.click(screen.getByRole('button', { name: 'Filters (1)' }));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Priority' }), 'HIGH');

    await waitFor(() => expect(requests.statistics.at(-1)?.getAll('priority')).toEqual(['HIGH']));
    // The map adds only its page and its area to the same filters.
    const mapFilters = new URLSearchParams(requests.locations.at(-1));
    for (const name of ['page', 'size', ...Object.keys(FIRST_MAP_AREA)]) {
      mapFilters.delete(name);
    }
    expect(requests.statistics.at(-1)?.toString()).toBe(mapFilters.toString());
    // The latest list uses the same filters, on the first page of the newest.
    await waitFor(() => expect(requests.latest.at(-1)?.getAll('priority')).toEqual(['HIGH']));
    expect(requests.latest.at(-1)?.get('size')).toBe('5');
  });

  // T7: the filters fold, and a line says which ones apply.
  it('folds the filters behind a button that says how many apply, and which', async () => {
    renderApp(`${PATHS.map}?status=REPORTED&categoryId=7c1e2d3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f`, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: dashboardApi([counts(STATISTICS)]),
    });

    const toggle = await screen.findByRole('button', { name: 'Filters (2)' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('search', { name: 'Filter incidents' })).toBeNull();
    // The category is named "selected" until the list of categories arrives, then "Unknown
    // category" (this test's list is empty): the test is about the line, not about that timing.
    expect(screen.getByText(/^Status: Reported · Category: /)).toBeDefined();

    await userEvent.click(toggle);

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('search', { name: 'Filter incidents' })).toBeDefined();
  });

  // T7: clearing while folded keeps the keyboard in the filters.
  it('clears the folded filters and leaves the focus on the button that opens them', async () => {
    const router = renderApp(`${PATHS.map}?priority=HIGH`, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: dashboardApi([counts(STATISTICS)]),
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Clear filters' }));

    expect(router.state.location.search).toBe('');
    const toggle = screen.getByRole('button', { name: 'Filters' });
    expect(document.activeElement).toBe(toggle);
    expect(screen.getByText('No filters: every incident you can see.')).toBeDefined();
  });

  // T8: the selected incident takes the place of the summary, and gives it back.
  it('shows the selected incident in place of the summary, and brings the summary back', async () => {
    renderApp(PATHS.map, { role: 'MUNICIPAL_OPERATOR', fetch: dashboardApi([counts(STATISTICS)]) });
    await within(await screen.findByRole('region', { name: 'Summary' })).findAllByTestId('chart');

    const marker = await screen.findByRole('button', { name: `Marker ${POTHOLE.id}` });
    await userEvent.click(marker);

    const panel = await screen.findByRole('complementary', { name: POTHOLE_DETAIL.title });
    expect(screen.queryByRole('region', { name: 'Summary' })).toBeNull();

    await userEvent.click(within(panel).getByRole('button', { name: 'Close' }));

    expect(screen.queryByRole('complementary')).toBeNull();
    expect(summary()).toBeDefined();
    // The focus goes back to what opened the panel, not to the top of the page.
    expect(document.activeElement).toBe(marker);
  });

  // The summary does not say "with these filters" when there are none.
  it('says there are no incidents to count when nothing matches without filters', async () => {
    renderApp(PATHS.map, { role: 'MUNICIPAL_OPERATOR', fetch: dashboardApi([counts(NOTHING)]) });

    expect(
      await within(await screen.findByRole('region', { name: 'Summary' })).findByText(
        'There are no incidents to count.',
      ),
    ).toBeDefined();
  });

  it('shows the shape of the summary and of the latest list while they load', async () => {
    const api = dashboardApi([counts(STATISTICS)]);
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: (request: Request) =>
        /\/(incident-statistics|incidents)$/.test(new URL(request.url).pathname)
          ? new Promise<Response>(() => {})
          : api(request),
    });

    const dashboard = await screen.findByRole('region', { name: 'Summary' });

    expect(await within(dashboard).findAllByTestId('skeleton')).toHaveLength(2);
    expect(within(dashboard).getByText('Loading the summary…')).toBeDefined();
    expect(within(dashboard).getByText('Loading the latest incidents…')).toBeDefined();
  });

  it('explains what to do in the empty state of the counts', async () => {
    renderApp(`${PATHS.map}?status=CLOSED`, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: dashboardApi([counts(NOTHING)]),
    });

    const title = await within(await screen.findByRole('region', { name: 'Summary' })).findByText(
      'Nothing to count with these filters.',
    );

    expect(title.nextElementSibling?.textContent).toBe(
      'Change or clear the filters to count other incidents.',
    );
  });

  // T16
  it('says there is nothing to count, without an error, when no incident matches', async () => {
    renderApp(`${PATHS.map}?status=CLOSED`, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: dashboardApi([counts(NOTHING)]),
    });

    expect(
      await within(await screen.findByRole('region', { name: 'Summary' })).findByText(
        'Nothing to count with these filters.',
      ),
    ).toBeDefined();
    expect(within(summary()).queryByTestId('chart')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  // T17
  it('offers to try again when the counts cannot be loaded, and keeps the map', async () => {
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      // The call and the two retries of a 5xx fail; trying again succeeds.
      fetch: dashboardApi([failure, failure, failure, counts(STATISTICS)]),
    });

    const alert = await within(await screen.findByRole('region', { name: 'Summary' })).findByRole(
      'alert',
    );
    expect(alert.textContent).toContain('The summary could not be loaded.');
    expect(screen.getByRole('button', { name: `Marker ${POTHOLE.id}` })).toBeDefined();

    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));

    expect(await within(summary()).findAllByTestId('chart')).toHaveLength(3);
    expect(within(summary()).queryByRole('alert')).toBeNull();
  });

  // T18: a failed refresh keeps the last counts, never zeros, and recovers on its own.
  it('keeps the last counts with a warning when a refresh fails, and recovers on its own', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: dashboardApi([counts(STATISTICS), failure, failure, failure, counts(NOTHING)]),
    });
    await within(await screen.findByRole('region', { name: 'Summary' })).findAllByTestId('chart');

    await vi.advanceTimersByTimeAsync(MAP_REFRESH_INTERVAL_MS);
    const warning = await within(summary()).findByRole('alert');
    expect(warning.textContent).toContain('The summary could not be refreshed.');
    expect(within(summary()).getByText('Incidents').nextElementSibling?.textContent).toBe('3');

    await vi.advanceTimersByTimeAsync(MAP_REFRESH_INTERVAL_MS);
    // The map is opened without filters, so the new counts say there is nothing at all.
    expect(await within(summary()).findByText('There are no incidents to count.')).toBeDefined();
    expect(within(summary()).queryByRole('alert')).toBeNull();
  });

  it('offers to try the refresh again, with the last counts in place', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: dashboardApi([counts(STATISTICS), failure, failure, failure]),
    });
    await within(await screen.findByRole('region', { name: 'Summary' })).findAllByTestId('chart');

    await vi.advanceTimersByTimeAsync(MAP_REFRESH_INTERVAL_MS);
    const warning = await within(summary()).findByRole('alert');

    expect(within(warning).getByRole('button', { name: 'Try again' })).toBeDefined();
    expect(within(summary()).getAllByTestId('chart')).toHaveLength(3);
  });

  // #384: a count that a refresh changes is highlighted; the first one and a failed refresh are not.
  it('highlights a count that a refresh changes, and not the first one', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: dashboardApi([counts(STATISTICS), counts({ ...STATISTICS, total: 5 })]),
    });
    await within(await screen.findByRole('region', { name: 'Summary' })).findAllByTestId('chart');
    const total = () => within(summary()).getByText('Incidents').nextElementSibling!;
    expect(total().textContent).toBe('3');
    expect(total().className).toBe('');

    await vi.advanceTimersByTimeAsync(MAP_REFRESH_INTERVAL_MS);

    await waitFor(() => expect(total().textContent).toBe('5'));
    expect(total().className).not.toBe('');
    // The priorities did not change.
    expect(within(summary()).getByText('High').nextElementSibling!.className).toBe('');
  });

  // The latest incidents reported, newest first, each opening its summary like a marker.
  it('lists the latest incidents, opens one, and gives the focus back to it on close', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date('2026-11-11T12:00:00Z') });
    renderApp(PATHS.map, { role: 'MUNICIPAL_OPERATOR', fetch: dashboardApi([counts(STATISTICS)]) });

    const latest = within(
      await within(await screen.findByRole('region', { name: 'Summary' })).findByRole('list'),
    );
    const items = await latest.findAllByRole('button');
    expect(items.map((item) => item.textContent)).toEqual([
      `${POTHOLE_DETAIL.title}Reported5 minutes ago`,
      'Street light off on AlamedaAssigned27 hours ago',
    ]);

    items[0]!.focus();
    await userEvent.keyboard('{Enter}');
    const panel = await screen.findByRole('complementary', { name: POTHOLE_DETAIL.title });
    // Longer than the cache keeps unused data (5 minutes): the summary stays mounted while hidden,
    // so its list and the button that opened the incident are still there.
    await vi.advanceTimersByTimeAsync(6 * 60_000);
    await userEvent.click(within(panel).getByRole('button', { name: 'Close' }));

    await waitFor(() => expect(document.activeElement).toBe(items[0]));
  });

  it('keeps the counts when only the latest list fails, and offers to try it again', async () => {
    let calls = 0;
    // The call and the two retries of a 5xx fail; trying again succeeds.
    const flaky: Answer = () => (calls++ < 3 ? failure() : latestPage());
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: dashboardApi([counts(STATISTICS)], undefined, flaky),
    });

    const dashboard = await screen.findByRole('region', { name: 'Summary' });
    const alert = await within(dashboard).findByRole('alert');
    expect(alert.textContent).toContain('The latest incidents could not be loaded.');
    expect(within(dashboard).getAllByTestId('chart')).toHaveLength(3);

    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));

    expect(await within(dashboard).findByText(POTHOLE_DETAIL.title)).toBeDefined();
    expect(within(dashboard).queryByRole('alert')).toBeNull();
  });

  it('keeps the latest list with a note of when it was read when a refresh of it fails', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let calls = 0;
    const thenFailing: Answer = () => (calls++ === 0 ? latestPage() : failure());
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: dashboardApi([counts(STATISTICS)], undefined, thenFailing),
    });
    const dashboard = await screen.findByRole('region', { name: 'Summary' });
    await within(dashboard).findByText(POTHOLE_DETAIL.title);

    await vi.advanceTimersByTimeAsync(MAP_REFRESH_INTERVAL_MS);

    expect(
      await within(dashboard).findByText(/The latest incidents could not be refreshed/),
    ).toBeDefined();
    expect(within(dashboard).getByText(POTHOLE_DETAIL.title)).toBeDefined();
  });

  // Each part folds, and stays folded for the same user when the map is opened again.
  it('remembers the parts the user folded, for that user only', async () => {
    const api = () => dashboardApi([counts(STATISTICS)]);
    const opened = async (userId?: string) => {
      cleanup();
      renderApp(PATHS.map, { role: 'MUNICIPAL_OPERATOR', fetch: api(), userId });
      await within(await screen.findByRole('region', { name: 'Summary' })).findAllByTestId('chart');
    };
    await opened();

    await userEvent.click(screen.getByText('By category'));
    expect(screen.getByText('By category').closest('details')?.open).toBe(false);

    await opened();
    expect(screen.getByText('By category').closest('details')?.open).toBe(false);
    expect(screen.getByText('By status').closest('details')?.open).toBe(true);

    // Another user of the same browser has their own.
    await opened('user-2');
    expect(screen.getByText('By category').closest('details')?.open).toBe(true);
  });

  // docs/security.md, Browser storage: the folded parts and the last filters (#263) are the only
  // things the app writes there, and signing out keeps them, because they are only a convenience.
  it('keeps only the folded parts and the filters in the browser storage after signing out', async () => {
    const dashboard = dashboardApi([counts(STATISTICS)]);
    const signOut = vi.fn(() => new Response(null, { status: 204 }));
    const fetch = (request: Request) =>
      request.method === 'DELETE' && new URL(request.url).pathname.endsWith('/sessions/current')
        ? Promise.resolve(signOut())
        : dashboard(request);
    renderApp(PATHS.map, { role: 'MUNICIPAL_OPERATOR', fetch });
    await within(await screen.findByRole('region', { name: 'Summary' })).findAllByTestId('chart');
    await userEvent.click(screen.getByText('By category'));

    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in to UrbanPulse' })).toBeDefined();
    expect(signOut).toHaveBeenCalledTimes(1);

    expect(Object.keys(window.localStorage).sort()).toEqual([
      'urbanpulse.list-filters.map.user-1',
      'urbanpulse.map-preferences.user-1',
    ]);
    cleanup();
    renderApp(PATHS.map, { role: 'MUNICIPAL_OPERATOR', fetch: dashboardApi([counts(STATISTICS)]) });
    await within(await screen.findByRole('region', { name: 'Summary' })).findAllByTestId('chart');
    expect(screen.getByText('By category').closest('details')?.open).toBe(false);
  });

  it('still folds when the browser refuses its storage, and simply does not remember', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    try {
      renderApp(PATHS.map, {
        role: 'MUNICIPAL_OPERATOR',
        fetch: dashboardApi([counts(STATISTICS)]),
      });
      await within(await screen.findByRole('region', { name: 'Summary' })).findAllByTestId('chart');

      await userEvent.click(screen.getByText('By category'));

      expect(screen.getByText('By category').closest('details')?.open).toBe(false);
    } finally {
      vi.restoreAllMocks();
    }
  });

  // The key is on the map, not in the summary, so it stays while an incident is open.
  it('keeps the key of the map while an incident is open, and remembers it', async () => {
    const api = () => dashboardApi([counts(STATISTICS)]);
    renderApp(PATHS.map, { role: 'MUNICIPAL_OPERATOR', fetch: api() });
    await userEvent.click(await screen.findByRole('button', { name: `Marker ${POTHOLE.id}` }));
    const panel = await screen.findByRole('complementary', { name: POTHOLE_DETAIL.title });

    const key = () => screen.getByText('Map key').closest('details');
    expect(key()?.open).toBe(false);
    await userEvent.click(screen.getByText('Map key'));
    expect(key()?.open).toBe(true);

    await userEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    expect(key()?.open).toBe(true);

    cleanup();
    renderApp(PATHS.map, { role: 'MUNICIPAL_OPERATOR', fetch: api() });
    await screen.findByRole('region', { name: 'Summary' });
    expect(key()?.open).toBe(true);
  });

  // A large count never spills out of its column, and its exact value is still there.
  it('writes a large count short, with the exact one for a screen reader', async () => {
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: dashboardApi([counts({ ...STATISTICS, total: 12_345 })]),
    });

    const total = (
      await within(await screen.findByRole('region', { name: 'Summary' })).findByText('Incidents')
    ).nextElementSibling!;
    expect(
      within(total as HTMLElement)
        .getByText('12.3K')
        .getAttribute('aria-hidden'),
    ).toBe('true');
    expect(within(total as HTMLElement).getByText('12,345')).toBeDefined();
    // The exact number on hover.
    expect(within(total as HTMLElement).getByTitle('12,345')).toBeDefined();
  });
});

const PARTS = ['By priority', 'By status', 'By category', 'By department', 'Latest reported'];

/** The key the map preferences of the default test user are kept under. */
const PREFERENCES_KEY = 'urbanpulse.map-preferences.user-1';

describe('customizing the parts of the summary (#265)', () => {
  const heading = (name: string) => within(summary()).queryByRole('heading', { name });
  const customizeButton = (name: string) =>
    within(summary()).getByRole('button', { name: `Customize: ${name}` });

  async function openSummary(statistics: Statistics = STATISTICS) {
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: dashboardApi([counts(statistics)]),
    });
    await within(await screen.findByRole('region', { name: 'Summary' })).findByRole('heading', {
      name: 'Latest reported',
    });
  }

  async function toggle(part: string) {
    const group = screen.getByRole('group', { name: 'Customize' });
    await userEvent.click(within(group).getByRole('checkbox', { name: part }));
  }

  it('offers the five parts, all checked, behind a button that says all are shown', async () => {
    await openSummary();

    const button = customizeButton('All shown');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    await userEvent.click(button);

    const group = screen.getByRole('group', { name: 'Customize' });
    const boxes = within(group).getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes.map((box) => box.labels?.[0]?.textContent)).toEqual(PARTS);
    expect(boxes.every((box) => box.checked)).toBe(true);
  });

  it('removes a part at once when it is unchecked, not folded, and keeps the total', async () => {
    await openSummary();
    await userEvent.click(customizeButton('All shown'));

    await toggle('By category');

    expect(heading('By category')).toBeNull();
    expect(heading('By status')).not.toBeNull();
    expect(within(summary()).getByText('Incidents').nextElementSibling?.textContent).toBe('3');
    expect(customizeButton('4 of 5 shown')).toBeDefined();
  });

  it('brings the part back when it is checked again', async () => {
    await openSummary();
    await userEvent.click(customizeButton('All shown'));
    await toggle('By department');
    expect(heading('By department')).toBeNull();

    await toggle('By department');

    expect(heading('By department')).not.toBeNull();
    expect(customizeButton('All shown')).toBeDefined();
  });

  it('says how many parts are shown when some are hidden', async () => {
    await openSummary();
    await userEvent.click(customizeButton('All shown'));

    await toggle('By priority');
    await toggle('Latest reported');

    expect(customizeButton('3 of 5 shown')).toBeDefined();
  });

  it('says that every part is hidden, and keeps only the total, when all five are', async () => {
    await openSummary();
    await userEvent.click(customizeButton('All shown'));

    for (const part of PARTS) {
      await toggle(part);
    }

    expect(customizeButton('None shown')).toBeDefined();
    expect(
      within(summary()).getByText(
        'Every part of the summary is hidden. Show them again from Customize.',
      ),
    ).toBeDefined();
    expect(within(summary()).getByText('Incidents')).toBeDefined();
    expect(within(summary()).queryAllByRole('heading', { level: 3 })).toEqual([]);
  });

  it('does not ask for the latest incidents while that part is hidden, and does when it is shown', async () => {
    window.localStorage.setItem(
      PREFERENCES_KEY,
      JSON.stringify({ folded: [], opened: [], hidden: ['latest'] }),
    );
    const requests: Requests = { locations: [], statistics: [], latest: [] };
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: dashboardApi([counts(STATISTICS)], requests),
    });
    await within(await screen.findByRole('region', { name: 'Summary' })).findAllByTestId('chart');
    expect(requests.latest).toHaveLength(0);

    await userEvent.click(customizeButton('4 of 5 shown'));
    await toggle('Latest reported');

    await waitFor(() => expect(requests.latest).toHaveLength(1));
  });

  it('keeps the choice for the same user when the dashboard is drawn again, and not for another', async () => {
    await openSummary();
    await userEvent.click(customizeButton('All shown'));
    await toggle('By category');

    cleanup();
    await openSummary();
    expect(heading('By category')).toBeNull();
    expect(heading('By status')).not.toBeNull();

    cleanup();
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: dashboardApi([counts(STATISTICS)]),
      userId: 'user-2',
    });
    await within(await screen.findByRole('region', { name: 'Summary' })).findByRole('heading', {
      name: 'Latest reported',
    });
    expect(heading('By category')).not.toBeNull();
    expect(customizeButton('All shown')).toBeDefined();
  });

  it('shows every part, and still hides on screen, when the browser refuses its storage', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    try {
      await openSummary();
      expect(customizeButton('All shown')).toBeDefined();
      await userEvent.click(customizeButton('All shown'));

      await toggle('By status');

      expect(heading('By status')).toBeNull();
      expect(heading('By priority')).not.toBeNull();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('offers the control when there is nothing to count, with only the latest part to hide', async () => {
    await openSummary(NOTHING);

    await userEvent.click(customizeButton('All shown'));
    await toggle('Latest reported');

    expect(heading('Latest reported')).toBeNull();
    expect(customizeButton('4 of 5 shown')).toBeDefined();
    expect(within(summary()).getByText('There are no incidents to count.')).toBeDefined();
  });

  describe('when every part is hidden', () => {
    const EVERY_PART_HIDDEN =
      'Every part of the summary is hidden. Show them again from Customize.';

    beforeEach(() => {
      window.localStorage.setItem(
        PREFERENCES_KEY,
        JSON.stringify({
          folded: [],
          opened: [],
          hidden: ['priority', 'status', 'category', 'department', 'latest'],
        }),
      );
    });

    it('says so also when there is nothing to count', async () => {
      renderApp(PATHS.map, { role: 'MUNICIPAL_OPERATOR', fetch: dashboardApi([counts(NOTHING)]) });

      const dashboard = await screen.findByRole('region', { name: 'Summary' });

      expect(await within(dashboard).findByText(EVERY_PART_HIDDEN)).toBeDefined();
    });

    it('says so also while the counts are loading', async () => {
      const api = dashboardApi([counts(STATISTICS)]);
      renderApp(PATHS.map, {
        role: 'MUNICIPAL_OPERATOR',
        fetch: (request: Request) =>
          new URL(request.url).pathname.endsWith('/incident-statistics')
            ? new Promise<Response>(() => {})
            : api(request),
      });

      const dashboard = await screen.findByRole('region', { name: 'Summary' });

      expect(within(dashboard).getByText('Loading the summary…')).toBeDefined();
      expect(within(dashboard).getByText(EVERY_PART_HIDDEN)).toBeDefined();
    });

    it('says so also when the counts cannot be loaded', async () => {
      renderApp(PATHS.map, { role: 'MUNICIPAL_OPERATOR', fetch: dashboardApi([failure]) });

      const dashboard = await screen.findByRole('region', { name: 'Summary' });

      expect(await within(dashboard).findByRole('alert')).toBeDefined();
      expect(within(dashboard).getByText(EVERY_PART_HIDDEN)).toBeDefined();
    });
  });

  it('writes the word Customize on the button, not only in its accessible name', async () => {
    await openSummary();

    expect(customizeButton('All shown').textContent).toContain('Customize');
  });

  it('offers the control while the counts are loading', async () => {
    const api = dashboardApi([counts(STATISTICS)]);
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: (request: Request) =>
        new URL(request.url).pathname.endsWith('/incident-statistics')
          ? new Promise<Response>(() => {})
          : api(request),
    });

    const dashboard = await screen.findByRole('region', { name: 'Summary' });

    expect(within(dashboard).getByText('Loading the summary…')).toBeDefined();
    expect(within(dashboard).getByRole('button', { name: 'Customize: All shown' })).toBeDefined();
  });
});
