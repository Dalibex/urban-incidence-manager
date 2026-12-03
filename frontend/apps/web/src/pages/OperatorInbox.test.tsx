import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { components } from '@urbanpulse/api-client';
import { describe, expect, it, vi } from 'vitest';

import { PATHS } from '../routing/access';
import { fakeApi, json, onePage, renderApp } from '../test-utils';

type IncidentSummary = components['schemas']['IncidentSummaryResponse'];
type Incident = components['schemas']['IncidentResponse'];
type StatusChange = components['schemas']['StatusChangeResponse'];

/**
 * Acceptance tests of #69 for the operator inbox (#46). They go through the real route table with
 * a fake API, so they only rely on what the contract and the issue fix: the columns, the link of
 * each row to its detail, and "not available" for missing values. The screens decide everything else.
 */

const DEFAULT_PAGE_SIZE = 20;
const TOTAL_INCIDENTS = 25;
const DEFAULT_SORT = 'reportedAt,desc';

const STREETLIGHT_ID = '3f1c2a9e-7b4d-4c1a-9e2f-5d6b7a8c9d0e';
const OPERATOR = { id: '7c2e4b1a-9d3f-4e8a-b6c5-1f0a2d3e4b5c', name: 'Lucía Martín' } as const;
const CITIZEN = { id: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', name: 'Pedro Ruiz' } as const;

/** Incidents newest first, as the API orders them by default. */
const INCIDENTS: IncidentSummary[] = Array.from({ length: TOTAL_INCIDENTS }, (_, index) => {
  const number = String(index + 1).padStart(2, '0');
  const reportedAt = new Date(Date.UTC(2026, 9, 31, 23, 0) - index * 3_600_000).toISOString();
  return {
    id: `d1000000-0000-4000-8000-0000000000${number}`,
    title: `Incident ${number}`,
    status: 'REPORTED',
    priority: null,
    category: null,
    reportedAt,
    updatedAt: reportedAt,
  };
});

const STREETLIGHT_SUMMARY: IncidentSummary = {
  id: STREETLIGHT_ID,
  title: 'Street light off',
  status: 'VALIDATED',
  priority: 'HIGH',
  category: { id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', name: 'Street lighting' },
  reportedAt: '2026-11-02T09:58:31Z',
  updatedAt: '2026-11-02T10:20:00Z',
};

const STREETLIGHT: Incident = {
  ...STREETLIGHT_SUMMARY,
  description: 'The street light in front of number 12 has been off for three days.',
  location: {
    latitude: 36.7213,
    longitude: -4.4214,
    accuracy: 12.5,
    address: 'Calle Larios 12',
    addressStatus: 'AVAILABLE' as const,
    addressSource: {
      name: 'OpenStreetMap',
      attribution: '© OpenStreetMap contributors',
      url: 'https://www.openstreetmap.org/copyright',
    },
    neighborhood: 'Centro Histórico',
    district: 'Centro',
    districtStatus: 'AVAILABLE',
    districtSource: {
      name: 'Open Data Málaga',
      attribution: 'Ayuntamiento de Málaga, datosabiertos.malaga.eu',
      url: 'https://datosabiertos.malaga.eu/',
    },
  },
  closedAt: null,
  mergedIntoId: null,
  version: 2,
};

const STREETLIGHT_HISTORY: StatusChange[] = [
  {
    id: '5e6f7a8b-9c0d-4e1f-a2b3-c4d5e6f7a8b1',
    instant: '2026-11-02T09:58:31Z',
    previousStatus: null,
    newStatus: 'REPORTED',
    reason: null,
    actor: { ...CITIZEN, role: 'CITIZEN' },
    visibleToCitizen: true,
  },
  {
    id: '5e6f7a8b-9c0d-4e1f-a2b3-c4d5e6f7a8b2',
    instant: '2026-11-02T10:05:00Z',
    previousStatus: 'REPORTED',
    newStatus: 'REPORTED',
    reason: 'Checked with the lighting team: the whole street is affected.',
    actor: { ...OPERATOR, role: 'MUNICIPAL_OPERATOR' },
    visibleToCitizen: false,
  },
  {
    id: '5e6f7a8b-9c0d-4e1f-a2b3-c4d5e6f7a8b3',
    instant: '2026-11-02T10:20:00Z',
    previousStatus: 'REPORTED',
    newStatus: 'VALIDATED',
    reason: null,
    actor: { ...OPERATOR, role: 'MUNICIPAL_OPERATOR' },
    visibleToCitizen: true,
  },
];

/** Answers `GET /incidents` by slicing `incidents` with the page and size the client asks for. */
function pagedIncidents(incidents: IncidentSummary[], requests: URLSearchParams[]) {
  return (request: Request) => {
    const query = new URL(request.url).searchParams;
    requests.push(query);
    const page = Number(query.get('page') ?? 0);
    const size = Number(query.get('size') ?? DEFAULT_PAGE_SIZE);
    return json(200, {
      content: incidents.slice(page * size, (page + 1) * size),
      page: {
        number: page,
        size,
        totalElements: incidents.length,
        totalPages: Math.ceil(incidents.length / size),
      },
    });
  };
}

function inboxApi(incident: Incident, history: StatusChange[]) {
  const summary: IncidentSummary = {
    id: incident.id,
    title: incident.title,
    status: incident.status,
    priority: incident.priority,
    category: incident.category,
    address: incident.location.address,
    addressStatus: incident.location.addressStatus,
    reportedAt: incident.reportedAt,
    updatedAt: incident.updatedAt,
  };
  return fakeApi({
    'GET /incidents': pagedIncidents([summary], []),
    [`GET /incidents/${incident.id}`]: () => json(200, incident),
    [`GET /incidents/${incident.id}/status-changes`]: () => json(200, onePage(history)),
    [`GET /incidents/${incident.id}/classification-changes`]: () =>
      json(200, { content: [], page: { number: 0, size: 100, totalElements: 0, totalPages: 0 } }),
    [`GET /incidents/${incident.id}/comments`]: () =>
      json(200, { content: [], page: { number: 0, size: 100, totalElements: 0, totalPages: 0 } }),
    [`GET /incidents/${incident.id}/attachments`]: () => json(200, []),
    // The weather of the Context section (#308); these tests do not look at it.
    [`GET /incidents/${incident.id}/urban-context`]: () =>
      json(200, { status: 'UNAVAILABLE', capturedAt: null, weather: null }),
  });
}

/** A control can be a link or a button; the test only cares about its accessible name. */
function control(container: HTMLElement, name: RegExp): HTMLElement | null {
  const scope = within(container);
  return scope.queryByRole('link', { name }) ?? scope.queryByRole('button', { name });
}

function isUsable(element: HTMLElement | null): element is HTMLElement {
  return element !== null && !element.hasAttribute('disabled') && element.ariaDisabled !== 'true';
}

/** Titles of the data rows of the list, in the order they are shown. */
async function shownTitles(expectedFirst: string): Promise<string[]> {
  const table = await screen.findByRole('table');
  await within(table).findByText(expectedFirst);
  const [, ...rows] = within(table).getAllByRole('row');
  return rows.map((row) => {
    const title = INCIDENTS.find(({ title }) => within(row).queryByText(title));
    expect(title, `row without a known title: ${row.textContent}`).toBeDefined();
    return title!.title;
  });
}

/** The title of a row is its link to the detail (#382). */
async function openDetail(title: string) {
  await userEvent.click(await screen.findByRole('link', { name: title }));
}

describe('operator inbox', () => {
  // #69, T4: the list goes page by page in the API's order, with no row repeated or skipped.
  it('pages through every incident newest first without repeating rows', async () => {
    const requests: URLSearchParams[] = [];
    const fetch = fakeApi({ 'GET /incidents': pagedIncidents(INCIDENTS, requests) });
    renderApp(PATHS.inbox, { role: 'MUNICIPAL_OPERATOR', fetch });

    const seen = await shownTitles(INCIDENTS[0]!.title);
    let next = control(document.body, /next/i);
    while (isUsable(next)) {
      const firstOfNextPage = INCIDENTS[seen.length]!.title;
      await userEvent.click(next);
      seen.push(...(await shownTitles(firstOfNextPage)));
      next = control(document.body, /next/i);
    }

    expect(seen).toEqual(INCIDENTS.map(({ title }) => title));
    expect(requests.length).toBeGreaterThan(1);
    // Stable ordering: every page asks for the same order (newest first) and the same size.
    for (const query of requests) {
      expect(query.get('sort') ?? DEFAULT_SORT).toBe(DEFAULT_SORT);
      expect(query.get('size')).toBe(requests[0]!.get('size'));
    }
    expect(requests.map((query) => Number(query.get('page') ?? 0))).toEqual(
      requests.map((_, page) => page),
    );
  });

  it('goes back to the previous page', async () => {
    const requests: URLSearchParams[] = [];
    const fetch = fakeApi({ 'GET /incidents': pagedIncidents(INCIDENTS, requests) });
    renderApp(PATHS.inbox, { role: 'MUNICIPAL_OPERATOR', fetch });
    const firstPage = await shownTitles(INCIDENTS[0]!.title);

    await userEvent.click(control(document.body, /next/i)!);
    await shownTitles(INCIDENTS[firstPage.length]!.title);
    await userEvent.click(control(document.body, /previous|prev/i)!);

    expect(await shownTitles(INCIDENTS[0]!.title)).toEqual(firstPage);
  });

  it('shows the date, title, category, status and priority of each incident', async () => {
    renderApp(PATHS.inbox, { role: 'MUNICIPAL_OPERATOR', fetch: inboxApi(STREETLIGHT, []) });

    const table = await screen.findByRole('table');
    for (const column of [/date|reported/i, /title/i, /category/i, /status/i, /priority/i]) {
      expect(within(table).getByRole('columnheader', { name: column })).toBeDefined();
    }
    const row = (await within(table).findByText('Street light off')).closest('tr')!;
    expect(within(row).getByText('Street lighting')).toBeDefined();
    expect(within(row).getByText(/validated/i)).toBeDefined();
    expect(within(row).getByText(/high/i)).toBeDefined();
  });

  // #69, T5: the row opens the detail with the report data and the whole history.
  it('opens the detail with the report data and the full history, internal entries included', async () => {
    renderApp(PATHS.inbox, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: inboxApi(STREETLIGHT, STREETLIGHT_HISTORY),
    });

    await openDetail('Street light off');

    expect(await screen.findByRole('heading', { name: 'Street light off' })).toBeDefined();
    expect(screen.getByText(STREETLIGHT.description)).toBeDefined();
    expect(screen.getAllByText('Street lighting').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/high/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/36\.7213/)).toBeDefined();
    expect(screen.getByText(/-4\.4214/)).toBeDefined();
    expect(screen.getByText(/12\.5/)).toBeDefined();
    expect(screen.getByText(/Calle Larios 12/)).toBeDefined();
    expect(screen.getByText(/Centro Histórico/)).toBeDefined();
    // The internal entry (visibleToCitizen: false) and who made each change are shown to staff.
    expect(screen.getByText(STREETLIGHT_HISTORY[1]!.reason!)).toBeDefined();
    expect(screen.getAllByText(OPERATOR.name).length).toBeGreaterThan(0);
    expect(screen.getAllByText(CITIZEN.name).length).toBeGreaterThan(0);
  });

  // #378, T4: the list and the detail show the address resolved from the position, the detail
  // with the attribution OpenStreetMap asks for.
  it('shows the address in the list and in the detail, with its source', async () => {
    renderApp(PATHS.inbox, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: inboxApi(STREETLIGHT, STREETLIGHT_HISTORY),
    });

    const table = await screen.findByRole('table');
    expect(within(table).getByRole('columnheader', { name: /address/i })).toBeDefined();
    const row = (await within(table).findByText('Street light off')).closest('tr')!;
    expect(within(row).getByText('Calle Larios 12')).toBeDefined();

    await openDetail('Street light off');

    const location = await screen.findByRole('region', { name: 'Location' });
    expect(within(location).getByText('Calle Larios 12')).toBeDefined();
    const source = within(location).getByRole('link', { name: /OpenStreetMap contributors/ });
    expect(source.getAttribute('href')).toBe('https://www.openstreetmap.org/copyright');
    expect(source.getAttribute('target')).toBe('_blank');
  });

  // #59: the detail shows the district and neighbourhood with the attribution the Málaga open data
  // asks for, and no attribution while there is no district.
  it.each([
    ['AVAILABLE', true],
    ['PENDING', false],
    ['OUTSIDE_AREA', false],
  ] as const)(
    'credits the source of the district only when it is there (%s)',
    async (districtStatus, credited) => {
      const incident: Incident =
        districtStatus === 'AVAILABLE'
          ? STREETLIGHT
          : {
              ...STREETLIGHT,
              location: {
                ...STREETLIGHT.location,
                neighborhood: null,
                district: null,
                districtStatus,
                districtSource: null,
              },
            };
      renderApp(PATHS.inbox, {
        role: 'MUNICIPAL_OPERATOR',
        fetch: inboxApi(incident, STREETLIGHT_HISTORY),
      });

      await openDetail('Street light off');

      const location = within(await screen.findByRole('region', { name: 'Location' }));
      const source = location.queryByRole('link', { name: /datosabiertos\.malaga\.eu/ });
      if (credited) {
        expect(location.getByText('Centro')).toBeDefined();
        expect(source?.getAttribute('href')).toBe('https://datosabiertos.malaga.eu/');
        expect(source?.getAttribute('target')).toBe('_blank');
      } else {
        expect(source).toBeNull();
      }
    },
  );

  // #378, T4: without an address the screens say why, in the list and in the detail, and never
  // show a source.
  it.each([
    ['PENDING', 'Looking up the address…'],
    ['OUTSIDE_AREA', 'No address: the position is outside Málaga'],
    ['UNAVAILABLE', 'Not available'],
  ] as const)('says why there is no address when it is %s', async (addressStatus, text) => {
    const withoutAddress: Incident = {
      ...STREETLIGHT,
      location: { ...STREETLIGHT.location, address: null, addressStatus, addressSource: null },
    };
    renderApp(PATHS.inbox, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: inboxApi(withoutAddress, STREETLIGHT_HISTORY),
    });

    const row = (await screen.findByText('Street light off')).closest('tr')!;
    expect(within(row).getByText(text)).toBeDefined();

    await openDetail('Street light off');

    const location = await screen.findByRole('region', { name: 'Location' });
    expect(within(location).getAllByText(text).length).toBeGreaterThan(0);
    expect(within(location).queryByRole('link', { name: /OpenStreetMap/ })).toBeNull();
    expect(within(location).queryByText('Calle Larios 12')).toBeNull();
  });

  // #382: the count says what the list holds, and the focus stays on the button that turned the page.
  it('counts the incidents and keeps the focus on Next page at the last page', async () => {
    const fetch = fakeApi({ 'GET /incidents': pagedIncidents(INCIDENTS, []) });
    renderApp(PATHS.inbox, { role: 'MUNICIPAL_OPERATOR', fetch });

    const count = await screen.findByText('25 incidents, page 1 of 2');
    expect(count.getAttribute('role')).toBe('status');
    const next = screen.getByRole('button', { name: 'Next page' });
    next.focus();
    await userEvent.keyboard('{Enter}');

    expect(await screen.findByText('25 incidents, page 2 of 2')).toBe(count);
    expect(next.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(next);
  });

  it('opens the detail with Enter on the title of a row', async () => {
    const router = renderApp(PATHS.inbox, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: inboxApi(STREETLIGHT, STREETLIGHT_HISTORY),
    });

    (await screen.findByRole('link', { name: 'Street light off' })).focus();
    await userEvent.keyboard('{Enter}');

    expect(await screen.findByRole('heading', { name: 'Street light off' })).toBeDefined();
    expect(router.state.location.pathname).toContain(STREETLIGHT_ID);
    // The same return state as before (#263): the detail leads back to the inbox.
    expect(router.state.location.state).toEqual({ from: 'inbox', search: '' });
  });

  describe('a click on the row (#382)', () => {
    async function categoryCell(): Promise<HTMLElement> {
      const row = (await screen.findByRole('link', { name: 'Street light off' })).closest('tr')!;
      return within(row).getByText('Street lighting');
    }

    it('opens the detail from any cell, but not while text is selected', async () => {
      const router = renderApp(PATHS.inbox, {
        role: 'MUNICIPAL_OPERATOR',
        fetch: inboxApi(STREETLIGHT, STREETLIGHT_HISTORY),
      });
      const cell = await categoryCell();
      const inboxPath = router.state.location.pathname;

      const selection = vi.spyOn(window, 'getSelection').mockReturnValue({
        toString: () => 'Street',
      } as Selection);
      await userEvent.click(cell);
      expect(router.state.location.pathname).toBe(inboxPath);
      selection.mockRestore();

      await userEvent.click(cell);
      expect(await screen.findByRole('heading', { name: 'Street light off' })).toBeDefined();
      expect(router.state.location.state).toEqual({ from: 'inbox', search: '' });
    });

    it.each([
      ['Ctrl', 'Control'],
      ['Meta', 'Meta'],
      ['Shift', 'Shift'],
      ['Alt', 'Alt'],
    ])('does not open the detail on a %s-click', async (_name, key) => {
      const router = renderApp(PATHS.inbox, {
        role: 'MUNICIPAL_OPERATOR',
        fetch: inboxApi(STREETLIGHT, STREETLIGHT_HISTORY),
      });
      const cell = await categoryCell();
      const inboxPath = router.state.location.pathname;

      // One user-event instance, so the held key is still down when the click happens.
      const user = userEvent.setup();
      await user.keyboard(`{${key}>}`);
      await user.click(cell);
      await user.keyboard(`{/${key}}`);

      expect(router.state.location.pathname).toBe(inboxPath);
    });

    it('does not open the detail on a right-click', async () => {
      const router = renderApp(PATHS.inbox, {
        role: 'MUNICIPAL_OPERATOR',
        fetch: inboxApi(STREETLIGHT, STREETLIGHT_HISTORY),
      });
      const cell = await categoryCell();
      const inboxPath = router.state.location.pathname;

      await userEvent.pointer({ keys: '[MouseRight]', target: cell });

      expect(router.state.location.pathname).toBe(inboxPath);
    });

    it('navigates once when the title link itself is clicked', async () => {
      const router = renderApp(PATHS.inbox, {
        role: 'MUNICIPAL_OPERATOR',
        fetch: inboxApi(STREETLIGHT, STREETLIGHT_HISTORY),
      });
      await screen.findByRole('link', { name: 'Street light off' });
      const inboxPath = router.state.location.pathname;

      await openDetail('Street light off');

      expect(await screen.findAllByRole('heading', { name: 'Street light off' })).toHaveLength(1);
      expect(router.state.location.pathname).toContain(STREETLIGHT_ID);
      // One entry was added: going back leads to the inbox, not to a second copy of the detail.
      await act(() => router.navigate(-1));
      expect(router.state.location.pathname).toBe(inboxPath);
    });
  });

  // #69, T6: an unknown place is "not available", never empty, "null" or a made-up value.
  it('shows missing accuracy, address, neighbourhood and district as not available', async () => {
    const unlocated: Incident = {
      ...STREETLIGHT,
      category: null,
      location: {
        latitude: 36.7213,
        longitude: -4.4214,
        accuracy: null,
        address: null,
        addressStatus: 'UNAVAILABLE' as const,
        addressSource: null,
        neighborhood: null,
        district: null,
        districtStatus: 'PENDING',
        districtSource: null,
      },
    };
    renderApp(PATHS.inbox, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: inboxApi(unlocated, STREETLIGHT_HISTORY.slice(0, 1)),
    });

    await openDetail('Street light off');

    await screen.findByRole('heading', { name: 'Street light off' });
    expect(screen.getAllByText(/not available/i).length).toBeGreaterThanOrEqual(4);
    expect(document.body.textContent).not.toMatch(/\bnull\b|\bundefined\b|NaN/);
  });
});
