import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { components } from '@urbanpulse/api-client';
import { focusManager } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { incidentPath } from '../routing/access';
import { fakeApi, json, onePage, renderApp } from '../test-utils';

type Incident = components['schemas']['IncidentResponse'];
type StatusChange = components['schemas']['StatusChangeResponse'];
type ClassificationChange = components['schemas']['ClassificationChangeResponse'];
type Comment = components['schemas']['CommentResponse'];

/**
 * Tests of #170 for the timeline of the incident detail on the web (#169): T4, T6 to T8, T10,
 * T11, T13 and T15; and of #73 for the comments in it (#50): T1, T9 and T10. They go through the
 * real route table with a fake API.
 */

const OPERATOR = { id: 'b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e', name: 'Lucía Martín' };
const ADMIN = { id: 'c2d3e4f5-a6b7-4c8d-9e0f-1a2b3c4d5e6f', name: 'Jorge Ruiz' };
const TECHNICIAN = { id: 'e4f5a6b7-c8d9-4e0f-9a1b-3c4d5e6f7a8b', name: 'Pablo Ruiz' };
const CITIZEN = { id: 'd3e4f5a6-b7c8-4d9e-8f0a-2b3c4d5e6f7a', name: 'Ana García' };
const LIGHTING = { id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', name: 'Street lighting' };

const INCIDENT: Incident = {
  id: '3f1c2a9e-7b4d-4c1a-9e2f-5d6b7a8c9d0e',
  title: 'Street light off',
  description: 'The street light in front of number 12 has been off for three days.',
  status: 'VALIDATED',
  priority: 'HIGH',
  priorityReason: 'Dark crossing near a school.',
  category: LIGHTING,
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
  reportedAt: '2026-11-02T09:00:00Z',
  updatedAt: '2026-11-02T11:00:00Z',
  closedAt: null,
  mergedIntoId: null,
  version: 3,
};

const REPORTED: StatusChange = {
  id: '10000000-0000-4000-8000-000000000001',
  instant: '2026-11-02T09:00:00Z',
  previousStatus: null,
  newStatus: 'REPORTED',
  reason: null,
  actor: { ...CITIZEN, role: 'CITIZEN' },
  visibleToCitizen: true,
};

const INFORMATION_REQUEST: StatusChange = {
  id: '10000000-0000-4000-8000-000000000002',
  instant: '2026-11-02T09:30:00Z',
  previousStatus: 'REPORTED',
  newStatus: 'REPORTED',
  reason: 'Which lamp post is it?',
  actor: { ...OPERATOR, role: 'MUNICIPAL_OPERATOR' },
  visibleToCitizen: true,
};

const VALIDATED: StatusChange = {
  id: '10000000-0000-4000-8000-000000000003',
  instant: '2026-11-02T11:00:00Z',
  previousStatus: 'REPORTED',
  newStatus: 'VALIDATED',
  reason: 'Checked with the lighting team.',
  actor: { ...ADMIN, role: 'ADMINISTRATOR' },
  visibleToCitizen: false,
};

const CLASSIFIED: ClassificationChange = {
  id: '20000000-0000-4000-8000-000000000001',
  instant: '2026-11-02T10:00:00Z',
  actor: OPERATOR,
  before: { category: null, priority: null, priorityReason: null },
  after: { category: LIGHTING, priority: 'MEDIUM', priorityReason: 'Dark street.' },
};

const RECLASSIFIED: ClassificationChange = {
  id: '20000000-0000-4000-8000-000000000002',
  instant: '2026-11-02T10:30:00Z',
  actor: ADMIN,
  before: { priority: 'MEDIUM', priorityReason: 'Dark street.' },
  after: { priority: 'HIGH', priorityReason: 'Dark crossing near a school.' },
};

const OPERATOR_COMMENT: Comment = {
  id: '40000000-0000-4000-8000-000000000001',
  author: { ...OPERATOR, role: 'MUNICIPAL_OPERATOR' },
  text: 'Please check the lamp post on the corner too.',
  createdAt: '2026-11-02T10:15:00Z',
};

const TECHNICIAN_COMMENT: Comment = {
  id: '40000000-0000-4000-8000-000000000002',
  author: { ...TECHNICIAN, role: 'TECHNICIAN' },
  text: 'The access is through the back street.',
  createdAt: '2026-11-02T11:30:00Z',
};

interface Server {
  history: () => Response;
  classification: (page: number) => Response;
  classificationReads: number;
  comments: (page: number) => Response;
  commentReads: number;
}

function pageOf(content: (ClassificationChange | Comment)[], number = 0, totalPages = 1) {
  return json(200, {
    content,
    page: { number, size: 100, totalElements: content.length, totalPages },
  });
}

function server(
  history: StatusChange[],
  changes: ClassificationChange[],
  overrides: Partial<Server> = {},
): Server {
  return {
    history: () => json(200, onePage(history)),
    classification: () => pageOf(changes),
    classificationReads: 0,
    comments: () => pageOf([]),
    commentReads: 0,
    ...overrides,
  };
}

/**
 * Every request the detail page makes, so no query fails because of the test (#272); `extra` adds
 * the writes of a test.
 */
function api(state: Server, extra: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    [`GET /incidents/${INCIDENT.id}`]: () => json(200, INCIDENT),
    // The Assign panel and the photos of the detail, which these tests do not look at.
    'GET /departments': () => json(200, []),
    'GET /technicians': () => json(200, onePage([])),
    [`GET /incidents/${INCIDENT.id}/attachments`]: () => json(200, []),
    // The weather of the Context section (#308); these tests do not look at it.
    [`GET /incidents/${INCIDENT.id}/urban-context`]: () =>
      json(200, { status: 'UNAVAILABLE', capturedAt: null, weather: null }),
    [`GET /incidents/${INCIDENT.id}/status-changes`]: () => state.history(),
    [`GET /incidents/${INCIDENT.id}/classification-changes`]: (request) => {
      state.classificationReads++;
      return state.classification(Number(new URL(request.url).searchParams.get('page')));
    },
    [`GET /incidents/${INCIDENT.id}/comments`]: (request) => {
      state.commentReads++;
      return state.comments(Number(new URL(request.url).searchParams.get('page')));
    },
    'GET /categories': () => json(200, [{ ...LIGHTING, description: null }]),
    ...extra,
  });
}

async function timeline() {
  const history = await screen.findByRole('region', { name: 'History' });
  return within(history);
}

/** The text of each entry of the timeline, in the order a screen reader reads them. */
async function entries(): Promise<string[]> {
  const list = (await timeline()).getByRole('list');
  return within(list)
    .getAllByRole('listitem')
    .map((item) => item.textContent ?? '');
}

function problem(status: number) {
  return json(status, { status, title: 'Server error' });
}

describe('incident timeline', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    focusManager.setFocused(undefined);
  });

  it('shows staff every change in order, with its actor, role and the internal mark (#170 T4, T13)', async () => {
    renderApp(incidentPath(INCIDENT.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: api(server([REPORTED, INFORMATION_REQUEST, VALIDATED], [RECLASSIFIED, CLASSIFIED])),
    });

    await waitFor(async () => expect(await entries()).toHaveLength(5));
    const [reported, informationRequest, classified, reclassified, validated] = await entries();

    expect(reported).toContain('Reported');
    expect(reported).toContain('By Ana García, citizen');
    expect(informationRequest).toContain('Information requested');
    expect(informationRequest).toContain('Which lamp post is it?');
    expect(classified).toContain('Classification changed');
    expect(classified).toContain('By Lucía Martín');
    expect(classified).toContain('Category: Street lighting (was Not classified)');
    expect(classified).toContain('Priority: Medium (was Not set)');
    expect(reclassified).toContain('By Jorge Ruiz');
    expect(reclassified).toContain('Priority: High (was Medium)');
    expect(reclassified).toContain(
      'Why this priority: Dark crossing near a school. (was Dark street.)',
    );
    expect(reclassified).not.toContain('Category');
    expect(validated).toContain('Validated');
    expect(validated).toContain('By Jorge Ruiz, administrator');
    expect(validated).toContain('Internal');
    expect(validated).toContain('Checked with the lighting team.');
    expect(informationRequest).not.toContain('Internal');
  });

  it('shows the comments of operator and technician among the changes, in order (#73 T1)', async () => {
    renderApp(incidentPath(INCIDENT.id), {
      role: 'TECHNICIAN',
      fetch: api(
        server([REPORTED, VALIDATED], [CLASSIFIED], {
          comments: () => pageOf([OPERATOR_COMMENT, TECHNICIAN_COMMENT]),
        }),
      ),
    });

    await waitFor(async () => expect(await entries()).toHaveLength(5));
    const [reported, classified, operatorComment, validated, technicianComment] = await entries();

    expect(reported).toContain('Reported');
    expect(classified).toContain('Classification changed');
    expect(operatorComment).toContain('Comment');
    expect(operatorComment).toContain('Internal');
    expect(operatorComment).toContain('By Lucía Martín, municipal operator');
    expect(operatorComment).toContain('Please check the lamp post on the corner too.');
    expect(validated).toContain('Validated');
    expect(technicianComment).toContain('By Pablo Ruiz, technician');
    expect(technicianComment).toContain('The access is through the back street.');
  });

  it('shows the date and time of each entry as a machine-readable time', async () => {
    renderApp(incidentPath(INCIDENT.id), {
      role: 'ADMINISTRATOR',
      fetch: api(server([REPORTED], [])),
    });

    const list = await (await timeline()).findByRole('list');
    const time = list.querySelector('time');
    expect(time?.getAttribute('dateTime')).toBe(REPORTED.instant);
    expect(time?.textContent).toBe('2 Nov 2026, 10:00');
  });

  it('shows a new incident as one entry, "Reported", with no empty state (#170 T7)', async () => {
    renderApp(incidentPath(INCIDENT.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: api(server([REPORTED], [])),
    });

    await waitFor(async () => expect(await entries()).toHaveLength(1));
    expect((await entries())[0]).toContain('Reported');
    await waitFor(async () => expect((await timeline()).queryByRole('status')).toBeNull());
    expect((await timeline()).queryByRole('alert')).toBeNull();
  });

  it('shows a reassignment and an information request as events (#170 T8)', async () => {
    const reassigned: StatusChange = {
      ...VALIDATED,
      id: '10000000-0000-4000-8000-000000000009',
      previousStatus: 'ASSIGNED',
      newStatus: 'ASSIGNED',
      visibleToCitizen: true,
    };
    renderApp(incidentPath(INCIDENT.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: api(server([REPORTED, INFORMATION_REQUEST, reassigned], [])),
    });

    await waitFor(async () => expect(await entries()).toHaveLength(3));
    const [, informationRequest, reassignment] = await entries();
    expect(informationRequest).toContain('Information requested');
    expect(reassignment).toContain('Reassigned');
  });

  it('keeps the same order for entries of the same instant (#170 T11)', async () => {
    const instant = '2026-11-02T10:00:00Z';
    const first = { ...INFORMATION_REQUEST, instant };
    const second = { ...VALIDATED, instant };
    renderApp(incidentPath(INCIDENT.id), {
      role: 'MUNICIPAL_OPERATOR',
      // The API sends them the other way round, and the classification change at the same instant.
      fetch: api(server([REPORTED, second, first], [{ ...CLASSIFIED, instant }])),
    });

    await waitFor(async () => expect(await entries()).toHaveLength(4));
    const [, one, two, three] = await entries();
    expect(one).toContain('Information requested');
    expect(two).toContain('Validated');
    expect(three).toContain('Classification changed');
  });

  it('reads every page of the classification changes', async () => {
    const changes = Array.from({ length: 101 }, (_, index) => ({
      ...RECLASSIFIED,
      id: `30000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    }));
    const state = server([REPORTED], [], {
      classification: (page) =>
        pageOf(page === 0 ? changes.slice(0, 100) : changes.slice(100), page, 2),
    });
    renderApp(incidentPath(INCIDENT.id), { role: 'MUNICIPAL_OPERATOR', fetch: api(state) });

    await waitFor(async () => expect(await entries()).toHaveLength(102));
    expect(state.classificationReads).toBe(2);
  });

  it('reads every page of the comments, with none repeated or missing (#73 T9)', async () => {
    const comments = Array.from({ length: 101 }, (_, index) => ({
      ...OPERATOR_COMMENT,
      id: `50000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    }));
    const state = server([REPORTED], [], {
      comments: (page) =>
        pageOf(page === 0 ? comments.slice(0, 100) : comments.slice(100), page, 2),
    });
    renderApp(incidentPath(INCIDENT.id), { role: 'MUNICIPAL_OPERATOR', fetch: api(state) });

    await waitFor(async () => expect(await entries()).toHaveLength(102));
    expect(state.commentReads).toBe(2);
  });

  it('keeps the changes when the comments fail, and tries again (#73 T10)', async () => {
    let failing = true;
    const state = server([REPORTED, VALIDATED], [CLASSIFIED], {
      comments: () => (failing ? problem(503) : pageOf([OPERATOR_COMMENT])),
    });
    renderApp(incidentPath(INCIDENT.id), { role: 'MUNICIPAL_OPERATOR', fetch: api(state) });

    const history = await timeline();
    const alert = await history.findByRole('alert');
    expect(alert.textContent).toContain('The comments could not be loaded.');
    await waitFor(async () => expect(await entries()).toHaveLength(3));

    failing = false;
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));

    await waitFor(async () => expect(await entries()).toHaveLength(4));
    expect(history.queryByRole('alert')).toBeNull();
  });

  it('keeps the status changes when the classification changes fail, and tries again (#170 T15)', async () => {
    let failing = true;
    const state = server([REPORTED, VALIDATED], [], {
      classification: () => (failing ? problem(503) : pageOf([CLASSIFIED])),
    });
    renderApp(incidentPath(INCIDENT.id), { role: 'MUNICIPAL_OPERATOR', fetch: api(state) });

    const history = await timeline();
    const alert = await history.findByRole('alert');
    expect(alert.textContent).toContain('The classification changes could not be loaded.');
    expect(await entries()).toHaveLength(2);

    failing = false;
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));

    await waitFor(async () => expect(await entries()).toHaveLength(3));
    expect(history.queryByRole('alert')).toBeNull();
  });

  it('says the server cannot be reached when the network fails on the classification changes', async () => {
    const state = server([REPORTED], [], {
      classification: () => {
        throw new TypeError('Failed to fetch');
      },
    });
    renderApp(incidentPath(INCIDENT.id), { role: 'MUNICIPAL_OPERATOR', fetch: api(state) });

    const alert = await (await timeline()).findByRole('alert');
    expect(alert.textContent).toContain('The server cannot be reached.');
    expect(await entries()).toHaveLength(1);
  });

  it('shows a status change made by another user once, when the timeline is read again (#170 T10)', async () => {
    let history = [REPORTED];
    const state = server([], [], { history: () => json(200, onePage(history)) });
    renderApp(incidentPath(INCIDENT.id), { role: 'MUNICIPAL_OPERATOR', fetch: api(state) });
    await waitFor(async () => expect(await entries()).toHaveLength(1));

    // Jorge Ruiz validates the incident from his own session while Lucía has it open.
    history = [REPORTED, VALIDATED];
    // The data is stale after 30 s, and coming back to the window reads it again.
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 31_000);
    focusManager.setFocused(false);
    focusManager.setFocused(true);

    await waitFor(async () => expect(await entries()).toHaveLength(2));
    const [reported, validated] = await entries();
    expect(reported).toContain('Reported');
    expect(validated).toContain('Validated');
    expect(validated).toContain('By Jorge Ruiz, administrator');
    expect((await entries()).filter((entry) => entry.includes('Validated'))).toHaveLength(1);
  });

  it('shows a classification saved from the detail once, without reloading the page', async () => {
    const changes = [CLASSIFIED];
    const state = server([REPORTED], [], { classification: () => pageOf([...changes]) });
    const fetch = api(state, {
      [`PATCH /incidents/${INCIDENT.id}`]: () => {
        changes.push({ ...RECLASSIFIED, before: { priority: 'HIGH' }, after: { priority: 'LOW' } });
        return json(200, { ...INCIDENT, priority: 'LOW', version: 4 });
      },
    });
    renderApp(incidentPath(INCIDENT.id), { role: 'MUNICIPAL_OPERATOR', fetch });
    await waitFor(async () => expect(await entries()).toHaveLength(2));

    const form = within(await screen.findByRole('form', { name: 'Classification' }));
    await userEvent.selectOptions(form.getByLabelText('Priority'), 'LOW');
    await userEvent.click(form.getByRole('button', { name: 'Save classification' }));

    await waitFor(async () => expect(await entries()).toHaveLength(3));
    expect((await entries())[2]).toContain('Priority: Low (was High)');
  });

  it('keeps the rest of the detail when the history fails, with a retry in the timeline (#170 T6)', async () => {
    let failing = true;
    const state = server([REPORTED], [], {
      history: () => (failing ? problem(500) : json(200, onePage([REPORTED]))),
    });
    renderApp(incidentPath(INCIDENT.id), { role: 'MUNICIPAL_OPERATOR', fetch: api(state) });

    const history = await timeline();
    const alert = await history.findByRole('alert');
    expect(alert.textContent).toContain('The history could not be loaded.');
    expect(screen.getByRole('region', { name: 'Report' })).toBeDefined();
    expect(screen.getByText(INCIDENT.description)).toBeDefined();

    failing = false;
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));

    await waitFor(async () => expect(await entries()).toHaveLength(1));
  });
});

describe('the history of the detail says who sees what (#383)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('says which entries are only for staff, once, above the list', async () => {
    renderApp(incidentPath(INCIDENT.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: api(server([REPORTED, INFORMATION_REQUEST, VALIDATED], [])),
    });

    const history = await timeline();
    await waitFor(async () => expect(await entries()).toHaveLength(3));

    const note = history.getAllByText(
      'Entries marked Internal are only for staff. The citizen sees the others, and only the reason of a rejection or of a request for information.',
    );
    expect(note).toHaveLength(1);
    expect(note[0]!.compareDocumentPosition(history.getByRole('list'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it('marks only the entries the citizen does not see as Internal', async () => {
    renderApp(incidentPath(INCIDENT.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: api(server([REPORTED, INFORMATION_REQUEST, VALIDATED], [])),
    });

    await waitFor(async () => expect(await entries()).toHaveLength(3));

    const [reported, request, validated] = await entries();
    // The chip is not part of the note above the list, which names it.
    expect(reported).not.toContain('Internal');
    expect(request).not.toContain('Internal');
    expect(validated).toContain('Internal');
  });

  it('says it is loading the history while it waits, to a screen reader', async () => {
    renderApp(incidentPath(INCIDENT.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: api(server([], [], { history: () => new Promise<Response>(() => {}) as never })),
    });

    const history = await timeline();

    expect(await history.findByText('Loading the history…')).toBeTruthy();
    expect(history.queryByRole('list')).toBeNull();
  });

  it('adds a comment at the end of the history, after the entries that were there', async () => {
    const comments: Comment[] = [];
    const added: Comment = {
      ...OPERATOR_COMMENT,
      id: '40000000-0000-4000-8000-000000000009',
      text: 'Called the lighting team, they come tomorrow.',
      createdAt: '2026-11-03T08:00:00Z',
    };
    const state = server([REPORTED, VALIDATED], [CLASSIFIED], {
      comments: () => pageOf([...comments]),
    });
    renderApp(incidentPath(INCIDENT.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: api(state, {
        [`POST /incidents/${INCIDENT.id}/comments`]: () => {
          comments.push(added);
          return json(201, added);
        },
      }),
    });
    await waitFor(async () => expect(await entries()).toHaveLength(3));
    const before = await entries();

    const form = within(await screen.findByRole('form', { name: 'Comment' }));
    await userEvent.type(form.getByLabelText(/^Comment text/), added.text);
    await userEvent.click(form.getByRole('button', { name: 'Add comment' }));

    await waitFor(async () => expect(await entries()).toHaveLength(4));
    const after = await entries();
    expect(after.slice(0, 3)).toEqual(before);
    expect(after[3]).toContain(added.text);
    expect(after[3]).toContain('Internal');
  });
});
