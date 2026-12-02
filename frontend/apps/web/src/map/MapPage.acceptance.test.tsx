import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { onlineManager } from '@tanstack/react-query';
import type { components } from '@urbanpulse/api-client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MAP_MAX_PAGES, MAP_REFRESH_INTERVAL_MS } from '../incidents/incident-queries';
import { incidentPath, PATHS } from '../routing/access';
import { fakeApi, FIRST_MAP_AREA, json, onePage, renderApp } from '../test-utils';
import type { IncidentMapProps } from './IncidentMap';

type IncidentPosition = components['schemas']['IncidentPosition'];
type Incident = components['schemas']['IncidentResponse'];

// MapLibre draws with WebGL, which jsdom does not have. The real map is checked by hand (#76 T1,
// T3, T12, T13); here a stand-in shows its markers as buttons, so a click selects as on the map,
// each with the icon it would draw (#267).
vi.mock('./IncidentMap', async () => {
  const { iconKeyOf } = await import('./category-icons');
  const { useReportFirstMapArea } = await import('../test-utils');
  return {
    IncidentMap: ({ positions, categories, onSelect, onAreaChange }: IncidentMapProps) => {
      useReportFirstMapArea(onAreaChange);
      return (
        <div role="region" aria-label="Map stand-in">
          {/* What MapLibre reports once a move ends: the part of the map on screen. */}
          <button
            type="button"
            onClick={() =>
              onAreaChange?.({
                minLatitude: 36.7,
                minLongitude: -4.44,
                maxLatitude: 36.74,
                maxLongitude: -4.4,
              })
            }
          >
            Move to the centre
          </button>
          {/* What it reports when a warning above it makes it shorter on a wide screen. */}
          <button
            type="button"
            onClick={() =>
              onAreaChange?.({
                minLatitude: 36.705,
                minLongitude: -4.44,
                maxLatitude: 36.735,
                maxLongitude: -4.4,
              })
            }
          >
            Shrink the map
          </button>
          {positions.map((position) => (
            <button
              key={position.id}
              type="button"
              data-icon={iconKeyOf(position.categoryId, categories)}
              onClick={() => onSelect(position.id)}
            >
              Marker {position.id}
            </button>
          ))}
        </div>
      );
    },
  };
});

// The summary beside the map (#177) has its own tests (MapDashboard.acceptance.test.tsx); here its
// charts are left out, so Plotly is not loaded.
vi.mock('./StatisticsChart', () => ({ StatisticsChart: () => null }));

/** The counts of the summary beside the map, whatever the filters. */
const statistics = () =>
  json(200, { total: 0, byStatus: [], byPriority: [], byCategory: [], byDepartment: [] });

/** The latest incidents of the summary: none. */
const latest = () =>
  json(200, { content: [], page: { number: 0, size: 5, totalElements: 0, totalPages: 0 } });

const POTHOLE: IncidentPosition = {
  id: '9b2e4f1a-3c5d-4e6f-8a7b-1c2d3e4f5a6b',
  status: 'REPORTED',
  categoryId: null,
  priority: 'HIGH',
  latitude: 36.7213,
  longitude: -4.4214,
};

const LAMP: IncidentPosition = {
  id: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
  status: 'ASSIGNED',
  categoryId: null,
  priority: null,
  latitude: 36.7155,
  longitude: -4.4302,
};

const POTHOLE_DETAIL: Incident = {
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

type Answer = () => Response;

/** A fake API whose positions come from `answers`, one per call, the last one repeated. */
function mapApi(
  answers: Answer[],
  requests: URLSearchParams[] = [],
  categories: unknown[] = [],
  latestAnswer: Answer = latest,
) {
  let call = 0;
  return fakeApi({
    ...otherAnswers(categories, latestAnswer),
    'GET /incident-locations': (request) => {
      requests.push(new URL(request.url).searchParams);
      const answer = answers[Math.min(call, answers.length - 1)]!;
      call += 1;
      return answer();
    },
  });
}

/** A fake API whose positions are answered by `locations`, which sees each request. */
function pagedMapApi(locations: (query: URLSearchParams) => Response | Promise<Response>) {
  return fakeApi({
    ...otherAnswers([], latest),
    'GET /incident-locations': (request) => locations(new URL(request.url).searchParams),
  });
}

/** What the screen reads besides the positions. */
function otherAnswers(categories: unknown[], latestAnswer: Answer) {
  return {
    [`GET /incidents/${POTHOLE.id}`]: () => json(200, POTHOLE_DETAIL),
    'GET /categories': () => json(200, categories),
    'GET /departments': () => json(200, []),
    'GET /incident-statistics': statistics,
    'GET /incidents': latestAnswer,
  };
}

/** One of `totalPages` pages of `totalElements` positions, holding `content`. */
function positionPage(
  query: URLSearchParams,
  content: IncidentPosition[],
  totalElements: number,
  totalPages: number,
) {
  return json(200, {
    content,
    page: { number: Number(query.get('page')), size: 100, totalElements, totalPages },
  });
}

const positions =
  (content: IncidentPosition[]): Answer =>
  () =>
    json(200, onePage(content));

function markers(): string[] {
  return within(screen.getByRole('region', { name: 'Map stand-in' }))
    .queryAllByRole('button')
    .map((marker) => marker.textContent ?? '')
    .filter((label) => label.startsWith('Marker'));
}

describe('incident map on the web (#196, test #76)', () => {
  afterEach(() => {
    vi.useRealTimers();
    onlineManager.setOnline(true);
  });

  it('shows the positions the API returns, and how many', async () => {
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: mapApi([positions([POTHOLE, LAMP])]),
    });

    expect(await screen.findByText('2 incidents on the map')).toBeDefined();
    expect(markers()).toEqual([`Marker ${POTHOLE.id}`, `Marker ${LAMP.id}`]);
  });

  // #267: the map gets the categories, so each marker draws the icon of its own.
  it('gives each marker the icon of its category', async () => {
    const lighting = {
      id: 'c1',
      name: 'Street lighting',
      description: null,
      icon: 'STREET_LIGHTING',
    };
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: mapApi([positions([{ ...POTHOLE, categoryId: 'c1' }, LAMP])], [], [lighting]),
    });
    await screen.findByText('2 incidents on the map');

    await waitFor(() =>
      expect(
        within(screen.getByRole('region', { name: 'Map stand-in' }))
          .getAllByRole('button')
          .filter((button) => button.textContent?.startsWith('Marker'))
          .map((marker) => marker.dataset.icon),
      ).toEqual(['STREET_LIGHTING', 'GENERIC']),
    );
  });

  // T2: the filters of the list apply to the map, through the address.
  it('asks the API again with the new filters when one changes', async () => {
    const requests: URLSearchParams[] = [];
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: mapApi([positions([POTHOLE])], requests),
    });
    await screen.findByText('1 incident on the map');

    // The filters are folded behind a button (#177).
    await userEvent.click(screen.getByRole('button', { name: 'Filters' }));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Priority' }), 'HIGH');

    await waitFor(() => expect(requests.at(-1)?.getAll('priority')).toEqual(['HIGH']));
  });

  it('says the incidents are loading until the API answers', async () => {
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: mapApi([() => new Promise<Response>(() => {}) as unknown as Response]),
    });

    expect(await screen.findByText('Loading the incidents…')).toBeDefined();
    expect(screen.queryByText(/on the map ·/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says the incidents could not be loaded, and loads them on Try again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const failure: Answer = () => json(503, { status: 503 });
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      // The call and the two retries of a 5xx fail; Try again succeeds.
      fetch: mapApi([failure, failure, failure, positions([POTHOLE])]),
    });

    await vi.advanceTimersByTimeAsync(10_000);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('The incidents could not be loaded.');

    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('1 incident on the map')).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says the server cannot be reached while the browser is offline', async () => {
    onlineManager.setOnline(false);
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: mapApi([
        () => {
          throw new TypeError('Failed to fetch');
        },
      ]),
    });

    const alerts = await screen.findAllByRole('alert');
    expect(alerts.map((alert) => alert.textContent).join(' ')).toContain(
      'The server cannot be reached. Check your connection and try again.',
    );
  });

  // T10
  it('shows an empty map with a message and a way to clear the filters, not an error', async () => {
    renderApp(`${PATHS.map}?status=CLOSED`, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: mapApi([positions([])]),
    });

    const message = await screen.findByText(
      'No incidents in this part of the map match these filters.',
    );
    expect(
      within(message.parentElement!).getByText(
        'Change the filters, or clear them to see every incident you can see.',
      ),
    ).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('region', { name: 'Map stand-in' })).toBeDefined();

    // The button next to the message, besides the one next to the folded filters.
    await userEvent.click(
      within(message.parentElement!).getByRole('button', { name: 'Clear filters' }),
    );
    expect(
      await screen.findByText('There are no incidents in this part of the map.'),
    ).toBeDefined();
  });

  // T11
  it('keeps the last markers with a warning when a refresh fails, and recovers on its own', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const failure: Answer = () => json(503, { status: 503 });
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      // The first refresh fails three times: the call and the two retries of a 5xx.
      fetch: mapApi([positions([POTHOLE]), failure, failure, failure, positions([POTHOLE, LAMP])]),
    });
    await screen.findByText('1 incident on the map');

    await vi.advanceTimersByTimeAsync(MAP_REFRESH_INTERVAL_MS);
    const warning = await screen.findByRole('alert');
    expect(warning.textContent).toContain('The map could not be refreshed');
    expect(within(warning).getByRole('button', { name: 'Try again' })).toBeDefined();
    expect(markers()).toEqual([`Marker ${POTHOLE.id}`]);
    // #384: only the shared warning, with its own way to try again, and no line of the page's own.
    expect(screen.getAllByRole('alert')).toEqual([warning]);
    expect(within(warning).getByRole('button', { name: 'Try again' })).toBeDefined();
    expect(screen.queryByText(/It will try again on its own/)).toBeNull();

    await vi.advanceTimersByTimeAsync(MAP_REFRESH_INTERVAL_MS);
    // The refresh that recovers brings an incident that was not on the map: it waits for the user.
    expect(await screen.findByText('1 new incident not on the map yet.')).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(markers()).toEqual([`Marker ${POTHOLE.id}`]);
  });

  /**
   * A server whose three map requests can be taken down (the connection fails) one by one, with a
   * count of what it was asked. `hold.statistics` makes the counts answer late, when it is released.
   */
  function flakyServer() {
    const down = { locations: false, statistics: false, latest: false };
    const calls = { locations: 0, statistics: 0, latest: 0 };
    const hold: { statistics: Promise<void> | null } = { statistics: null };
    const answer =
      (part: keyof typeof calls, ok: Answer): ((request: Request) => Promise<Response>) =>
      async () => {
        calls[part] += 1;
        if (down[part]) {
          throw new TypeError('Failed to fetch');
        }
        if (part === 'statistics') {
          await hold.statistics;
        }
        return ok();
      };
    const fetch = fakeApi({
      'GET /incident-locations': answer('locations', positions([POTHOLE])),
      'GET /incident-statistics': answer('statistics', statistics),
      'GET /incidents': answer('latest', latest),
      'GET /categories': () => json(200, []),
      'GET /departments': () => json(200, []),
    });
    return { fetch, down, calls, hold };
  }

  const downAll = (down: ReturnType<typeof flakyServer>['down'], value: boolean) => {
    down.locations = down.statistics = down.latest = value;
  };

  async function openWithServerDown(server: ReturnType<typeof flakyServer>) {
    renderApp(PATHS.map, { role: 'MUNICIPAL_OPERATOR', fetch: server.fetch });
    await screen.findByText('1 incident on the map');
    await screen.findByText('There are no incidents to count.');
    downAll(server.down, true);
    await vi.advanceTimersByTimeAsync(MAP_REFRESH_INTERVAL_MS);
    const notice = await screen.findByRole('alert');
    await vi.advanceTimersByTimeAsync(MAP_REFRESH_INTERVAL_MS);
    return notice;
  }

  // #384: one cause, one notice, with one way to try again for the three parts.
  it('says once that the server cannot be reached, and reads the three parts on Try again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = flakyServer();
    const notice = await openWithServerDown(server);

    expect(notice.textContent).toContain(
      'The map and its summary could not be refreshed: the server cannot be reached.',
    );
    expect(screen.getAllByRole('alert')).toEqual([notice]);

    downAll(server.down, false);
    const before = { ...server.calls };
    await userEvent.click(within(notice).getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(server.calls.locations).toBeGreaterThan(before.locations);
    expect(server.calls.statistics).toBeGreaterThan(before.statistics);
    expect(server.calls.latest).toBeGreaterThan(before.latest);
    // The notice held the focus: it goes to the line that counts the incidents, not to the page.
    expect(document.activeElement).toBe(screen.getByText('1 incident on the map').closest('p'));
  });

  it('leaves the focus in the search box when a later refresh fails and recovers', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const failure: Answer = () => json(503, { status: 503 });
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      // The first load fails (the call and two retries) and Try again works; a refresh then fails
      // three times and the next one works.
      fetch: mapApi([
        failure,
        failure,
        failure,
        positions([POTHOLE]),
        failure,
        failure,
        failure,
        positions([POTHOLE]),
      ]),
    });
    await vi.advanceTimersByTimeAsync(10_000);
    const loadFailure = await screen.findByRole('alert');
    await userEvent.click(within(loadFailure).getByRole('button', { name: 'Try again' }));
    await screen.findByText('1 incident on the map');
    const search = screen.getByRole('searchbox');
    search.focus();

    await vi.advanceTimersByTimeAsync(MAP_REFRESH_INTERVAL_MS);
    await screen.findByRole('alert');
    await vi.advanceTimersByTimeAsync(MAP_REFRESH_INTERVAL_MS);

    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(document.activeElement).toBe(search);
  });

  it('does not read a part the user hid when it tries again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = flakyServer();
    renderApp(PATHS.map, { role: 'MUNICIPAL_OPERATOR', fetch: server.fetch });
    await screen.findByText('1 incident on the map');
    await screen.findByText('There are no incidents to count.');
    await userEvent.click(screen.getByRole('button', { name: /^Customize/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Latest reported' }));
    const latestCalls = server.calls.latest;
    downAll(server.down, true);
    await vi.advanceTimersByTimeAsync(MAP_REFRESH_INTERVAL_MS);
    const notice = await screen.findByRole('alert');

    downAll(server.down, false);
    await userEvent.click(within(notice).getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(server.calls.latest).toBe(latestCalls);
  });

  it('never says twice that the server cannot be reached as it comes back', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = flakyServer();
    await openWithServerDown(server);

    // The map answers at once, the counts late: they still hold the old failure meanwhile.
    let release = () => {};
    server.hold.statistics = new Promise<void>((resolve) => (release = resolve));
    downAll(server.down, false);
    for (let tick = 0; tick < 3; tick += 1) {
      await vi.advanceTimersByTimeAsync(MAP_REFRESH_INTERVAL_MS / 3);
      expect(screen.queryAllByRole('alert').length).toBeLessThanOrEqual(1);
    }
    expect(screen.queryByRole('alert')).toBeNull();

    release();
    await vi.advanceTimersByTimeAsync(MAP_REFRESH_INTERVAL_MS);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the notice of the summary when only the summary cannot reach the server', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = flakyServer();
    renderApp(PATHS.map, { role: 'MUNICIPAL_OPERATOR', fetch: server.fetch });
    await screen.findByText('There are no incidents to count.');

    server.down.statistics = true;
    await vi.advanceTimersByTimeAsync(MAP_REFRESH_INTERVAL_MS);
    const alert = await screen.findByRole('alert');
    await vi.advanceTimersByTimeAsync(MAP_REFRESH_INTERVAL_MS);

    expect(alert.textContent).toContain(
      'The summary could not be refreshed: the server cannot be reached.',
    );
    expect(screen.getAllByRole('alert')).toEqual([alert]);
    expect(within(screen.getByRole('region', { name: 'Summary' })).getByRole('alert')).toBe(alert);
  });

  it('keeps the notice of a part that fails for another reason than the map', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let statisticsDown = false;
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: fakeApi({
        'GET /incident-locations': positions([POTHOLE]),
        'GET /incident-statistics': () =>
          statisticsDown ? json(500, { status: 500 }) : statistics(),
        'GET /incidents': latest,
        'GET /categories': () => json(200, []),
        'GET /departments': () => json(200, []),
      }),
    });
    await screen.findByText('There are no incidents to count.');

    statisticsDown = true;
    await vi.advanceTimersByTimeAsync(MAP_REFRESH_INTERVAL_MS);
    const alert = await screen.findByRole('alert');
    await vi.advanceTimersByTimeAsync(MAP_REFRESH_INTERVAL_MS);

    expect(alert.textContent).toContain('The summary could not be refreshed.');
    expect(screen.getAllByRole('alert')).toEqual([alert]);
    expect(within(screen.getByRole('region', { name: 'Summary' })).getByRole('alert')).toBe(alert);
  });

  // #384: the notice of a held incident is the only message, not beside "no incidents".
  it.each([
    [
      'with filters',
      `${PATHS.map}?status=CLOSED`,
      'No incidents in this part of the map match these filters.',
    ],
    ['without filters', PATHS.map, 'There are no incidents in this part of the map.'],
  ])('leaves the empty state out when an incident arrives held, %s', async (_, path, empty) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderApp(path, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: mapApi([positions([]), positions([POTHOLE])]),
    });
    await screen.findByText(empty);

    await vi.advanceTimersByTimeAsync(MAP_REFRESH_INTERVAL_MS);

    expect(await screen.findByText('1 new incident not on the map yet.')).toBeDefined();
    expect(screen.queryByText(empty)).toBeNull();
    expect(markers()).toEqual([]);
  });

  // T14, #384: a new incident is announced, not dropped onto the map; the user asks for it.
  it('reads the positions again on its own, and holds a new incident behind a notice', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: mapApi([positions([POTHOLE]), positions([POTHOLE, LAMP])]),
    });
    await screen.findByText('1 incident on the map');

    await vi.advanceTimersByTimeAsync(MAP_REFRESH_INTERVAL_MS);

    const notice = await screen.findByText('1 new incident not on the map yet.');
    expect(notice.getAttribute('role')).toBe('status');
    // Nothing moved: the marker is not there yet, and the count still says what is shown.
    expect(markers()).toEqual([`Marker ${POTHOLE.id}`]);
    expect(screen.getByText('1 incident on the map')).toBeDefined();
  });

  it('shows the held incidents on request, and keeps the focus on the count', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: mapApi([positions([POTHOLE]), positions([POTHOLE, LAMP])]),
    });
    await screen.findByText('1 incident on the map');
    await vi.advanceTimersByTimeAsync(MAP_REFRESH_INTERVAL_MS);
    const show = await screen.findByRole('button', { name: 'Show on the map' });
    // The notice does not take the focus when it appears.
    expect(document.activeElement).not.toBe(show);

    show.focus();
    await userEvent.keyboard('{Enter}');

    expect(await screen.findByText('2 incidents on the map')).toBeDefined();
    expect(markers()).toEqual([`Marker ${POTHOLE.id}`, `Marker ${LAMP.id}`]);
    expect(screen.queryByText(/not on the map yet/)).toBeNull();
    expect(document.activeElement).toBe(screen.getByText('2 incidents on the map').parentElement);
  });

  it('keeps the focus on the count line when the map was empty before the held incident was shown', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: mapApi([positions([]), positions([POTHOLE])]),
    });
    await screen.findByText('There are no incidents in this part of the map.');
    await vi.advanceTimersByTimeAsync(MAP_REFRESH_INTERVAL_MS);
    const show = await screen.findByRole('button', { name: 'Show on the map' });

    show.focus();
    await userEvent.keyboard('{Enter}');

    const count = (await screen.findByText('1 incident on the map')).parentElement;
    expect(document.activeElement).toBe(count);
    // The focused line is read whole, so its count is not announced a second time.
    expect(count?.querySelector('[aria-live]')?.getAttribute('aria-live')).toBe('off');
  });

  // #384: an incident picked in Latest reported joins the map alone; the others keep waiting.
  it('shows on the map, selected, a held incident picked in the latest list, and only that one', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const THIRD: IncidentPosition = { ...LAMP, id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f' };
    const latestWithPothole: Answer = () =>
      json(200, {
        content: [
          {
            id: POTHOLE.id,
            title: POTHOLE_DETAIL.title,
            status: 'REPORTED',
            priority: 'HIGH',
            category: null,
            reportedAt: '2026-11-02T09:58:31Z',
            updatedAt: '2026-11-02T09:58:31Z',
          },
        ],
        page: { number: 0, size: 5, totalElements: 1, totalPages: 1 },
      });
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: mapApi(
        [positions([LAMP]), positions([LAMP, POTHOLE, THIRD])],
        [],
        [],
        latestWithPothole,
      ),
    });
    await screen.findByText('1 incident on the map');
    await vi.advanceTimersByTimeAsync(MAP_REFRESH_INTERVAL_MS);
    await screen.findByText('2 new incidents not on the map yet.');

    await userEvent.click(
      await screen.findByRole('button', { name: new RegExp(POTHOLE_DETAIL.title) }),
    );

    expect(await screen.findByRole('complementary', { name: POTHOLE_DETAIL.title })).toBeDefined();
    expect(markers()).toEqual([`Marker ${LAMP.id}`, `Marker ${POTHOLE.id}`]);
    expect(screen.getByText('1 new incident not on the map yet.')).toBeDefined();
  });

  it('applies the removal of a shown incident in place, without a notice', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: mapApi([positions([POTHOLE, LAMP]), positions([POTHOLE])]),
    });
    await screen.findByText('2 incidents on the map');

    await vi.advanceTimersByTimeAsync(MAP_REFRESH_INTERVAL_MS);

    expect(await screen.findByText('1 incident on the map')).toBeDefined();
    expect(markers()).toEqual([`Marker ${POTHOLE.id}`]);
    expect(screen.queryByText(/not on the map yet/)).toBeNull();
  });

  it('says when the map was last read, in the time of Málaga, announcing only the count', async () => {
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: mapApi([positions([POTHOLE])]),
    });

    const line = (await screen.findByText('1 incident on the map')).parentElement!;

    expect(line.textContent).toMatch(/^1 incident on the map · Updated \d{2}:\d{2}$/);
    const live = line.querySelectorAll('[aria-live]');
    expect(live).toHaveLength(1);
    // The time changes on every refresh; announcing it would interrupt the user each minute.
    expect(live[0]!.textContent).toBe('1 incident on the map');
    expect(line.querySelector('time')?.closest('[aria-live]')).toBeNull();
  });

  // #360: the map reads every page of its view, one after another, in pages of 100.
  it('reads every page of the positions and draws them all', async () => {
    const requests: URLSearchParams[] = [];
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: pagedMapApi((query) => {
        requests.push(query);
        return positionPage(query, [query.get('page') === '0' ? POTHOLE : LAMP], 2, 2);
      }),
    });

    expect(await screen.findByText('2 incidents on the map')).toBeDefined();
    expect(markers()).toEqual([`Marker ${POTHOLE.id}`, `Marker ${LAMP.id}`]);
    expect(requests.map((query) => [query.get('page'), query.get('size')])).toEqual([
      ['0', '100'],
      ['1', '100'],
    ]);
  });

  // #360: the pages are not a snapshot. An incident reported between two pages moves the rest one
  // place, so the last of a page comes again on the next: it is drawn and counted once.
  it('draws once a position that comes again on the next page', async () => {
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: pagedMapApi((query) =>
        query.get('page') === '0'
          ? positionPage(query, [POTHOLE, LAMP], 3, 2)
          : positionPage(query, [LAMP], 3, 2),
      ),
    });

    expect(await screen.findByText('2 incidents on the map')).toBeDefined();
    expect(markers()).toEqual([`Marker ${POTHOLE.id}`, `Marker ${LAMP.id}`]);
  });

  // #360: opening the map reads the part on screen only, not the whole city first.
  it('reads nothing until the map reports its area, and then only that area', async () => {
    const requests: URLSearchParams[] = [];
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: mapApi([positions([POTHOLE])], requests),
    });

    expect(await screen.findByText('1 incident on the map')).toBeDefined();
    expect(requests).toHaveLength(1);
    expect(
      Object.fromEntries(
        Object.keys(FIRST_MAP_AREA).map((name) => [name, Number(requests[0]!.get(name))]),
      ),
    ).toEqual(FIRST_MAP_AREA);
  });

  // #360: with more incidents in the view than the map reads, it says so instead of sending a
  // request per hundred incidents of the whole city.
  it('stops at its limit of pages and says how many incidents it left out', async () => {
    const requests: URLSearchParams[] = [];
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: pagedMapApi((query) => {
        requests.push(query);
        return positionPage(query, [{ ...POTHOLE, id: `p${query.get('page')}` }], 1500, 15);
      }),
    });

    expect(
      await screen.findByText(
        `The map shows ${MAP_MAX_PAGES} of the 1500 incidents in this area. Zoom in or narrow the filters to see the rest.`,
      ),
    ).toBeDefined();
    expect(requests).toHaveLength(MAP_MAX_PAGES);
  });

  // #360: once the map has drawn, it asks for the part of the map on screen, and again after each
  // move.
  it('asks for the positions of the part of the map on screen', async () => {
    const user = userEvent.setup();
    const requests: URLSearchParams[] = [];
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: mapApi([positions([POTHOLE, LAMP]), positions([POTHOLE])], requests),
    });
    await screen.findByText('2 incidents on the map');

    await user.click(screen.getByRole('button', { name: 'Move to the centre' }));

    expect(await screen.findByText('1 incident on the map')).toBeDefined();
    const last = requests.at(-1)!;
    expect(last.get('minLatitude')).toBe('36.7');
    expect(last.get('minLongitude')).toBe('-4.44');
    expect(last.get('maxLatitude')).toBe('36.74');
    expect(last.get('maxLongitude')).toBe('-4.4');
  });

  // #360 with #384: the incidents of another part of the map are new to the screen, not new
  // reports. They are drawn at once; if they waited behind the notice, every move would empty the map.
  it('draws the incidents of the area it moves to, without the notice of new ones', async () => {
    const user = userEvent.setup();
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: pagedMapApi((query) =>
        json(
          200,
          onePage(
            query.get('minLatitude') === String(FIRST_MAP_AREA.minLatitude)
              ? [POTHOLE]
              : [POTHOLE, LAMP],
          ),
        ),
      ),
    });
    await screen.findByText('1 incident on the map');

    await user.click(screen.getByRole('button', { name: 'Move to the centre' }));

    expect(await screen.findByText('2 incidents on the map')).toBeDefined();
    expect(markers()).toEqual([`Marker ${POTHOLE.id}`, `Marker ${LAMP.id}`]);
    expect(screen.queryByText(/not on the map yet/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show on the map' })).toBeNull();
  });

  // #360: a page that fails in the middle of the read keeps what the map had and says so, and the
  // map can be read again at once.
  it('keeps the markers when a page fails in the middle, and reads them again on Try again', async () => {
    const user = userEvent.setup();
    let failSecondPage = false;
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: pagedMapApi((query) => {
        if (failSecondPage && query.get('page') === '1') {
          return json(422, { status: 422 });
        }
        return positionPage(query, [query.get('page') === '0' ? POTHOLE : LAMP], 2, 2);
      }),
    });
    await screen.findByText('2 incidents on the map');
    failSecondPage = true;

    await user.click(screen.getByRole('button', { name: 'Move to the centre' }));

    const warning = await screen.findByRole('alert');
    expect(warning.textContent).toContain('The map could not be refreshed');
    expect(markers()).toEqual([`Marker ${POTHOLE.id}`, `Marker ${LAMP.id}`]);

    failSecondPage = false;
    await user.click(within(warning).getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(markers()).toEqual([`Marker ${POTHOLE.id}`, `Marker ${LAMP.id}`]);
    // Try again went away with the warning: the focus is on the line that counts, not lost.
    expect(document.activeElement).toBe(screen.getByText('2 incidents on the map').parentElement);
  });

  // #360: on a wide screen the warning makes the map shorter, and the map reports the smaller area.
  // The warning stays while that area is read: if it went away, the map would grow back, report the
  // first area again and loop between the two.
  it('keeps the warning while the area it made smaller is read', async () => {
    const user = userEvent.setup();
    let server: 'up' | 'down' | 'slow' = 'up';
    let answerSlowRead: (() => void) | undefined;
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: pagedMapApi((query) => {
        if (server === 'down') {
          return json(503, { status: 503 });
        }
        if (server === 'slow') {
          return new Promise<Response>((resolve) => {
            answerSlowRead = () => resolve(positionPage(query, [POTHOLE], 1, 1));
          });
        }
        return positionPage(query, [query.get('page') === '0' ? POTHOLE : LAMP], 2, 2);
      }),
    });
    await screen.findByText('2 incidents on the map');
    server = 'down';
    await user.click(screen.getByRole('button', { name: 'Move to the centre' }));
    await screen.findByRole('alert');
    server = 'slow';

    await user.click(screen.getByRole('button', { name: 'Shrink the map' }));

    await waitFor(() => expect(answerSlowRead).toBeDefined());
    expect(screen.getByRole('alert').textContent).toContain('The map could not be refreshed');
    expect(markers()).toEqual([`Marker ${POTHOLE.id}`, `Marker ${LAMP.id}`]);

    answerSlowRead!();

    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(markers()).toEqual([`Marker ${POTHOLE.id}`]);
  });

  it('opens the summary of a marker, with Manage leading to its detail', async () => {
    const router = renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: mapApi([positions([POTHOLE])]),
    });

    await userEvent.click(await screen.findByRole('button', { name: `Marker ${POTHOLE.id}` }));

    const panel = await screen.findByRole('complementary', { name: POTHOLE_DETAIL.title });
    expect(within(panel).getByText('Pavement')).toBeDefined();
    expect(within(panel).getByText('High')).toBeDefined();
    await userEvent.click(
      within(panel).getByRole('link', { name: `Manage ${POTHOLE_DETAIL.title}` }),
    );
    expect(router.state.location.pathname).toBe(incidentPath(POTHOLE.id));
  });

  // #264: the detail opened from the map leads back to it, with the same filters and search.
  it.each(['MUNICIPAL_OPERATOR', 'TECHNICIAN'] as const)(
    'leads a %s from Manage back to the map with the same filters',
    async (role) => {
      const filtered = `${PATHS.map}?status=REPORTED&priority=HIGH&q=Larios`;
      const router = renderApp(filtered, { role, fetch: mapApi([positions([POTHOLE])]) });

      await userEvent.click(await screen.findByRole('button', { name: `Marker ${POTHOLE.id}` }));
      const panel = await screen.findByRole('complementary', { name: POTHOLE_DETAIL.title });
      await userEvent.click(
        within(panel).getByRole('link', { name: `Manage ${POTHOLE_DETAIL.title}` }),
      );
      expect(
        await screen.findByRole('heading', { level: 1, name: POTHOLE_DETAIL.title }),
      ).toBeDefined();

      await userEvent.click(screen.getByRole('link', { name: 'Back to the map' }));
      const { pathname, search } = router.state.location;
      expect(pathname + search).toBe(filtered);
      expect(await screen.findByRole('button', { name: `Marker ${POTHOLE.id}` })).toBeDefined();
    },
  );

  // Failure case 404: the incident left the user's scope (closed, or no longer assigned to a
  // technician) between a refresh of the map and the click on its marker.
  it('says the incident is no longer visible, and keeps the map, when its summary answers 404', async () => {
    renderApp(PATHS.map, {
      role: 'TECHNICIAN',
      fetch: fakeApi({
        'GET /incident-locations': positions([POTHOLE, LAMP]),
        [`GET /incidents/${POTHOLE.id}`]: () =>
          json(404, { status: 404, code: 'NOT_FOUND', title: 'Not Found' }),
        'GET /categories': () => json(200, []),
        'GET /departments': () => json(200, []),
        'GET /incident-statistics': statistics,
        'GET /incidents': latest,
      }),
    });

    await userEvent.click(await screen.findByRole('button', { name: `Marker ${POTHOLE.id}` }));

    const panel = await screen.findByRole('complementary', { name: 'Incident not found' });
    expect(within(panel).getByText('It does not exist, or you cannot see it.')).toBeDefined();
    expect(within(panel).queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(within(panel).queryByRole('link')).toBeNull();
    expect(markers()).toEqual([`Marker ${POTHOLE.id}`, `Marker ${LAMP.id}`]);
  });

  // T17
  it('reaches the summary and Manage with the keyboard alone, through the list', async () => {
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: mapApi([positions([POTHOLE, LAMP])]),
    });
    const list = await screen.findByText(/List of the incidents on the map/);
    list.focus();
    await userEvent.keyboard('{Enter}');

    const item = screen.getByRole('button', { name: /Reported\s*High priority/ });
    item.focus();
    await userEvent.keyboard('{Enter}');

    const heading = await screen.findByRole('heading', { level: 2, name: POTHOLE_DETAIL.title });
    await waitFor(() => expect(document.activeElement).toBe(heading));

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(document.activeElement).toBe(item);
  });

  it('opens from the menu of an operator on the incidents that can still change', async () => {
    const operator = renderApp(PATHS.home, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: fakeApi({
        'GET /incidents': () =>
          json(200, {
            content: [],
            page: { number: 0, size: 20, totalElements: 0, totalPages: 0 },
          }),
        'GET /incident-locations': positions([]),
        'GET /categories': () => json(200, []),
        'GET /departments': () => json(200, []),
        'GET /incident-statistics': statistics,
      }),
    });
    await userEvent.click(await screen.findByRole('link', { name: 'Map' }));
    expect(new URLSearchParams(operator.state.location.search).getAll('status')).toEqual([
      'REPORTED',
      'VALIDATED',
      'ASSIGNED',
      'IN_PROGRESS',
      'RESOLVED',
      'REOPENED',
    ]);
  });

  // #265
  it('narrows the map and its summary to several categories, and keeps them in the address', async () => {
    const parks = { id: 'c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f', name: 'Parks', description: null };
    const lighting = {
      id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
      name: 'Street lighting',
      description: null,
    };
    const requests: URLSearchParams[] = [];
    const statisticsRequests: URLSearchParams[] = [];
    const router = renderApp(`${PATHS.map}?status=REPORTED`, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: fakeApi({
        'GET /incident-locations': (request) => {
          requests.push(new URL(request.url).searchParams);
          return positions([POTHOLE])();
        },
        'GET /categories': () => json(200, [parks, lighting]),
        'GET /departments': () => json(200, []),
        'GET /incident-statistics': (request) => {
          statisticsRequests.push(new URL(request.url).searchParams);
          return statistics();
        },
        'GET /incidents': latest,
      }),
    });
    await screen.findByText('1 incident on the map');
    await userEvent.click(screen.getByRole('button', { name: /^Filters/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Category: All categories' }));

    const list = within(screen.getByRole('group', { name: 'Category' }));
    await userEvent.click(list.getByRole('checkbox', { name: 'Parks' }));
    await userEvent.click(list.getByRole('checkbox', { name: 'Street lighting' }));

    // The ids come in the same order whatever the order they were chosen in.
    const both = [lighting.id, parks.id];
    await waitFor(() => expect(requests.at(-1)?.getAll('categoryId')).toEqual(both));
    await waitFor(() => expect(statisticsRequests.at(-1)?.getAll('categoryId')).toEqual(both));
    expect(new URLSearchParams(router.state.location.search).getAll('categoryId')).toEqual(both);
  });

  describe('search (#266)', () => {
    it('searches the typed text on submit, on the map and on its summary', async () => {
      const requests: URLSearchParams[] = [];
      const statisticsRequests: URLSearchParams[] = [];
      const router = renderApp(PATHS.map, {
        role: 'MUNICIPAL_OPERATOR',
        fetch: fakeApi({
          'GET /incident-locations': (request) => {
            requests.push(new URL(request.url).searchParams);
            return positions([POTHOLE])();
          },
          'GET /categories': () => json(200, []),
          'GET /departments': () => json(200, []),
          'GET /incident-statistics': (request) => {
            statisticsRequests.push(new URL(request.url).searchParams);
            return statistics();
          },
          'GET /incidents': latest,
        }),
      });
      await screen.findByText('1 incident on the map');

      // Typing alone asks nothing: the search runs on submit.
      await userEvent.type(screen.getByRole('searchbox', { name: 'Search' }), '  Farola rota ');
      expect(requests.every((params) => !params.has('q'))).toBe(true);
      await userEvent.keyboard('{Enter}');

      await waitFor(() => expect(requests.at(-1)?.get('q')).toBe('Farola rota'));
      await waitFor(() => expect(statisticsRequests.at(-1)?.get('q')).toBe('Farola rota'));
      expect(new URLSearchParams(router.state.location.search).get('q')).toBe('Farola rota');
      // The folded filters name it, so nobody forgets the map is narrowed.
      expect(screen.getByText('Search: “Farola rota”')).toBeDefined();
    });

    it('keeps the search box at hand while the filters are folded', async () => {
      renderApp(`${PATHS.map}?q=farola`, {
        role: 'MUNICIPAL_OPERATOR',
        fetch: mapApi([positions([POTHOLE])]),
      });

      const box = await screen.findByRole('searchbox', { name: 'Search' });
      expect((box as HTMLInputElement).value).toBe('farola');
      expect(screen.getByRole('button', { name: 'Filters' }).getAttribute('aria-expanded')).toBe(
        'false',
      );
    });

    // #491: the search is not one of the filters of the bar, so it is not counted with them.
    it('counts only the filters of the bar on the Filters button', async () => {
      renderApp(`${PATHS.map}?q=farola&status=REPORTED`, {
        role: 'MUNICIPAL_OPERATOR',
        fetch: mapApi([positions([POTHOLE])]),
      });

      expect(await screen.findByRole('button', { name: 'Filters (1)' })).toBeDefined();
      // The folded summary still names the search.
      expect(screen.getByText(/Search: “farola”/)).toBeDefined();
    });

    it('names the search in the empty state, with the filters when there are some', async () => {
      const router = renderApp(`${PATHS.map}?q=nothing`, {
        role: 'MUNICIPAL_OPERATOR',
        fetch: mapApi([positions([])]),
      });

      const message = await screen.findByText(
        'No incidents in this part of the map match “nothing”.',
      );
      expect(
        within(message.parentElement!).getByText(
          'Change the search or the filters, or clear them to see every incident you can see.',
        ),
      ).toBeDefined();

      await userEvent.click(screen.getByRole('button', { name: 'Filters' }));
      await userEvent.click(screen.getByRole('checkbox', { name: 'Reported' }));

      expect(router.state.location.search).toBe('?status=REPORTED&q=nothing');
      expect(
        await screen.findByText(
          'No incidents in this part of the map match “nothing” and these filters.',
        ),
      ).toBeDefined();
    });

    it('names the search landmark', async () => {
      renderApp(PATHS.map, {
        role: 'MUNICIPAL_OPERATOR',
        fetch: mapApi([positions([POTHOLE])]),
      });

      expect(await screen.findByRole('search', { name: 'Search incidents' })).toBeDefined();
    });

    // #491: the text of a search that was not sent is the user's work, not a filter to clear.
    it('keeps a text that was not searched when the last filter is unticked', async () => {
      renderApp(`${PATHS.map}?status=REPORTED`, {
        role: 'MUNICIPAL_OPERATOR',
        fetch: mapApi([positions([POTHOLE])]),
      });
      await userEvent.click(await screen.findByRole('button', { name: 'Filters (1)' }));
      await userEvent.type(screen.getByRole('searchbox', { name: 'Search' }), 'farola');

      await userEvent.click(screen.getByRole('checkbox', { name: 'Reported' }));

      expect((screen.getByRole('searchbox', { name: 'Search' }) as HTMLInputElement).value).toBe(
        'farola',
      );
    });

    it('does not send a text that is too short, and says why', async () => {
      const requests: URLSearchParams[] = [];
      renderApp(PATHS.map, {
        role: 'MUNICIPAL_OPERATOR',
        fetch: mapApi([positions([POTHOLE])], requests),
      });
      await screen.findByText('1 incident on the map');
      const box = screen.getByRole('searchbox', { name: 'Search' });

      await userEvent.type(box, 'ab');
      await userEvent.click(screen.getByRole('button', { name: 'Search' }));

      expect(box.getAttribute('aria-invalid')).toBe('true');
      // Announced, since the focus is on the button, and linked to the box for later.
      const reason = screen.getByRole('alert');
      expect(reason.textContent).toBe('Type at least 3 characters.');
      expect(reason.id).toBe(box.getAttribute('aria-describedby'));
      expect(requests.every((params) => !params.has('q'))).toBe(true);

      // Fixing the text clears the message once it is searched.
      await userEvent.type(box, 'c{Enter}');
      await waitFor(() => expect(requests.at(-1)?.get('q')).toBe('abc'));
      expect(box.getAttribute('aria-invalid')).toBeNull();
      expect(screen.queryByText('Type at least 3 characters.')).toBeNull();
    });

    it('removes the search when the box is emptied and submitted', async () => {
      const requests: URLSearchParams[] = [];
      renderApp(`${PATHS.map}?q=farola`, {
        role: 'MUNICIPAL_OPERATOR',
        fetch: mapApi([positions([POTHOLE])], requests),
      });
      const box = await screen.findByRole('searchbox', { name: 'Search' });

      await userEvent.clear(box);
      await userEvent.keyboard('{Enter}');

      await waitFor(() => expect(requests.at(-1)?.has('q')).toBe(false));
    });

    // Escape and the ✕ of a search box empty it without a submit.
    it('stops searching when the box is emptied without a submit, keeping the focus', async () => {
      const requests: URLSearchParams[] = [];
      const router = renderApp(`${PATHS.map}?q=farola`, {
        role: 'MUNICIPAL_OPERATOR',
        fetch: mapApi([positions([POTHOLE])], requests),
      });
      const box = await screen.findByRole('searchbox', { name: 'Search' });

      await userEvent.clear(box);

      await waitFor(() => expect(requests.at(-1)?.has('q')).toBe(false));
      expect(new URLSearchParams(router.state.location.search).has('q')).toBe(false);
      expect(document.activeElement).toBe(box);
    });

    it('offers to clear a search that finds nothing, and clears the box too', async () => {
      renderApp(`${PATHS.map}?q=nothing`, {
        role: 'MUNICIPAL_OPERATOR',
        fetch: mapApi([positions([])]),
      });

      const message = await screen.findByText(
        'No incidents in this part of the map match “nothing”.',
      );
      await userEvent.click(
        within(message.parentElement!).getByRole('button', { name: 'Clear filters' }),
      );

      expect(
        await screen.findByText('There are no incidents in this part of the map.'),
      ).toBeDefined();
      expect((screen.getByRole('searchbox', { name: 'Search' }) as HTMLInputElement).value).toBe(
        '',
      );
    });

    it('also clears a text that was never searched, and its message', async () => {
      renderApp(`${PATHS.map}?status=REPORTED`, {
        role: 'MUNICIPAL_OPERATOR',
        fetch: mapApi([positions([POTHOLE])]),
      });
      const box = await screen.findByRole('searchbox', { name: 'Search' });
      await userEvent.type(box, 'ab{Enter}');
      expect(screen.getByRole('alert').textContent).toBe('Type at least 3 characters.');

      await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));

      const cleared = screen.getByRole('searchbox', { name: 'Search' }) as HTMLInputElement;
      expect(cleared.value).toBe('');
      expect(screen.queryByText('Type at least 3 characters.')).toBeNull();
    });

    it('clears it too from the Clear filters of the open filter bar', async () => {
      renderApp(`${PATHS.map}?status=REPORTED`, {
        role: 'MUNICIPAL_OPERATOR',
        fetch: mapApi([positions([POTHOLE])]),
      });
      const box = await screen.findByRole('searchbox', { name: 'Search' });
      await userEvent.type(box, 'ab{Enter}');
      await userEvent.click(screen.getByRole('button', { name: 'Filters (1)' }));

      // With the bar open, its own button is the only Clear filters.
      await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));

      const cleared = screen.getByRole('searchbox', { name: 'Search' }) as HTMLInputElement;
      expect(cleared.value).toBe('');
      expect(screen.queryByText('Type at least 3 characters.')).toBeNull();
    });

    // A search is typed for the moment; the filters a list remembers (#263) never hold it.
    it('is not remembered with the filters of the map', async () => {
      const router = renderApp(`${PATHS.map}?priority=HIGH&q=farola`, {
        role: 'MUNICIPAL_OPERATOR',
        fetch: mapApi([positions([])]),
      });
      await screen.findByText(
        'No incidents in this part of the map match “farola” and these filters.',
      );

      await act(() => router.navigate('/elsewhere'));
      await userEvent.click(screen.getByRole('link', { name: 'Map' }));

      await screen.findByText('No incidents in this part of the map match these filters.');
      expect(router.state.location.search).toBe('?priority=HIGH');
    });
  });

  // #263, AC1
  it('reopens from the menu with the filters last used on it, also none', async () => {
    const router = renderApp(`${PATHS.map}?status=CLOSED&priority=HIGH`, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: mapApi([positions([])]),
    });
    await screen.findByText('No incidents in this part of the map match these filters.');

    await act(() => router.navigate('/elsewhere'));
    await userEvent.click(screen.getByRole('link', { name: 'Map' }));
    await screen.findByText('No incidents in this part of the map match these filters.');
    expect(router.state.location.search).toBe('?status=CLOSED&priority=HIGH');

    await userEvent.click(screen.getAllByRole('button', { name: 'Clear filters' })[0]!);
    await act(() => router.navigate('/elsewhere'));
    await userEvent.click(screen.getByRole('link', { name: 'Map' }));
    await screen.findByRole('region', { name: 'Map stand-in' });
    expect(router.state.location.search).toBe('');
  });

  // #263, AC2
  it('gives another user of the browser their own filters, or the defaults', async () => {
    const first = renderApp(`${PATHS.map}?priority=HIGH`, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: mapApi([positions([])]),
    });
    await screen.findByText('No incidents in this part of the map match these filters.');
    await act(() => first.navigate('/elsewhere'));
    cleanup();

    const second = renderApp('/elsewhere', {
      role: 'MUNICIPAL_OPERATOR',
      userId: 'user-2',
      fetch: mapApi([positions([])]),
    });
    await userEvent.click(screen.getByRole('link', { name: 'Map' }));

    await screen.findByRole('region', { name: 'Map stand-in' });
    expect(new URLSearchParams(second.state.location.search).has('priority')).toBe(false);
    expect(new URLSearchParams(second.state.location.search).getAll('status')).toContain(
      'REPORTED',
    );
  });
});

/**
 * #361: the map reads every page of a large view (T4), and a page that fails with a 5xx keeps what
 * the map had and says so (T8). The fake API answers each page as the API would, from the `page`
 * and `size` the map asks for.
 */
describe('the map over many pages (#360, test #361)', () => {
  /** `count` positions, each with its own id. */
  function manyPositions(count: number): IncidentPosition[] {
    return Array.from({ length: count }, (_, index) => ({ ...POTHOLE, id: `incident-${index}` }));
  }

  /** The page of `all` that `query` asks for, with the metadata of the contract. */
  function pageOf(all: IncidentPosition[], query: URLSearchParams) {
    const page = Number(query.get('page'));
    const size = Number(query.get('size'));
    return json(200, {
      content: all.slice(page * size, (page + 1) * size),
      page: {
        number: page,
        size,
        totalElements: all.length,
        totalPages: Math.ceil(all.length / size),
      },
    });
  }

  // T4: 250 incidents in three pages, every one drawn.
  it('T4 draws every one of 250 incidents read in three pages', async () => {
    const all = manyPositions(250);
    const pages: (string | null)[] = [];
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: pagedMapApi((query) => {
        pages.push(query.get('page'));
        return pageOf(all, query);
      }),
    });

    expect(await screen.findByText('250 incidents on the map')).toBeDefined();
    expect(markers()).toEqual(all.map((position) => `Marker ${position.id}`));
    expect(pages).toEqual(['0', '1', '2']);
    expect(screen.queryByText(/Zoom in or narrow the filters/)).toBeNull();
  });

  // T8: once the map has drawn, the second page of a new read answers 500, also on its retries:
  // the map says so and keeps every marker it had; Try again reads them again.
  it('T8 keeps its markers and says so when the second page answers 500', async () => {
    const user = userEvent.setup();
    const all = manyPositions(150);
    let secondPageFails = false;
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: pagedMapApi((query) =>
        secondPageFails && query.get('page') === '1'
          ? json(500, { status: 500, title: 'Internal Server Error' })
          : pageOf(all, query),
      ),
    });
    await screen.findByText('150 incidents on the map');
    secondPageFails = true;

    await user.click(screen.getByRole('button', { name: 'Move to the centre' }));

    const warning = await screen.findByRole('alert');
    expect(warning.textContent).toContain('The map could not be refreshed');
    expect(markers()).toHaveLength(150);
    expect(screen.getByText('150 incidents on the map')).toBeDefined();

    secondPageFails = false;
    await user.click(within(warning).getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(markers()).toHaveLength(150);
  });

  // T8: on the first read, the second page answers 500: the map says so with Try again, and
  // shows the incidents once the read works.
  it('T8 says so when the second page of the first read answers 500, and recovers', async () => {
    const user = userEvent.setup();
    const all = manyPositions(150);
    let secondPageFails = true;
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: pagedMapApi((query) =>
        secondPageFails && query.get('page') === '1'
          ? json(500, { status: 500, title: 'Internal Server Error' })
          : pageOf(all, query),
      ),
    });

    const warning = await screen.findByRole('alert');
    expect(screen.queryByText('150 incidents on the map')).toBeNull();

    secondPageFails = false;
    await user.click(within(warning).getByRole('button', { name: /Try again/ }));

    expect(await screen.findByText('150 incidents on the map')).toBeDefined();
    expect(markers()).toHaveLength(150);
  });
});
