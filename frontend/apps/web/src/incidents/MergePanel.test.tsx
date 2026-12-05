import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { components } from '@urbanpulse/api-client';
import { describe, expect, it } from 'vitest';

import { incidentPath } from '../routing/access';
import { fakeApi, json, onePage, renderApp, reportOf } from '../test-utils';

type Incident = components['schemas']['IncidentResponse'];
type Suggestion = components['schemas']['MergeSuggestionResponse'];
type StatusChange = components['schemas']['StatusChangeResponse'];

/**
 * The operator merges a duplicate incident into one the API suggests, from its detail (#338,
 * ADR-0029): T6, the merge and its history, and T12, the screen failures. T1, the merge on the
 * running system, is manual.
 */

const REASON = 'The same street light, reported twice from the same corner.';

const DUPLICATE: Incident = {
  id: '3f1c2a9e-7b4d-4c1a-9e2f-5d6b7a8c9d0e',
  title: 'Lamp post dark',
  description: 'The lamp post at the corner is dark at night.',
  status: 'VALIDATED',
  priority: 'MEDIUM',
  priorityReason: null,
  category: { id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', name: 'Street lighting' },
  location: {
    latitude: 36.7214,
    longitude: -4.4215,
    accuracy: 8,
    address: 'Calle Larios 10',
    addressStatus: 'AVAILABLE',
    addressSource: null,
    neighborhood: 'Centro Histórico',
    district: 'Centro',
    districtStatus: 'AVAILABLE',
    districtSource: null,
  },
  reportedAt: '2026-11-03T18:20:00Z',
  updatedAt: '2026-11-03T19:00:00Z',
  closedAt: null,
  mergedIntoId: null,
  version: 3,
};

const TARGET: Suggestion = {
  id: '8a1b2c3d-4e5f-4a6b-9c7d-0e1f2a3b4c5d',
  title: 'Street light off',
  status: 'ASSIGNED',
  priority: 'HIGH',
  category: { id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', name: 'Street lighting' },
  address: 'Calle Larios 12',
  addressStatus: 'AVAILABLE',
  reportedAt: '2026-11-02T09:58:31Z',
  version: 5,
  distanceMeters: 12.4,
};

const OTHER: Suggestion = {
  ...TARGET,
  id: '9b2c3d4e-5f6a-4b7c-8d9e-1f2a3b4c5d6e',
  title: 'Broken lamp',
  status: 'REPORTED',
  priority: null,
  category: null,
  address: null,
  addressStatus: 'PENDING',
  version: 0,
  distanceMeters: 41,
};

const MERGED: Incident = {
  ...DUPLICATE,
  status: 'MERGED',
  mergedIntoId: TARGET.id,
  version: 4,
};

const REPORTED_ENTRY: StatusChange = {
  id: 'c1',
  instant: DUPLICATE.reportedAt,
  previousStatus: null,
  newStatus: 'REPORTED',
  reason: null,
  actor: undefined,
  visibleToCitizen: true,
};

const MERGE_ENTRY: StatusChange = {
  id: 'c2',
  instant: '2026-11-04T10:00:00Z',
  previousStatus: 'VALIDATED',
  newStatus: 'MERGED',
  reason: REASON,
  actor: { id: 'operator-1', name: 'Lucía Martín', role: 'MUNICIPAL_OPERATOR' },
  visibleToCitizen: true,
};

type Answer = (request: Request) => Response | Promise<Response>;

interface Server {
  incident: Incident;
  history: StatusChange[];
  suggestions: Suggestion[];
  detailReads: number;
  suggestionReads: number;
  targetReads: number;
  merges: unknown[];
  requested: string[];
}

function newServer(incident: Incident = DUPLICATE): Server {
  return {
    incident,
    history: [REPORTED_ENTRY],
    suggestions: [TARGET, OTHER],
    detailReads: 0,
    suggestionReads: 0,
    targetReads: 0,
    merges: [],
    requested: [],
  };
}

function api(
  server: Server,
  answers: { merge?: Answer; suggestions?: Answer; reports?: Answer } = {},
) {
  const fetch = fakeApi({
    'GET /categories': () => json(200, [DUPLICATE.category]),
    'GET /departments': () => json(200, []),
    'GET /technicians': () => json(200, onePage([])),
    [`GET /incidents/${DUPLICATE.id}`]: () => {
      server.detailReads++;
      return json(200, server.incident);
    },
    [`GET /incidents/${DUPLICATE.id}/status-changes`]: () => json(200, onePage(server.history)),
    [`GET /incidents/${DUPLICATE.id}/classification-changes`]: () => json(200, onePage([])),
    [`GET /incidents/${DUPLICATE.id}/comments`]: () => json(200, onePage([])),
    [`GET /incidents/${DUPLICATE.id}/attachments`]: () => json(200, []),
    [`GET /incidents/${DUPLICATE.id}/urban-context`]: () =>
      json(200, { status: 'UNAVAILABLE', capturedAt: null, weather: null }),
    [`GET /incidents/${DUPLICATE.id}/reports`]:
      answers.reports ?? (() => json(200, onePage([reportOf(DUPLICATE)]))),
    [`GET /incidents/${DUPLICATE.id}/merge-suggestions`]: (request) => {
      server.suggestionReads++;
      return answers.suggestions ? answers.suggestions(request) : json(200, server.suggestions);
    },
    [`POST /incidents/${DUPLICATE.id}/merge`]: async (request) => {
      server.merges.push(await request.json());
      if (answers.merge) {
        return answers.merge(request);
      }
      server.incident = MERGED;
      server.history = [REPORTED_ENTRY, MERGE_ENTRY];
      return json(200, MERGED);
    },
  });
  return async (request: Request) => {
    server.requested.push(`${request.method} ${new URL(request.url).pathname}`);
    if (new URL(request.url).pathname.endsWith(`/incidents/${TARGET.id}`)) {
      server.targetReads++;
    }
    return fetch(request);
  };
}

async function mergeForm() {
  const actions = within(await screen.findByRole('region', { name: 'Actions' }));
  return within(await actions.findByRole('form', { name: 'Merge into another incident' }));
}

/** The dialog the merge opens before it is sent. */
async function openDialog(): Promise<HTMLElement> {
  return waitFor(() => {
    const open = document.querySelector<HTMLElement>('dialog[open]');
    if (!open) {
      throw new Error('The dialog is not open.');
    }
    return open;
  });
}

/** Presses the button of the form, and then confirms in the dialog that opens. */
async function pressAndConfirm(button: HTMLElement, double = false) {
  await userEvent.click(button);
  const confirm = within(await openDialog())
    .getAllByRole('button')
    .at(-1)!;
  await (double ? userEvent.dblClick(confirm) : userEvent.click(confirm));
}

/** Chooses the target and writes the reason. */
async function fillIn(form: Awaited<ReturnType<typeof mergeForm>>, target = TARGET) {
  await userEvent.click(await form.findByRole('radio', { name: new RegExp(target.title) }));
  await userEvent.type(form.getByLabelText(/^Why they are the same problem/), REASON);
}

const CONFLICT = () =>
  json(409, { status: 409, code: 'CONCURRENT_MODIFICATION', title: 'Conflict' });

describe('merge an incident into another one (#338)', () => {
  it('lists the suggested incidents, closest first, with what tells them apart', async () => {
    renderApp(incidentPath(DUPLICATE.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: api(newServer()),
    });
    const form = await mergeForm();

    const choices = await form.findAllByRole('radio');
    expect(choices.map((choice) => choice.closest('label')?.textContent)).toEqual([
      expect.stringContaining('Street light off'),
      expect.stringContaining('Broken lamp'),
    ]);
    const first = choices[0]!.closest('label')!.textContent;
    expect(first).toContain('Assigned');
    expect(first).toContain('12 m away');
    expect(first).toContain('Calle Larios 12');
    const second = choices[1]!.closest('label')!.textContent;
    expect(second).toContain('41 m away');
    expect(second).toContain('Not classified');
    expect(second).toContain('Looking up the address…');
    expect(
      form.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['Open “Street light off” (opens in a new tab)', incidentPath(TARGET.id)],
      ['Open “Broken lamp” (opens in a new tab)', incidentPath(OTHER.id)],
    ]);
  });

  it('is offered to administrators too, on a reported incident as on a validated one', async () => {
    renderApp(incidentPath(DUPLICATE.id), {
      role: 'ADMINISTRATOR',
      fetch: api(newServer({ ...DUPLICATE, status: 'REPORTED' })),
    });

    expect(await mergeForm()).toBeDefined();
  });

  // T6: the merge sends both versions and the reason, and the history shows it.
  it('merges into the chosen incident with both versions, and the detail shows the result', async () => {
    const server = newServer();
    renderApp(incidentPath(DUPLICATE.id), { role: 'MUNICIPAL_OPERATOR', fetch: api(server) });
    const form = await mergeForm();

    await fillIn(form);
    await userEvent.click(form.getByRole('button', { name: 'Merge the incident' }));
    const dialog = within(await openDialog());
    expect(dialog.getByText(/Merging is final/).textContent).toContain('“Street light off”');
    expect(dialog.getByText(/Merging is final/).textContent).toContain(
      'Its citizens who get notifications are told that their report joined another report of the same problem, never your reason.',
    );
    await userEvent.click(dialog.getAllByRole('button').at(-1)!);

    expect(
      await screen.findByText('Incident merged: its reports are now in the incident it joined.'),
    ).toBeDefined();
    expect(server.merges).toEqual([
      {
        version: DUPLICATE.version,
        targetIncidentId: TARGET.id,
        targetVersion: TARGET.version,
        reason: REASON,
      },
    ]);
    // Final: no other action, and the detail leads to the incident it joined.
    expect(await screen.findByText('Only comments are available for this incident.')).toBeDefined();
    expect(
      screen.getByRole('link', { name: 'Open the incident it was merged into' }),
    ).toHaveProperty('href', expect.stringContaining(incidentPath(TARGET.id)));
    const history = within(screen.getByRole('region', { name: 'History' }));
    expect(await history.findByText('Joined to another report of the same problem')).toBeDefined();
    expect(history.getByText(REASON)).toBeDefined();
  });

  it('cannot be sent until an incident is chosen, and asks for the reason', async () => {
    const server = newServer();
    renderApp(incidentPath(DUPLICATE.id), { role: 'MUNICIPAL_OPERATOR', fetch: api(server) });
    const form = await mergeForm();
    await form.findAllByRole('radio');

    const button = form.getByRole('button', { name: 'Merge the incident' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText('Choose the incident to merge it into.')).toBeDefined();
    await userEvent.click(button);
    expect(document.querySelector('dialog[open]')).toBeNull();

    await userEvent.click(form.getByRole('radio', { name: /Street light off/ }));
    await userEvent.click(form.getByRole('button', { name: 'Merge the incident' }));
    expect(await form.findByText('Write why both incidents are the same problem.')).toBeDefined();
    expect(server.merges).toEqual([]);
  });

  it('says when there is no incident nearby, and offers no merge', async () => {
    const server = newServer();
    server.suggestions = [];
    renderApp(incidentPath(DUPLICATE.id), { role: 'MUNICIPAL_OPERATOR', fetch: api(server) });
    const form = await mergeForm();

    expect(
      await form.findByText(
        'No other open incident was reported near this one around the same time.',
      ),
    ).toBeDefined();
    expect(
      form.getByRole('button', { name: 'Merge the incident' }).getAttribute('aria-disabled'),
    ).toBe('true');
    expect(form.queryByRole('radio')).toBeNull();
  });

  it('offers to load the suggestions again when they could not be loaded', async () => {
    const server = newServer();
    let fail = true;
    renderApp(incidentPath(DUPLICATE.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: api(server, {
        suggestions: () => (fail ? json(500, { status: 500 }) : json(200, [TARGET])),
      }),
    });
    const form = await mergeForm();

    expect(
      await form.findByText('The incidents nearby could not be loaded. Try again in a moment.'),
    ).toBeDefined();
    fail = false;
    await userEvent.click(form.getByRole('button', { name: 'Try again' }));
    expect(await form.findByRole('radio', { name: /Street light off/ })).toBeDefined();
  });

  // T12: the suggestions fail without network; the reason typed meanwhile stays after the retry.
  it('keeps the reason typed while the suggestions could not be loaded without network', async () => {
    const server = newServer();
    let offline = true;
    renderApp(incidentPath(DUPLICATE.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: api(server, {
        suggestions: () => {
          if (offline) {
            throw new TypeError('Failed to fetch');
          }
          return json(200, [TARGET]);
        },
      }),
    });
    const form = await mergeForm();

    expect(
      await form.findByText('The incidents nearby could not be loaded. Try again in a moment.'),
    ).toBeDefined();
    const reason = form.getByLabelText(/^Why they are the same problem/);
    await userEvent.type(reason, REASON);
    offline = false;
    await userEvent.click(form.getByRole('button', { name: 'Try again' }));

    expect(await form.findByRole('radio', { name: /Street light off/ })).toBeDefined();
    expect(form.getByLabelText(/^Why they are the same problem/)).toHaveProperty('value', REASON);
    expect(server.merges).toEqual([]);
  });

  // T12: a double click sends one request, and nothing says success before the answer.
  it('sends one request on a double click', async () => {
    const server = newServer();
    let respond: (response: Response) => void = () => {};
    renderApp(incidentPath(DUPLICATE.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: api(server, { merge: () => new Promise<Response>((resolve) => (respond = resolve)) }),
    });
    const form = await mergeForm();

    await fillIn(form);
    await pressAndConfirm(form.getByRole('button', { name: 'Merge the incident' }), true);
    await waitFor(() =>
      expect(
        form.getByRole('button', { name: 'Merge the incident' }).getAttribute('aria-busy'),
      ).toBe('true'),
    );
    expect(screen.queryByText(/Incident merged/)).toBeNull();
    expect(server.merges).toHaveLength(1);

    server.incident = MERGED;
    respond(json(200, MERGED));
    expect(await screen.findByText(/Incident merged/)).toBeDefined();
    expect(server.merges).toHaveLength(1);
  });

  // T12: either incident changed meanwhile; the reason stays, and the reload reads both again.
  it('keeps the reason after a 409 and sends the new version of the target after a reload', async () => {
    const server = newServer();
    const answers: Answer[] = [
      CONFLICT,
      () => {
        server.incident = MERGED;
        return json(200, MERGED);
      },
    ];
    renderApp(incidentPath(DUPLICATE.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: api(server, { merge: (request) => answers.shift()!(request) }),
    });
    const form = await mergeForm();

    await fillIn(form);
    await pressAndConfirm(form.getByRole('button', { name: 'Merge the incident' }));
    expect(
      await form.findByText(
        'The incident changed since you opened it. Reload it and check it before trying again.',
      ),
    ).toBeDefined();
    expect(form.getByLabelText(/^Why they are the same problem/)).toHaveProperty('value', REASON);

    // Someone worked on the target meanwhile: its new version comes with the reload.
    server.suggestions = [{ ...TARGET, version: 6 }, OTHER];
    const reads = server.suggestionReads;
    await userEvent.click(form.getByRole('button', { name: 'Reload the incident' }));
    await waitFor(() => expect(server.suggestionReads).toBeGreaterThan(reads));
    await waitFor(() =>
      expect(form.getByRole('radio', { name: /Street light off/ })).toHaveProperty('checked', true),
    );

    await pressAndConfirm(form.getByRole('button', { name: 'Merge the incident' }));
    expect(await screen.findByText(/Incident merged/)).toBeDefined();
    expect(server.merges).toEqual([
      expect.objectContaining({ targetVersion: 5, reason: REASON }),
      expect.objectContaining({ targetVersion: 6, reason: REASON }),
    ]);
  });

  // T12: someone else merged or closed it first.
  it('says when the incident no longer allows the merge', async () => {
    renderApp(incidentPath(DUPLICATE.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: api(newServer(), {
        merge: () => json(409, { status: 409, code: 'INVALID_TRANSITION', title: 'Conflict' }),
      }),
    });
    const form = await mergeForm();

    await fillIn(form);
    await pressAndConfirm(form.getByRole('button', { name: 'Merge the incident' }));

    expect(
      await form.findByText(
        'This incident no longer allows this action. Reload it to see its status.',
      ),
    ).toBeDefined();
    expect(form.getByRole('button', { name: 'Reload the incident' })).toBeDefined();
    expect(form.getByLabelText(/^Why they are the same problem/)).toHaveProperty('value', REASON);
  });

  // T12: no network, then a 5xx; the reason stays and the operator can send it again.
  it('keeps the reason and says the server cannot be reached after a network failure or a 5xx', async () => {
    const server = newServer();
    const answers: Answer[] = [
      () => {
        throw new TypeError('Failed to fetch');
      },
      () => json(503, { status: 503 }),
      () => {
        server.incident = MERGED;
        return json(200, MERGED);
      },
    ];
    renderApp(incidentPath(DUPLICATE.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: api(server, { merge: (request) => answers.shift()!(request) }),
    });
    const form = await mergeForm();
    await fillIn(form);
    const send = form.getByRole('button', { name: 'Merge the incident' });

    await pressAndConfirm(send);
    expect((await form.findByRole('status')).textContent).toContain(
      'The server cannot be reached. Check your connection and try again.',
    );
    expect(form.getByLabelText(/^Why they are the same problem/)).toHaveProperty('value', REASON);

    await pressAndConfirm(send);
    await waitFor(() =>
      expect(form.getByRole('status').textContent).toContain('could not be saved'),
    );
    expect(form.getByLabelText(/^Why they are the same problem/)).toHaveProperty('value', REASON);

    await pressAndConfirm(send);
    expect(await screen.findByText(/Incident merged/)).toBeDefined();
    expect(server.merges).toHaveLength(3);
  });

  it.each([
    [403, { status: 403 }, 'You cannot make this change on this incident.'],
    [404, { status: 404 }, 'This incident is no longer available. Reload it to check.'],
    [429, { status: 429 }, 'Too many changes in a short time. Wait a minute and try again.'],
  ])('says what a %s means, and keeps the reason', async (status, body, message) => {
    renderApp(incidentPath(DUPLICATE.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: api(newServer(), { merge: () => json(status, body) }),
    });
    const form = await mergeForm();

    await fillIn(form);
    await pressAndConfirm(form.getByRole('button', { name: 'Merge the incident' }));

    expect(await form.findByText(message)).toBeDefined();
    expect(form.getByLabelText(/^Why they are the same problem/)).toHaveProperty('value', REASON);
  });

  it('marks every field the API refused with a 422', async () => {
    renderApp(incidentPath(DUPLICATE.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: api(newServer(), {
        merge: () =>
          json(422, {
            status: 422,
            code: 'VALIDATION_FAILED',
            errors: [
              { field: 'targetIncidentId', message: 'It cannot be merged into itself.' },
              { field: 'reason', message: 'Write a reason.' },
            ],
          }),
      }),
    });
    const form = await mergeForm();

    await fillIn(form);
    await pressAndConfirm(form.getByRole('button', { name: 'Merge the incident' }));

    expect(await form.findByText('It cannot be merged into itself.')).toBeDefined();
    expect(form.getByText('Write a reason.')).toBeDefined();
    expect(form.getByText('Check the fields marked above.')).toBeDefined();
  });

  // A 401 the session cannot recover from ends it (api-client `session.test.ts`, SessionContext);
  // a 401 that reaches the form, as here with no session tokens, merges nothing and keeps the reason.
  it('does not merge on a 401, and keeps the reason', async () => {
    const server = newServer();
    renderApp(incidentPath(DUPLICATE.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: api(server, { merge: () => json(401, { status: 401 }) }),
    });
    const form = await mergeForm();

    await fillIn(form);
    await pressAndConfirm(form.getByRole('button', { name: 'Merge the incident' }));

    expect(
      await form.findByText('The change could not be saved. Try again in a moment.'),
    ).toBeDefined();
    expect(screen.queryByText(/Incident merged/)).toBeNull();
    expect(form.getByLabelText(/^Why they are the same problem/)).toHaveProperty('value', REASON);
    expect(server.merges).toHaveLength(1);
  });

  // docs/security.md: the technician works on the incident; merging is an operator's decision.
  it('is not offered to the technician, who never asks for the suggestions', async () => {
    const server = newServer({ ...DUPLICATE, status: 'IN_PROGRESS' });
    renderApp(incidentPath(DUPLICATE.id), {
      role: 'TECHNICIAN',
      fetch: api(server),
    });

    await screen.findByRole('heading', { level: 1, name: DUPLICATE.title });
    expect(await screen.findByRole('region', { name: 'Reports' })).toBeDefined();
    expect(screen.queryByRole('form', { name: 'Merge into another incident' })).toBeNull();
    expect(server.requested.some((path) => path.endsWith('/merge-suggestions'))).toBe(false);
  });

  it.each(['ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'REJECTED', 'CLOSED', 'MERGED'] as const)(
    'is not offered on a %s incident, and its suggestions are not asked for',
    async (status) => {
      const server = newServer({
        ...DUPLICATE,
        status,
        mergedIntoId: status === 'MERGED' ? TARGET.id : null,
      });
      renderApp(incidentPath(DUPLICATE.id), { role: 'MUNICIPAL_OPERATOR', fetch: api(server) });

      await screen.findByRole('region', { name: 'Actions' });
      await screen.findByRole('region', { name: 'Reports' });
      expect(screen.queryByRole('form', { name: 'Merge into another incident' })).toBeNull();
      expect(server.requested.some((path) => path.endsWith('/merge-suggestions'))).toBe(false);
    },
  );
});
