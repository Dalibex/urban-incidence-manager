import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { components } from '@urbanpulse/api-client';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { incidentPath } from '../routing/access';
import { fakeApi, json, onePage, renderApp, reportOf } from '../test-utils';
import { ADDRESS_POLL_CHECKS, ADDRESS_POLL_INTERVAL_MS } from './incident-queries';

type Incident = components['schemas']['IncidentResponse'];

/**
 * The address of the incident detail while the worker looks it up, some seconds after the report
 * (#375): the detail reads the incident again until the address arrives, for a bounded time (#436).
 */

const RESOLVED: Incident = {
  id: '3f1c2a9e-7b4d-4c1a-9e2f-5d6b7a8c9d0e',
  title: 'Street light off',
  description: 'The street light in front of number 12 has been off for three days.',
  status: 'REPORTED',
  priority: null,
  category: null,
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
  reportedAt: '2026-11-02T09:58:31Z',
  updatedAt: '2026-11-02T09:58:31Z',
  closedAt: null,
  mergedIntoId: null,
  version: 0,
};

const PENDING: Incident = {
  ...RESOLVED,
  location: { ...RESOLVED.location, address: null, addressStatus: 'PENDING', addressSource: null },
};

const LOOKING_UP = 'Looking up the address…';
const NOT_ARRIVED = 'The address has not arrived yet.';
const REASON = 'This streetlight belongs to a private estate; please contact its owners.';

const EMPTY_PAGE = {
  content: [],
  page: { number: 0, size: 100, totalElements: 0, totalPages: 0 },
};

type Answer = () => Response;

/** The detail of the incident; `incident` answers each read of it, `routes` any other request. */
function openDetail(incident: Answer, routes: Record<string, Answer> = {}) {
  const fetch = fakeApi({
    ...routes,
    'GET /categories': () => json(200, []),
    [`GET /incidents/${RESOLVED.id}`]: incident,
    [`GET /incidents/${RESOLVED.id}/status-changes`]: () => json(200, onePage([])),
    [`GET /incidents/${RESOLVED.id}/attachments`]: () => json(200, []),
    [`GET /incidents/${RESOLVED.id}/reports`]: () => json(200, onePage([reportOf(RESOLVED)])),
    [`GET /incidents/${RESOLVED.id}/merge-suggestions`]: () => json(200, []),
    [`GET /incidents/${RESOLVED.id}/urban-context`]: () =>
      json(200, { status: 'UNAVAILABLE', capturedAt: null, weather: null }),
    [`GET /incidents/${RESOLVED.id}/classification-changes`]: () => json(200, EMPTY_PAGE),
    [`GET /incidents/${RESOLVED.id}/comments`]: () => json(200, EMPTY_PAGE),
  });
  renderApp(incidentPath(RESOLVED.id), { role: 'MUNICIPAL_OPERATOR', fetch });
  return fetch;
}

function incidentReads(fetch: ReturnType<typeof fakeApi>): number {
  return fetch.mock.calls.filter(([request]) =>
    new URL(request.url).pathname.endsWith(`/incidents/${RESOLVED.id}`),
  ).length;
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe('address of the incident detail while it is looked up (#436)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the address once the worker resolved it, and stops reading', async () => {
    let answer = PENDING;
    const fetch = openDetail(() => json(200, answer));
    expect(await screen.findByText(LOOKING_UP)).toBeTruthy();

    answer = RESOLVED;
    await advance(ADDRESS_POLL_INTERVAL_MS);

    expect(await screen.findByText('Calle Larios 12')).toBeTruthy();
    expect(screen.queryByText(LOOKING_UP)).toBeNull();
    const reads = incidentReads(fetch);
    await advance(ADDRESS_POLL_INTERVAL_MS * 4);
    expect(incidentReads(fetch)).toBe(reads);
  });

  it('does not read again an incident whose address is already known', async () => {
    const fetch = openDetail(() => json(200, RESOLVED));
    await screen.findByText('Calle Larios 12');

    await advance(ADDRESS_POLL_INTERVAL_MS * 4);

    expect(incidentReads(fetch)).toBe(1);
  });

  async function waitUntilTheLastCheck() {
    await screen.findByText(LOOKING_UP);
    for (let check = 0; check < ADDRESS_POLL_CHECKS; check++) {
      await advance(ADDRESS_POLL_INTERVAL_MS);
    }
  }

  function location() {
    return within(screen.getByRole('region', { name: 'Location' }));
  }

  // The worker gives up after a day; the screen stops long before, and no longer promises progress.
  it('stops reading after the last check, says the address has not arrived and offers to check again once', async () => {
    const fetch = openDetail(() => json(200, PENDING));
    await waitUntilTheLastCheck();

    expect(incidentReads(fetch)).toBe(ADDRESS_POLL_CHECKS + 1);
    expect(await location().findByText(NOT_ARRIVED)).toBeTruthy();
    expect(location().queryByText(LOOKING_UP)).toBeNull();

    await advance(ADDRESS_POLL_INTERVAL_MS * 4);
    expect(incidentReads(fetch)).toBe(ADDRESS_POLL_CHECKS + 1);

    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.click(location().getByRole('button', { name: 'Check again' }));
    await vi.waitFor(() => {
      expect(incidentReads(fetch)).toBe(ADDRESS_POLL_CHECKS + 2);
    });
    // Still pending: it says so again, without polling.
    expect(await location().findByRole('button', { name: 'Check again' })).toBeTruthy();
    await advance(ADDRESS_POLL_INTERVAL_MS * 4);
    expect(incidentReads(fetch)).toBe(ADDRESS_POLL_CHECKS + 2);
  });

  // The agreed wait of #436 and #451 criterion 6 (2 minutes), written out so a change of the constants breaks this test.
  it('keeps looking up for 1 minute 45 seconds and says it has not arrived at 2 minutes', async () => {
    const AGREED_ADDRESS_WAIT_MS = 2 * 60_000;
    // A whole read of margin: a busy machine adds real time to the fake clock (#272).
    const MARGIN_MS = 15_000;
    openDetail(() => json(200, PENDING));
    await screen.findByText(LOOKING_UP);

    await advance(AGREED_ADDRESS_WAIT_MS - MARGIN_MS);

    expect(location().getByText(LOOKING_UP)).toBeTruthy();
    expect(location().queryByText(NOT_ARRIVED)).toBeNull();

    await advance(MARGIN_MS);

    expect(await location().findByText(NOT_ARRIVED)).toBeTruthy();
  });

  it('shows the address when checking again finds it, and keeps the keyboard on the section', async () => {
    let answer = PENDING;
    openDetail(() => json(200, answer));
    await waitUntilTheLastCheck();
    await location().findByText(NOT_ARRIVED);

    answer = RESOLVED;
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.click(location().getByRole('button', { name: 'Check again' }));

    expect(await location().findByText('Calle Larios 12')).toBeTruthy();
    expect(location().queryByRole('button', { name: 'Check again' })).toBeNull();
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Location' }));
    });
  });

  it('keeps the incident when a read fails, with a notice, and stops reading', async () => {
    let fails = false;
    const fetch = openDetail(() =>
      fails ? json(503, { status: 503, code: 'SERVICE_UNAVAILABLE' }) : json(200, PENDING),
    );
    await screen.findByText(LOOKING_UP);

    fails = true;
    await advance(ADDRESS_POLL_INTERVAL_MS);

    expect((await screen.findByRole('alert')).textContent).toContain(
      'The incident could not be refreshed.',
    );
    expect(screen.getByRole('heading', { name: RESOLVED.title })).toBeTruthy();
    // It no longer reads the incident, so it does not say the address is on its way.
    expect(location().getByText(NOT_ARRIVED)).toBeTruthy();
    expect(location().queryByText(LOOKING_UP)).toBeNull();
    // *Try again* of the notice is the one way to read it again, not a second button beside it.
    expect(location().queryByRole('button', { name: 'Check again' })).toBeNull();
    const reads = incidentReads(fetch);
    await advance(ADDRESS_POLL_INTERVAL_MS * 4);
    expect(incidentReads(fetch)).toBe(reads);

    fails = false;
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await vi.waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull();
    });
    // The read worked and the address is still pending: polling goes on with the checks left.
    expect(location().getByText(LOOKING_UP)).toBeTruthy();
  });

  // An action answers with the incident, which the page shows: it is not one of the checks.
  it('does not count the answer of an action as a check of the address', async () => {
    const fetch = openDetail(() => json(200, PENDING), {
      [`POST /incidents/${RESOLVED.id}/information-requests`]: () =>
        json(200, { ...PENDING, version: PENDING.version! + 1 }),
    });
    await screen.findByText(LOOKING_UP);
    const actions = within(await screen.findByRole('region', { name: 'Actions' }));
    const request = within(actions.getByRole('form', { name: 'Request information' }));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.type(request.getByLabelText(/^Message to the citizen/), 'Which lamp post?');
    await user.click(request.getByRole('button', { name: 'Send the request' }));
    await screen.findByText('Request sent: the citizen sees it in the history.');

    for (let check = 0; check < ADDRESS_POLL_CHECKS; check++) {
      await advance(ADDRESS_POLL_INTERVAL_MS);
    }

    expect(incidentReads(fetch)).toBe(ADDRESS_POLL_CHECKS + 1);
    expect(await location().findByText(NOT_ARRIVED)).toBeTruthy();
  });

  // #276: the read that brings the address does not reset a form the operator is filling in.
  it('keeps what was typed in a form when the address arrives', async () => {
    let answer = PENDING;
    openDetail(() => json(200, answer));
    const actions = within(await screen.findByRole('region', { name: 'Actions' }));
    const reject = within(actions.getByRole('form', { name: 'Reject' }));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.type(reject.getByLabelText(/^Reason for the citizen/), REASON);

    answer = RESOLVED;
    await advance(ADDRESS_POLL_INTERVAL_MS);

    expect(await screen.findByText('Calle Larios 12')).toBeTruthy();
    expect(reject.getByLabelText(/^Reason for the citizen/)).toHaveProperty('value', REASON);
  });
});
