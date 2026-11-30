import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { components } from '@urbanpulse/api-client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MAP_MAX_PAGES, MAP_REFRESH_INTERVAL_MS } from '../incidents/incident-queries';
import { incidentPath, PATHS } from '../routing/access';
import { fakeApi, json, onePage, renderApp } from '../test-utils';
import type { IncidentMapProps } from './IncidentMap';

type IncidentPosition = components['schemas']['IncidentPosition'];
type Incident = components['schemas']['IncidentResponse'];

// MapLibre draws with WebGL, which jsdom does not have. The real map is checked by hand (#76 T1,
// T3, T12, T13); here a stand-in shows its markers as buttons, so a click selects as on the map,
// each with the icon it would draw (#267).
vi.mock('./IncidentMap', async () => {
  const { iconKeyOf } = await import('./category-icons');
  return {
    IncidentMap: ({ positions, categories, onSelect, onAreaChange }: IncidentMapProps) => (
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
    ),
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
function mapApi(answers: Answer[], requests: URLSearchParams[] = [], categories: unknown[] = []) {
  let call = 0;
  return fakeApi({
    ...otherAnswers(categories),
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
    ...otherAnswers([]),
    'GET /incident-locations': (request) => locations(new URL(request.url).searchParams),
  });
}

/** What the screen reads besides the positions. */
function otherAnswers(categories: unknown[]) {
  return {
    [`GET /incidents/${POTHOLE.id}`]: () => json(200, POTHOLE_DETAIL),
    'GET /categories': () => json(200, categories),
    'GET /departments': () => json(200, []),
    'GET /incident-statistics': statistics,
    'GET /incidents': latest,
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

  // T10
  it('shows an empty map with a message and a way to clear the filters, not an error', async () => {
    renderApp(`${PATHS.map}?status=CLOSED`, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: mapApi([positions([])]),
    });

    const message = await screen.findByText('No incidents match these filters.');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('region', { name: 'Map stand-in' })).toBeDefined();

    // The button next to the message, besides the one next to the folded filters.
    await userEvent.click(
      within(message.parentElement!).getByRole('button', { name: 'Clear filters' }),
    );
    expect(await screen.findByText('There are no incidents to show.')).toBeDefined();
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
    expect(warning.textContent).toContain('The incidents of the map could not be refreshed');
    expect(within(warning).getByRole('button', { name: 'Try again' })).toBeDefined();
    expect(markers()).toEqual([`Marker ${POTHOLE.id}`]);

    await vi.advanceTimersByTimeAsync(MAP_REFRESH_INTERVAL_MS);
    expect(await screen.findByText('2 incidents on the map')).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  // T14: a new incident appears without reloading the page.
  it('reads the positions again on its own', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderApp(PATHS.map, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: mapApi([positions([POTHOLE]), positions([POTHOLE, LAMP])]),
    });
    await screen.findByText('1 incident on the map');

    await vi.advanceTimersByTimeAsync(MAP_REFRESH_INTERVAL_MS);

    expect(await screen.findByText('2 incidents on the map')).toBeDefined();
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
    expect(warning.textContent).toContain('The incidents of the map could not be refreshed');
    expect(markers()).toEqual([`Marker ${POTHOLE.id}`, `Marker ${LAMP.id}`]);

    failSecondPage = false;
    await user.click(within(warning).getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(markers()).toEqual([`Marker ${POTHOLE.id}`, `Marker ${LAMP.id}`]);
    // Try again went away with the warning: the focus is on the heading, not lost.
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'Map' }));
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
    expect(screen.getByRole('alert').textContent).toContain(
      'The incidents of the map could not be refreshed',
    );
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
      expect(
        screen.getByRole('button', { name: 'Filters (1)' }).getAttribute('aria-expanded'),
      ).toBe('false');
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

      const message = await screen.findByText('No incidents match these filters.');
      await userEvent.click(
        within(message.parentElement!).getByRole('button', { name: 'Clear filters' }),
      );

      expect(await screen.findByText('There are no incidents to show.')).toBeDefined();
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
      await screen.findByText('No incidents match these filters.');

      await act(() => router.navigate('/elsewhere'));
      await userEvent.click(screen.getByRole('link', { name: 'Map' }));

      await screen.findByText('No incidents match these filters.');
      expect(router.state.location.search).toBe('?priority=HIGH');
    });
  });

  // #263, AC1
  it('reopens from the menu with the filters last used on it, also none', async () => {
    const router = renderApp(`${PATHS.map}?status=CLOSED&priority=HIGH`, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: mapApi([positions([])]),
    });
    await screen.findByText('No incidents match these filters.');

    await act(() => router.navigate('/elsewhere'));
    await userEvent.click(screen.getByRole('link', { name: 'Map' }));
    await screen.findByText('No incidents match these filters.');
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
    await screen.findByText('No incidents match these filters.');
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
    expect(warning.textContent).toContain('The incidents of the map could not be refreshed');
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
