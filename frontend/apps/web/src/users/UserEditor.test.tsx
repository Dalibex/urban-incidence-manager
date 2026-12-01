import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { PATHS } from '../routing/access';
import { fakeApi, json, renderApp, userWith } from '../test-utils';

// The edit panel of the Users screen after #385: confirmations before a role change and a
// deactivation, the message when there is nothing to save, and the busy state of the buttons.

const ME = userWith('ADMINISTRATOR');

const PEDRO = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Pedro Gómez',
  email: 'pedro.gomez@example.com',
  role: 'TECHNICIAN',
  enabled: true,
};

const ROSA = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Rosa Díaz',
  email: 'rosa.diaz@example.com',
  role: 'ANALYST',
  enabled: false,
};

const CARLA = {
  id: '44444444-4444-4444-8444-444444444444',
  name: 'Carla Ruiz',
  email: 'carla.ruiz@example.com',
  role: 'CITIZEN',
  enabled: true,
};

const USERS = [{ ...ME, role: 'ADMINISTRATOR', enabled: true }, PEDRO, ROSA, CARLA];

type Answer = Parameters<typeof fakeApi>[0][string];

function usersApi(extra: Record<string, Answer> = {}) {
  return fakeApi({
    'GET /users': () =>
      json(200, {
        content: USERS,
        page: { number: 0, size: 20, totalElements: USERS.length, totalPages: 1 },
      }),
    ...extra,
  });
}

function patches(fetch: ReturnType<typeof fakeApi>) {
  return fetch.mock.calls.filter(([request]) => request.method === 'PATCH');
}

/** Answers PATCH for `id`, recording the bodies; the answer is the account with the body applied. */
function patchRecorder(user: typeof PEDRO) {
  const bodies: unknown[] = [];
  const answer: Answer = async (request) => {
    const body = (await request.json()) as Record<string, unknown>;
    bodies.push(body);
    return json(200, { ...user, ...body });
  };
  return { bodies, answers: { [`PATCH /users/${user.id}`]: answer } };
}

async function openEditor(name: string) {
  await userEvent.click(await screen.findByRole('button', { name: `Edit ${name}` }));
}

/** jsdom does not turn Escape into the `cancel` event of a modal dialog, so it is fired as is. */
function pressEscapeOn(dialog: HTMLElement) {
  fireEvent(dialog, new Event('cancel', { cancelable: true }));
}

describe('role change in the user editor', () => {
  it('asks first, naming the new and the old role', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi() });

    await openEditor('Pedro Gómez');
    await userEvent.selectOptions(screen.getByLabelText(/^Role$/), 'Analyst');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    const dialog = await screen.findByRole('dialog', { name: 'Change the role of Pedro Gómez?' });
    expect(dialog.textContent).toContain('Pedro Gómez becomes Analyst and stops being Technician.');
  });

  it('sends the role once, and only the role, when it is confirmed', async () => {
    const { bodies, answers } = patchRecorder(PEDRO);
    const fetch = usersApi(answers);
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch });

    await openEditor('Pedro Gómez');
    await userEvent.selectOptions(screen.getByLabelText(/^Role$/), 'Analyst');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(patches(fetch)).toHaveLength(0);
    const dialog = await screen.findByRole('dialog', { name: 'Change the role of Pedro Gómez?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change role' }));

    expect(await screen.findByText('Changes saved.')).toBeDefined();
    expect(bodies).toEqual([{ role: 'ANALYST' }]);
  });

  it('sends the name together with the role in the same request', async () => {
    const { bodies, answers } = patchRecorder(PEDRO);
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi(answers) });

    await openEditor('Pedro Gómez');
    const name = screen.getByLabelText(/^Name\*?$/);
    await userEvent.clear(name);
    await userEvent.type(name, 'Pedro G.');
    await userEvent.selectOptions(screen.getByLabelText(/^Role$/), 'Analyst');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change the role of Pedro Gómez?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change role' }));

    expect(await screen.findByText('Changes saved.')).toBeDefined();
    expect(bodies).toEqual([{ name: 'Pedro G.', role: 'ANALYST' }]);
  });

  it('sends nothing on Cancel and keeps the typed name and role', async () => {
    const fetch = usersApi();
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch });

    await openEditor('Pedro Gómez');
    const name = screen.getByLabelText(/^Name\*?$/);
    await userEvent.clear(name);
    await userEvent.type(name, 'Pedro G.');
    await userEvent.selectOptions(screen.getByLabelText(/^Role$/), 'Analyst');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change the role of Pedro Gómez?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(patches(fetch)).toHaveLength(0);
    expect((screen.getByLabelText(/^Name\*?$/) as HTMLInputElement).value).toBe('Pedro G.');
    expect((screen.getByLabelText(/^Role$/) as HTMLSelectElement).value).toBe('ANALYST');
  });

  it('sends nothing on Escape and keeps the typed values', async () => {
    const fetch = usersApi();
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch });

    await openEditor('Pedro Gómez');
    await userEvent.selectOptions(screen.getByLabelText(/^Role$/), 'Analyst');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    pressEscapeOn(await screen.findByRole('dialog', { name: 'Change the role of Pedro Gómez?' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(patches(fetch)).toHaveLength(0);
    expect((screen.getByLabelText(/^Role$/) as HTMLSelectElement).value).toBe('ANALYST');
  });

  it('saves a change of the name alone without asking', async () => {
    const { bodies, answers } = patchRecorder(PEDRO);
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi(answers) });

    await openEditor('Pedro Gómez');
    const name = screen.getByLabelText(/^Name\*?$/);
    await userEvent.clear(name);
    await userEvent.type(name, 'Pedro G.');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Changes saved.')).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(bodies).toEqual([{ name: 'Pedro G.' }]);
  });
});

describe('nothing to save in the user editor', () => {
  it('says so, sends nothing, and clears the message once a field is edited', async () => {
    const fetch = usersApi();
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch });

    await openEditor('Pedro Gómez');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(screen.getByText('Nothing to save. Change the name or the role first.')).toBeDefined();
    expect(patches(fetch)).toHaveLength(0);

    await userEvent.type(screen.getByLabelText(/^Name\*?$/), 'x');

    expect(screen.queryByText('Nothing to save. Change the name or the role first.')).toBeNull();
  });

  it('clears the message when the role is changed', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi() });

    await openEditor('Pedro Gómez');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await userEvent.selectOptions(screen.getByLabelText(/^Role$/), 'Analyst');

    expect(screen.queryByText(/Nothing to save/)).toBeNull();
  });
});

describe('deactivation in the user editor', () => {
  it('opens a dialog with the focus on Keep it active', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi() });

    await openEditor('Pedro Gómez');
    await userEvent.click(screen.getByRole('button', { name: 'Deactivate account' }));

    const dialog = await screen.findByRole('dialog', { name: 'Deactivate Pedro Gómez?' });
    expect(document.activeElement).toBe(
      within(dialog).getByRole('button', { name: 'Keep it active' }),
    );
  });

  it('sends one request on a double click, shows it busy, and focuses Reactivate afterwards', async () => {
    let answer: (response: Response) => void = () => undefined;
    const bodies: unknown[] = [];
    const fetch = usersApi({
      [`PATCH /users/${PEDRO.id}`]: async (request) => {
        bodies.push(await request.json());
        return new Promise<Response>((resolve) => {
          answer = resolve;
        });
      },
    });
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch });

    await openEditor('Pedro Gómez');
    await userEvent.click(screen.getByRole('button', { name: 'Deactivate account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Deactivate Pedro Gómez?' });
    await userEvent.dblClick(within(dialog).getByRole('button', { name: 'Deactivate account' }));

    const busy = await screen.findByRole('button', { name: 'Deactivate account' });
    await waitFor(() => expect(busy.getAttribute('aria-busy')).toBe('true'));
    expect(busy.textContent).toContain('Deactivating…');
    answer(json(200, { ...PEDRO, enabled: false }));

    expect(await screen.findByText('Account deactivated.')).toBeDefined();
    const reactivate = screen.getByRole('button', { name: 'Reactivate account' });
    await waitFor(() => expect(document.activeElement).toBe(reactivate));
    expect(bodies).toEqual([{ enabled: false }]);
    expect(patches(fetch)).toHaveLength(1);
  });

  it('cancels with Escape and sends nothing', async () => {
    const fetch = usersApi();
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch });

    await openEditor('Pedro Gómez');
    await userEvent.click(screen.getByRole('button', { name: 'Deactivate account' }));
    pressEscapeOn(await screen.findByRole('dialog', { name: 'Deactivate Pedro Gómez?' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(patches(fetch)).toHaveLength(0);
  });

  it('is unavailable for the own account, with its reason, and opens nothing when pressed', async () => {
    const fetch = usersApi();
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch });

    await openEditor(ME.name);
    const deactivate = screen.getByRole('button', { name: 'Deactivate account' });
    await userEvent.click(deactivate);

    expect(deactivate.getAttribute('aria-disabled')).toBe('true');
    const reason = screen.getByText('You cannot deactivate your own account.');
    expect(deactivate.getAttribute('aria-describedby')).toBe(reason.id);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(patches(fetch)).toHaveLength(0);
  });

  it('reactivates without a dialog, sending only enabled', async () => {
    const { bodies, answers } = patchRecorder(ROSA);
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi(answers) });

    await openEditor('Rosa Díaz');
    await userEvent.click(screen.getByRole('button', { name: 'Reactivate account' }));

    expect(await screen.findByText('Account reactivated.')).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(bodies).toEqual([{ enabled: true }]);
  });
});

/** Checks that a message sits in a polite `role="status"` region, and returns its outcome container. */
function announced(message: HTMLElement): HTMLElement {
  const status = message.closest('[role="status"]');
  expect(status).not.toBeNull();
  return status!.parentElement!;
}

const SERVER_ERROR: Answer = () => json(500, { status: 500 });

/** Answers each request with the next answer, and with the last one from then on. */
function inTurn(...answers: Answer[]): Answer {
  return (request) => (answers.length > 1 ? answers.shift()! : answers[0]!)(request);
}

async function rename(to: string) {
  const name = screen.getByLabelText(/^Name\*?$/);
  await userEvent.clear(name);
  await userEvent.type(name, to);
}

describe('buttons of the user editor while another request is on its way', () => {
  it('makes Deactivate unavailable while the details are saving, and says why', async () => {
    const fetch = usersApi({ [`PATCH /users/${PEDRO.id}`]: () => new Promise<Response>(() => {}) });
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch });

    await openEditor('Pedro Gómez');
    await rename('Pedro G.');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(patches(fetch)).toHaveLength(1));

    const deactivate = screen.getByRole('button', { name: 'Deactivate account' });
    await userEvent.click(deactivate);

    expect(deactivate.getAttribute('aria-disabled')).toBe('true');
    expect(deactivate.getAttribute('aria-describedby')).not.toBeNull();
    expect(screen.getByText('Wait until the changes are saved.')).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(patches(fetch)).toHaveLength(1);
  });

  it('makes Reactivate unavailable while the details are saving, and says why', async () => {
    const fetch = usersApi({ [`PATCH /users/${ROSA.id}`]: () => new Promise<Response>(() => {}) });
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch });

    await openEditor('Rosa Díaz');
    await rename('Rosa D.');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(patches(fetch)).toHaveLength(1));

    const reactivate = screen.getByRole('button', { name: 'Reactivate account' });
    await userEvent.click(reactivate);

    expect(reactivate.getAttribute('aria-disabled')).toBe('true');
    expect(reactivate.getAttribute('aria-describedby')).not.toBeNull();
    expect(screen.getByText('Wait until the changes are saved.')).toBeDefined();
    expect(patches(fetch)).toHaveLength(1);
  });

  it('makes Save changes unavailable while the access change is saving, and says why', async () => {
    const fetch = usersApi({ [`PATCH /users/${PEDRO.id}`]: () => new Promise<Response>(() => {}) });
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch });

    await openEditor('Pedro Gómez');
    await userEvent.click(screen.getByRole('button', { name: 'Deactivate account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Deactivate Pedro Gómez?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate account' }));
    await waitFor(() => expect(patches(fetch)).toHaveLength(1));
    await rename('Pedro G.');

    const save = screen.getByRole('button', { name: 'Save changes' });
    await userEvent.click(save);

    expect(save.getAttribute('aria-disabled')).toBe('true');
    expect(save.getAttribute('aria-describedby')).not.toBeNull();
    expect(screen.getByText('Wait until the account is deactivated.')).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(patches(fetch)).toHaveLength(1);
  });
});

describe('retrying a failed save in the user editor', () => {
  function failsThenSaves(bodies: unknown[]) {
    return usersApi({
      [`PATCH /users/${PEDRO.id}`]: inTurn(SERVER_ERROR, async (request) => {
        const body = (await request.json()) as Record<string, unknown>;
        bodies.push(body);
        return json(200, { ...PEDRO, ...body });
      }),
    });
  }

  it('asks again when the role was changed after the failure, then sends both changes', async () => {
    const bodies: unknown[] = [];
    const fetch = failsThenSaves(bodies);
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch });

    await openEditor('Pedro Gómez');
    await rename('Pedro G.');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    const outcome = announced(
      await screen.findByText('The changes could not be saved. Try again in a moment.'),
    );
    await userEvent.selectOptions(screen.getByLabelText(/^Role$/), 'Analyst');
    await userEvent.click(within(outcome).getByRole('button', { name: 'Try again' }));

    const dialog = await screen.findByRole('dialog', { name: 'Change the role of Pedro Gómez?' });
    expect(patches(fetch)).toHaveLength(1);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change role' }));

    expect(await screen.findByText('Changes saved.')).toBeDefined();
    expect(bodies).toEqual([{ name: 'Pedro G.', role: 'ANALYST' }]);
  });

  it('sends a role that was already confirmed again without asking', async () => {
    const bodies: unknown[] = [];
    const fetch = failsThenSaves(bodies);
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch });

    await openEditor('Pedro Gómez');
    await userEvent.selectOptions(screen.getByLabelText(/^Role$/), 'Analyst');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change the role of Pedro Gómez?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change role' }));
    const outcome = announced(
      await screen.findByText('The changes could not be saved. Try again in a moment.'),
    );
    await userEvent.click(within(outcome).getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Changes saved.')).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(bodies).toEqual([{ role: 'ANALYST' }]);
    expect(patches(fetch)).toHaveLength(2);
  });
});

describe('focus of the user editor after a retry', () => {
  it('moves the focus to the name when the retry ends without a Try again', async () => {
    const fetch = usersApi({
      [`PATCH /users/${PEDRO.id}`]: inTurn(SERVER_ERROR, () => json(403, { status: 403 })),
    });
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch });

    await openEditor('Pedro Gómez');
    await rename('Pedro G.');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    const message = await screen.findByText(
      'The changes could not be saved. Try again in a moment.',
    );
    const region = message.closest('[role="status"]')!;
    await userEvent.click(within(announced(message)).getByRole('button', { name: 'Try again' }));

    await screen.findByText(/no longer allowed to manage users/);
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    // The message region was in the page before the new text arrived.
    expect(region.isConnected).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(screen.getByLabelText(/^Name\*?$/));
  });
});

describe('messages of the user editor', () => {
  it('says the new name is saved too when the dialog covers a name and a role change', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi() });

    await openEditor('Pedro Gómez');
    await rename('Pedro G.');
    await userEvent.selectOptions(screen.getByLabelText(/^Role$/), 'Analyst');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    const dialog = await screen.findByRole('dialog', { name: 'Change the role of Pedro Gómez?' });
    expect(dialog.textContent).toContain(
      'You can change it back at any time. The new name is saved too.',
    );
  });

  it('does not mention the name in the dialog when only the role changes', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi() });

    await openEditor('Pedro Gómez');
    await userEvent.selectOptions(screen.getByLabelText(/^Role$/), 'Analyst');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    const dialog = await screen.findByRole('dialog', { name: 'Change the role of Pedro Gómez?' });
    expect(dialog.textContent).not.toContain('The new name is saved too.');
  });

  it('says only the name can change on the own account', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi() });

    await openEditor(ME.name);
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    announced(await screen.findByText('Nothing to save. Change the name first.'));
  });

  it('says only the name can change on a citizen account', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi() });

    await openEditor('Carla Ruiz');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    announced(await screen.findByText('Nothing to save. Change the name first.'));
  });

  it('says nothing about an untouched name when it loses the focus', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi() });

    await openEditor('Pedro Gómez');
    await userEvent.tab();

    expect(screen.queryByText('Enter the name.')).toBeNull();
    expect(screen.getByLabelText(/^Name\*?$/).getAttribute('aria-invalid')).toBeNull();
  });

  it('removes the message of a blank name as soon as the name is typed in', async () => {
    const fetch = usersApi();
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch });

    await openEditor('Pedro Gómez');
    await userEvent.clear(screen.getByLabelText(/^Name\*?$/));
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(screen.getByText('Enter the name.')).toBeDefined();
    expect(patches(fetch)).toHaveLength(0);

    await userEvent.type(screen.getByLabelText(/^Name\*?$/), 'P');

    expect(screen.queryByText('Enter the name.')).toBeNull();
    expect(screen.getByLabelText(/^Name\*?$/).getAttribute('aria-invalid')).toBeNull();
  });
});

describe('reason of Save changes while a reactivation is on its way', () => {
  it('says to wait until the account is reactivated', async () => {
    const fetch = usersApi({ [`PATCH /users/${ROSA.id}`]: () => new Promise<Response>(() => {}) });
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch });

    await openEditor('Rosa Díaz');
    await userEvent.click(screen.getByRole('button', { name: 'Reactivate account' }));
    await waitFor(() => expect(patches(fetch)).toHaveLength(1));

    expect(screen.getByRole('button', { name: 'Save changes' }).getAttribute('aria-disabled')).toBe(
      'true',
    );
    expect(screen.getByText('Wait until the account is reactivated.')).toBeDefined();
  });
});
