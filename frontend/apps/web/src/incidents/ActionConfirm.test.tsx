import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { components } from '@urbanpulse/api-client';
import { describe, expect, it } from 'vitest';

import { incidentPath } from '../routing/access';
import { fakeApi, json, onePage, renderApp } from '../test-utils';

type Incident = components['schemas']['IncidentResponse'];
type Answer = () => Response | Promise<Response>;

/**
 * The confirmation before Reject, Close and Reopen (#383), and what an action form says to a 403,
 * a 429 and a second press while it sends. The rest of each action is in `ReportActions.test.tsx`
 * and `OperatorActions.test.tsx`.
 */

const REASON = 'The lamp belongs to a private estate; its owners must be told.';
const TOO_MANY = 'Too many changes in a short time. Wait a minute and try again.';
const FORBIDDEN = 'You cannot make this change on this incident.';

const REPORTED: Incident = {
  id: '3f1c2a9e-7b4d-4c1a-9e2f-5d6b7a8c9d0e',
  title: 'Street light off',
  description: 'The street light in front of number 12 has been off for three days.',
  status: 'REPORTED',
  priority: 'HIGH',
  priorityReason: 'The street is dark near a school.',
  category: { id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', name: 'Street lighting' },
  location: {
    latitude: 36.7213,
    longitude: -4.4214,
    accuracy: 12.5,
    address: 'Calle Larios 12',
    addressStatus: 'AVAILABLE' as const,
    addressSource: null,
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
  version: 2,
};
const RESOLVED: Incident = { ...REPORTED, status: 'RESOLVED', version: 6 };

type Path = 'rejection' | 'closure' | 'reopening' | 'validation';

interface Server {
  sent: Record<Path, unknown[]>;
}

function api(incident: Incident, server: Server, answers: Partial<Record<Path, Answer>> = {}) {
  const post = (path: Path) => async (request: Request) => {
    server.sent[path].push(await request.json());
    return answers[path]?.() ?? json(200, { ...incident, version: incident.version! + 1 });
  };
  return fakeApi({
    'GET /categories': () => json(200, [REPORTED.category]),
    [`GET /incidents/${REPORTED.id}`]: () => json(200, incident),
    [`GET /incidents/${REPORTED.id}/status-changes`]: () => json(200, onePage([])),
    [`GET /incidents/${REPORTED.id}/attachments`]: () => json(200, []),
    [`GET /incidents/${REPORTED.id}/urban-context`]: () =>
      json(200, { status: 'UNAVAILABLE', capturedAt: null, weather: null }),
    [`POST /incidents/${REPORTED.id}/rejection`]: post('rejection'),
    [`POST /incidents/${REPORTED.id}/closure`]: post('closure'),
    [`POST /incidents/${REPORTED.id}/reopening`]: post('reopening'),
    [`POST /incidents/${REPORTED.id}/validation`]: post('validation'),
  });
}

function newServer(): Server {
  return { sent: { rejection: [], closure: [], reopening: [], validation: [] } };
}

async function formOf(name: string) {
  const actions = within(await screen.findByRole('region', { name: 'Actions' }));
  return within(actions.getByRole('form', { name }));
}

function openDialog(): HTMLElement | null {
  return document.querySelector<HTMLElement>('dialog[open]');
}

async function dialogOpened(): Promise<HTMLElement> {
  return waitFor(() => {
    const open = openDialog();
    if (!open) {
      throw new Error('The dialog is not open.');
    }
    return open;
  });
}

describe('confirm before an action that is final or hard to undo (#383)', () => {
  describe('Reject', () => {
    async function openReject(server = newServer(), answers: Partial<Record<Path, Answer>> = {}) {
      renderApp(incidentPath(REPORTED.id), {
        role: 'MUNICIPAL_OPERATOR',
        fetch: api(REPORTED, server, answers),
      });
      return formOf('Reject');
    }

    it('does not open the dialog while the required reason is empty', async () => {
      const server = newServer();
      const reject = await openReject(server);

      await userEvent.click(reject.getByRole('button', { name: 'Reject the incident' }));

      expect(await reject.findByText('Write why it is rejected.')).toBeTruthy();
      expect(openDialog()).toBeNull();
      expect(server.sent.rejection).toEqual([]);
    });

    it('does not open the dialog for a reason of only spaces', async () => {
      const reject = await openReject();

      await userEvent.type(reject.getByLabelText(/^Reason for the citizen/), '   ');
      await userEvent.click(reject.getByRole('button', { name: 'Reject the incident' }));

      expect(await reject.findByText('Write why it is rejected.')).toBeTruthy();
      expect(openDialog()).toBeNull();
    });

    it('asks with its title and message, and starts on Cancel because it is destructive', async () => {
      const reject = await openReject();
      await userEvent.type(reject.getByLabelText(/^Reason for the citizen/), REASON);

      await userEvent.click(reject.getByRole('button', { name: 'Reject the incident' }));

      const asked = within(await dialogOpened());
      expect(asked.getByRole('heading', { name: 'Reject this incident?' })).toBeTruthy();
      expect(
        asked.getByText(
          'Rejecting is final: it cannot be reopened, and the citizen sees your reason.',
        ),
      ).toBeTruthy();
      expect(asked.getByRole('button', { name: 'Reject the incident' })).toBeTruthy();
      expect(document.activeElement).toBe(asked.getByRole('button', { name: 'Cancel' }));
    });

    it('sends nothing and keeps the reason when the dialog is cancelled', async () => {
      const server = newServer();
      const reject = await openReject(server);
      await userEvent.type(reject.getByLabelText(/^Reason for the citizen/), REASON);
      await userEvent.click(reject.getByRole('button', { name: 'Reject the incident' }));

      await userEvent.click(within(await dialogOpened()).getByRole('button', { name: 'Cancel' }));

      expect(openDialog()).toBeNull();
      expect(reject.getByLabelText(/^Reason for the citizen/)).toHaveProperty('value', REASON);
      expect(server.sent.rejection).toEqual([]);
    });

    it('sends nothing and keeps the reason when Escape closes the dialog', async () => {
      const server = newServer();
      const reject = await openReject(server);
      await userEvent.type(reject.getByLabelText(/^Reason for the citizen/), REASON);
      await userEvent.click(reject.getByRole('button', { name: 'Reject the incident' }));

      // jsdom does not turn the key into the `cancel` event of a browser.
      fireEvent(await dialogOpened(), new Event('cancel', { bubbles: false, cancelable: true }));

      await waitFor(() => expect(openDialog()).toBeNull());
      expect(reject.getByLabelText(/^Reason for the citizen/)).toHaveProperty('value', REASON);
      expect(server.sent.rejection).toEqual([]);
    });

    it('sends the reason once on a double click of Confirm', async () => {
      const server = newServer();
      const reject = await openReject(server);
      await userEvent.type(reject.getByLabelText(/^Reason for the citizen/), REASON);
      await userEvent.click(reject.getByRole('button', { name: 'Reject the incident' }));

      await userEvent.dblClick(
        within(await dialogOpened()).getByRole('button', { name: 'Reject the incident' }),
      );

      expect(await screen.findByText('Incident rejected.')).toBeTruthy();
      expect(server.sent.rejection).toEqual([{ version: REPORTED.version, reason: REASON }]);
    });

    it('can ask again after a cancel, and then sends', async () => {
      const server = newServer();
      const reject = await openReject(server);
      await userEvent.type(reject.getByLabelText(/^Reason for the citizen/), REASON);
      await userEvent.click(reject.getByRole('button', { name: 'Reject the incident' }));
      await userEvent.click(within(await dialogOpened()).getByRole('button', { name: 'Cancel' }));

      await userEvent.click(reject.getByRole('button', { name: 'Reject the incident' }));
      await userEvent.click(
        within(await dialogOpened()).getByRole('button', { name: 'Reject the incident' }),
      );

      await waitFor(() => expect(server.sent.rejection).toHaveLength(1));
    });
  });

  describe('Close', () => {
    async function openClose(server = newServer()) {
      renderApp(incidentPath(REPORTED.id), {
        role: 'MUNICIPAL_OPERATOR',
        fetch: api(RESOLVED, server),
      });
      return formOf('Verify and close');
    }

    it('asks with its title and message, and starts on Cancel because it is destructive', async () => {
      const close = await openClose();

      await userEvent.click(close.getByRole('button', { name: 'Close the incident' }));

      const asked = within(await dialogOpened());
      expect(asked.getByRole('heading', { name: 'Close this incident?' })).toBeTruthy();
      expect(
        asked.getByText(
          'Closing is final: it cannot be reopened, and the citizen sees it as closed.',
        ),
      ).toBeTruthy();
      expect(asked.getByRole('button', { name: 'Close the incident' })).toBeTruthy();
      expect(document.activeElement).toBe(asked.getByRole('button', { name: 'Cancel' }));
    });

    it('sends nothing when it is cancelled, and sends once on a double click of Confirm', async () => {
      const server = newServer();
      const close = await openClose(server);
      await userEvent.click(close.getByRole('button', { name: 'Close the incident' }));
      await userEvent.click(within(await dialogOpened()).getByRole('button', { name: 'Cancel' }));
      expect(server.sent.closure).toEqual([]);

      await userEvent.click(close.getByRole('button', { name: 'Close the incident' }));
      await userEvent.dblClick(
        within(await dialogOpened()).getByRole('button', { name: 'Close the incident' }),
      );

      expect(await screen.findByText('Incident closed.')).toBeTruthy();
      expect(server.sent.closure).toEqual([{ version: RESOLVED.version }]);
    });
  });

  describe('Reopen', () => {
    async function openReopen(server = newServer()) {
      renderApp(incidentPath(REPORTED.id), {
        role: 'MUNICIPAL_OPERATOR',
        fetch: api(RESOLVED, server),
      });
      return formOf('Reopen');
    }

    it('does not open the dialog while the required reason is empty', async () => {
      const server = newServer();
      const reopen = await openReopen(server);

      await userEvent.click(reopen.getByRole('button', { name: 'Reopen the incident' }));

      expect(await reopen.findByText('Write why the work is not well done.')).toBeTruthy();
      expect(openDialog()).toBeNull();
      expect(server.sent.reopening).toEqual([]);
    });

    it('asks with its title and message, and starts on Confirm because it is not destructive', async () => {
      const reopen = await openReopen();
      await userEvent.type(reopen.getByLabelText(/^Reason for reopening/), REASON);

      await userEvent.click(reopen.getByRole('button', { name: 'Reopen the incident' }));

      const asked = within(await dialogOpened());
      expect(asked.getByRole('heading', { name: 'Reopen this incident?' })).toBeTruthy();
      expect(
        asked.getByText(
          'Reopening cannot be undone: it has to be assigned and resolved again. The citizen sees it as reopened, not your reason.',
        ),
      ).toBeTruthy();
      expect(document.activeElement).toBe(
        asked.getByRole('button', { name: 'Reopen the incident' }),
      );
    });

    it('sends nothing and keeps the reason when it is cancelled', async () => {
      const server = newServer();
      const reopen = await openReopen(server);
      await userEvent.type(reopen.getByLabelText(/^Reason for reopening/), REASON);
      await userEvent.click(reopen.getByRole('button', { name: 'Reopen the incident' }));

      await userEvent.click(within(await dialogOpened()).getByRole('button', { name: 'Cancel' }));

      expect(openDialog()).toBeNull();
      expect(reopen.getByLabelText(/^Reason for reopening/)).toHaveProperty('value', REASON);
      expect(server.sent.reopening).toEqual([]);
    });
  });

  it('does not ask before a validation', async () => {
    const server = newServer();
    renderApp(incidentPath(REPORTED.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: api(REPORTED, server),
    });

    await userEvent.click(
      (await formOf('Validate')).getByRole('button', { name: 'Validate the incident' }),
    );

    await waitFor(() => expect(server.sent.validation).toHaveLength(1));
    expect(openDialog()).toBeNull();
  });
});

describe('what an action form says to a 403 and a 429 (#383)', () => {
  it.each([
    [403, FORBIDDEN],
    [429, TOO_MANY],
  ])('says so on a %i and keeps the reason to try again', async (status, message) => {
    const server = newServer();
    renderApp(incidentPath(REPORTED.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: api(REPORTED, server, { rejection: () => json(status, { status }) }),
    });
    const reject = await formOf('Reject');
    await userEvent.type(reject.getByLabelText(/^Reason for the citizen/), REASON);
    await userEvent.click(reject.getByRole('button', { name: 'Reject the incident' }));
    await userEvent.click(
      within(await dialogOpened()).getByRole('button', { name: 'Reject the incident' }),
    );

    expect(await reject.findByText(message)).toBeTruthy();
    expect(reject.getByLabelText(/^Reason for the citizen/)).toHaveProperty('value', REASON);
    expect(reject.queryByRole('button', { name: 'Reload the incident' })).toBeNull();
    expect(screen.queryByText('Incident rejected.')).toBeNull();
  });

  it.each([
    [403, FORBIDDEN],
    [429, TOO_MANY],
  ])('says so on a %i of an action without a reason', async (status, message) => {
    renderApp(incidentPath(REPORTED.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: api(REPORTED, newServer(), { validation: () => json(status, { status }) }),
    });
    const validate = await formOf('Validate');

    await userEvent.click(validate.getByRole('button', { name: 'Validate the incident' }));

    expect(await validate.findByText(message)).toBeTruthy();
  });
});

describe('a busy action form (#383)', () => {
  it('keeps the submit label as its name while it sends, and ignores a second press', async () => {
    const server = newServer();
    let respond: (response: Response) => void = () => {};
    renderApp(incidentPath(REPORTED.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: api(REPORTED, server, {
        validation: () => new Promise<Response>((resolve) => (respond = resolve)),
      }),
    });
    const validate = await formOf('Validate');

    await userEvent.click(validate.getByRole('button', { name: 'Validate the incident' }));

    const busy = await validate.findByRole('button', { name: 'Validate the incident' });
    await waitFor(() => expect(busy.getAttribute('aria-busy')).toBe('true'));
    expect(busy.getAttribute('aria-disabled')).toBe('true');
    expect(busy.textContent).toContain('Validating…');
    await userEvent.click(busy);
    expect(server.sent.validation).toHaveLength(1);

    respond(json(200, { ...REPORTED, status: 'VALIDATED', version: 3 }));
    expect(await screen.findByText('Incident validated: it can be assigned now.')).toBeTruthy();
  });

  it('stays focusable and described by its reason while blocked, and sends nothing', async () => {
    const server = newServer();
    renderApp(incidentPath(REPORTED.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: api({ ...REPORTED, category: null, priority: null }, server),
    });
    const validate = await formOf('Validate');

    const button = validate.getByRole('button', { name: 'Validate the incident' });
    button.focus();
    await userEvent.click(button);
    await userEvent.keyboard('{Enter}');

    expect(document.activeElement).toBe(button);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button).toHaveProperty('disabled', false);
    expect(
      screen.getByRole('button', {
        name: 'Validate the incident',
        description: 'Set its category and priority in Classification and save them first.',
      }),
    ).toBe(button);
    expect(server.sent.validation).toEqual([]);
  });
});
