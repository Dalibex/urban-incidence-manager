import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { act } from 'react';
import { describe, expect, it } from 'vitest';

import { createQueryClient } from '../query-client';
import { PATHS } from '../routing/access';
import { fakeApi, json, renderApp, userWith } from '../test-utils';

const ME = userWith('ADMINISTRATOR');

const USERS = [
  {
    id: ME.id,
    name: ME.name,
    email: ME.email,
    role: 'ADMINISTRATOR',
    enabled: true,
  },
  {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Pedro Gómez',
    email: 'pedro.gomez@example.com',
    role: 'TECHNICIAN',
    enabled: true,
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Rosa Díaz',
    email: 'rosa.diaz@example.com',
    role: 'CITIZEN',
    enabled: false,
  },
];

/** Answers the confirmation dialog that opened, by its title. */
async function answerDialog(title: string, button: string) {
  const dialog = await screen.findByRole('dialog', { name: title });
  await userEvent.click(within(dialog).getByRole('button', { name: button }));
}

/**
 * Checks that a message sits in a polite `role="status"` region, so it is announced, and returns
 * the container of the outcome: the message and its *Try again* button.
 */
function announced(message: HTMLElement): HTMLElement {
  const status = message.closest('[role="status"]');
  expect(status).not.toBeNull();
  return status!.parentElement!;
}

function page(content: unknown[]) {
  return json(200, {
    content,
    page: { number: 0, size: 20, totalElements: content.length, totalPages: 1 },
  });
}

function usersApi(requests: URLSearchParams[], extra: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'GET /users': (request) => {
      requests.push(new URL(request.url).searchParams);
      return page(USERS);
    },
    ...extra,
  });
}

describe('users screen', () => {
  it('lists the accounts with their role and status in words', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi([]) });

    const rows = within(await screen.findByRole('table'))
      .getAllByRole('row')
      .slice(1);
    expect(rows).toHaveLength(3);
    expect(rows[0]!.textContent).toContain('(you)');
    expect(rows[1]!.textContent).toContain('Technician');
    expect(rows[1]!.textContent).toContain('Active');
    expect(rows[2]!.textContent).toContain('Citizen');
    expect(rows[2]!.textContent).toContain('Deactivated');
  });

  // #491: the table scrolls sideways in a narrow window, and a keyboard can only scroll it if the
  // box takes the focus.
  it('puts the table in a focusable region named by its caption', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi([]) });

    const region = await screen.findByRole('region', { name: 'Users, by name' });
    expect(region.tabIndex).toBe(0);
    expect(within(region).getByRole('table')).toBeDefined();
  });

  it('counts the accounts of the list', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi([]) });

    expect((await screen.findByText('3 users')).getAttribute('role')).toBe('status');
  });

  // #382: a click on the row opens the editor; only the name and Close close it.
  it('opens the editor from a click on the row, which does not close it', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi([]) });
    const name = await screen.findByRole('button', { name: 'Edit Pedro Gómez' });
    const email = screen.getByText('pedro.gomez@example.com');

    const user = userEvent.setup();
    await user.keyboard('{Control>}');
    await user.click(email);
    await user.keyboard('{/Control}');
    expect(name.getAttribute('aria-expanded')).toBe('false');

    await userEvent.click(email);
    expect(name.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByLabelText('Name')).toBeDefined();

    await userEvent.click(email);
    expect(name.getAttribute('aria-expanded')).toBe('true');

    await userEvent.click(name);
    expect(name.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByLabelText('Name')).toBeNull();
  });

  it('filters by a role from the bar and keeps it in the address', async () => {
    const requests: URLSearchParams[] = [];
    const router = renderApp(`${PATHS.users}?page=2`, {
      role: 'ADMINISTRATOR',
      fetch: usersApi(requests),
    });

    await userEvent.click(await screen.findByRole('checkbox', { name: 'Technician' }));

    await waitFor(() => expect(requests.at(-1)!.getAll('role')).toEqual(['TECHNICIAN']));
    // Another filter gives other pages, so it starts on the first one.
    expect(router.state.location.search).toBe('?role=TECHNICIAN');
  });

  it('creates a staff account and shows the success after the answer', async () => {
    let sent: unknown = undefined;
    const requests: URLSearchParams[] = [];
    renderApp(PATHS.users, {
      role: 'ADMINISTRATOR',
      fetch: usersApi(requests, {
        'POST /users': async (request) => {
          sent = await request.json();
          return json(201, { ...USERS[1], id: '33333333-3333-4333-8333-333333333333' });
        },
      }),
    });

    await userEvent.click(await screen.findByRole('button', { name: 'New staff account' }));
    await userEvent.type(screen.getByLabelText(/^Name\*?$/), 'Ana Torres');
    await userEvent.type(screen.getByLabelText(/^Email\*?$/), 'ana.torres@example.com');
    await userEvent.type(screen.getByLabelText(/^Initial password\*?$/), 'correct-horse');
    await userEvent.selectOptions(screen.getByLabelText(/^Role\*?$/), 'Analyst');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByText(/Account created/)).toBeDefined();
    expect(sent).toEqual({
      name: 'Ana Torres',
      email: 'ana.torres@example.com',
      password: 'correct-horse',
      role: 'ANALYST',
    });
    expect((screen.getByLabelText(/^Name\*?$/) as HTMLInputElement).value).toBe('');
    // The list is read again after the creation.
    await waitFor(() => expect(requests.length).toBeGreaterThan(1));
  });

  it('shows the message of a 422 under its field and keeps what was typed', async () => {
    renderApp(PATHS.users, {
      role: 'ADMINISTRATOR',
      fetch: usersApi([], {
        'POST /users': () =>
          json(422, {
            status: 422,
            code: 'VALIDATION_FAILED',
            errors: [{ field: 'password', message: 'This password is too common.' }],
          }),
      }),
    });

    await userEvent.click(await screen.findByRole('button', { name: 'New staff account' }));
    await userEvent.type(screen.getByLabelText(/^Name\*?$/), 'Ana Torres');
    await userEvent.type(screen.getByLabelText(/^Email\*?$/), 'ana.torres@example.com');
    await userEvent.type(screen.getByLabelText(/^Initial password\*?$/), 'password1');
    await userEvent.selectOptions(screen.getByLabelText(/^Role\*?$/), 'Analyst');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    const message = await screen.findByText('This password is too common.');
    expect(
      screen.getByLabelText(/^Initial password\*?$/).getAttribute('aria-describedby'),
    ).toContain(message.id);
    expect(screen.queryByText(/Account created/)).toBeNull();
    expect((screen.getByLabelText(/^Name\*?$/) as HTMLInputElement).value).toBe('Ana Torres');
  });

  it('offers the auditor role to create an account and shows it chosen in the editor of one', async () => {
    const auditor = {
      id: '44444444-4444-4444-8444-444444444444',
      name: 'Alba Auditor',
      email: 'alba.auditor@example.com',
      role: 'AUDITOR',
      enabled: true,
    };
    renderApp(PATHS.users, {
      role: 'ADMINISTRATOR',
      fetch: fakeApi({ 'GET /users': () => page([auditor]) }),
    });

    await userEvent.click(await screen.findByRole('button', { name: 'New staff account' }));
    const created = within(screen.getByLabelText('Role'));
    expect(created.getByRole('option', { name: 'Auditor' })).toBeDefined();

    await userEvent.click(screen.getByRole('button', { name: 'Edit Alba Auditor' }));
    const editor = screen.getAllByLabelText('Role').at(-1) as HTMLSelectElement;
    expect(editor.value).toBe('AUDITOR');
  });

  it('sends only the changed field when an account is edited', async () => {
    let sent: unknown = undefined;
    renderApp(PATHS.users, {
      role: 'ADMINISTRATOR',
      fetch: usersApi([], {
        'PATCH /users/11111111-1111-4111-8111-111111111111': async (request) => {
          sent = await request.json();
          return json(200, { ...USERS[1], name: 'Pedro G.' });
        },
      }),
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Edit Pedro Gómez' }));
    const name = screen.getByLabelText(/^Name\*?$/);
    await userEvent.clear(name);
    await userEvent.type(name, 'Pedro G.');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Changes saved.')).toBeDefined();
    expect(sent).toEqual({ name: 'Pedro G.' });
  });

  it('does not offer to change the own role or to deactivate the own account', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi([]) });

    await userEvent.click(await screen.findByRole('button', { name: `Edit ${ME.name}` }));

    expect((screen.getByLabelText(/^Role\*?$/) as HTMLSelectElement).disabled).toBe(true);
    const deactivate = screen.getByRole('button', { name: 'Deactivate account' });
    expect(deactivate.getAttribute('aria-disabled')).toBe('true');
    expect(deactivate.getAttribute('aria-describedby')).not.toBeNull();
    expect(screen.getByText('You cannot deactivate your own account.')).toBeDefined();
    expect((screen.getByLabelText(/^Name\*?$/) as HTMLInputElement).disabled).toBe(false);
  });

  // #274: only the technician can resolve their incidents in progress, so the API keeps the account.
  it('says why a technician with incidents in progress keeps the account and the role', async () => {
    const inProgress = (action: string) =>
      `This technician has 1 incident in progress that only they can resolve: “Fallen tree”. ${action} once it is resolved.`;
    renderApp(PATHS.users, {
      role: 'ADMINISTRATOR',
      fetch: usersApi([], {
        'PATCH /users/11111111-1111-4111-8111-111111111111': async (request) => {
          const body = (await request.json()) as Record<string, unknown>;
          const field = 'enabled' in body ? 'enabled' : 'role';
          return json(422, {
            status: 422,
            code: 'VALIDATION_FAILED',
            errors: [
              {
                field,
                message: inProgress(
                  field === 'enabled' ? 'Deactivate the account' : 'Change the role',
                ),
              },
            ],
          });
        },
      }),
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Edit Pedro Gómez' }));
    await userEvent.click(screen.getByRole('button', { name: 'Deactivate account' }));
    await answerDialog('Deactivate Pedro Gómez?', 'Deactivate account');

    expect(await screen.findByText(inProgress('Deactivate the account'))).toBeDefined();
    expect(screen.queryByText('Account deactivated.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Deactivate account' })).toBeDefined();

    await userEvent.selectOptions(screen.getByLabelText(/^Role\*?$/), 'Municipal operator');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await answerDialog('Change the role of Pedro Gómez?', 'Change role');

    const message = await screen.findByText(inProgress('Change the role'));
    expect(screen.getByLabelText(/^Role\*?$/).getAttribute('aria-describedby')).toContain(
      message.id,
    );
    expect(screen.queryByText('Changes saved.')).toBeNull();
  });

  describe('after the first answer', () => {
    const PEDRO = USERS[1]!;
    const PEDRO_PATH = `PATCH /users/${PEDRO.id}`;

    async function fillCreateForm() {
      await userEvent.click(await screen.findByRole('button', { name: 'New staff account' }));
      await userEvent.type(screen.getByLabelText(/^Name\*?$/), 'Ana Torres');
      await userEvent.type(screen.getByLabelText(/^Email\*?$/), 'ana.torres@example.com');
      await userEvent.type(screen.getByLabelText(/^Initial password\*?$/), 'correct-horse');
      await userEvent.selectOptions(screen.getByLabelText(/^Role\*?$/), 'Analyst');
    }

    // Another administrator renamed the account: the answer carries it, and it is not our change.
    it('does not send back a change another administrator made, seen in an answer', async () => {
      const bodies: unknown[] = [];
      renderApp(PATHS.users, {
        role: 'ADMINISTRATOR',
        fetch: usersApi([], {
          [PEDRO_PATH]: async (request) => {
            const body = (await request.json()) as Record<string, unknown>;
            bodies.push(body);
            return json(200, {
              ...PEDRO,
              name: 'Peter',
              ...(body.enabled === false && { enabled: false }),
              ...(typeof body.role === 'string' && { role: body.role }),
            });
          },
        }),
      });

      await userEvent.click(await screen.findByRole('button', { name: 'Edit Pedro Gómez' }));
      await userEvent.click(screen.getByRole('button', { name: 'Deactivate account' }));
      await answerDialog('Deactivate Pedro Gómez?', 'Deactivate account');
      await screen.findByText('Account deactivated.');

      expect((screen.getByLabelText(/^Name\*?$/) as HTMLInputElement).value).toBe('Peter');
      // Nothing differs from the account as the answer left it, so there is nothing to send.
      await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      announced(await screen.findByText('Nothing to save. Change the name or the role first.'));

      await userEvent.selectOptions(screen.getByLabelText(/^Role\*?$/), 'Analyst');
      await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      await answerDialog('Change the role of Peter?', 'Change role');
      await screen.findByText('Changes saved.');
      expect(bodies).toEqual([{ enabled: false }, { role: 'ANALYST' }]);
    });

    it('keeps the panel and its result when the change takes the row out of the filters', async () => {
      let changed = false;
      renderApp(`${PATHS.users}?role=TECHNICIAN`, {
        role: 'ADMINISTRATOR',
        fetch: fakeApi({
          'GET /users': () => page(changed ? [] : [PEDRO]),
          [PEDRO_PATH]: () => {
            changed = true;
            return json(200, { ...PEDRO, role: 'ANALYST' });
          },
        }),
      });

      await userEvent.click(await screen.findByRole('button', { name: 'Edit Pedro Gómez' }));
      await userEvent.selectOptions(screen.getByLabelText(/^Role\*?$/), 'Analyst');
      await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      await answerDialog('Change the role of Pedro Gómez?', 'Change role');

      expect(await screen.findByText('Changes saved.')).toBeDefined();
      expect(document.activeElement).not.toBe(document.body);

      await userEvent.click(screen.getByRole('button', { name: 'Close' }));

      expect(await screen.findByText('No users match these filters')).toBeDefined();
      expect(document.activeElement).not.toBe(document.body);
    });

    it('keeps the focus on Try again while it tries again', async () => {
      let answer: (response: Response) => void = () => undefined;
      let calls = 0;
      renderApp(PATHS.users, {
        role: 'ADMINISTRATOR',
        fetch: usersApi([], {
          'POST /users': () => {
            calls += 1;
            return calls === 1
              ? json(503, { status: 503 })
              : new Promise<Response>((resolve) => {
                  answer = resolve;
                });
          },
        }),
      });
      await fillCreateForm();
      await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

      const retry = await screen.findByRole('button', { name: 'Try again' });
      retry.focus();
      await userEvent.keyboard('{Enter}');

      // aria-disabled, not disabled: a browser would move the focus of a disabled button to the page.
      const trying = screen.getByRole('button', { name: 'Try again' });
      await waitFor(() => expect(trying.getAttribute('aria-disabled')).toBe('true'));
      expect(trying.hasAttribute('disabled')).toBe(false);
      expect(document.activeElement).toBe(trying);
      await userEvent.click(trying);
      expect(calls).toBe(2);
      // What was typed cannot change while the request goes.
      expect((screen.getByLabelText(/^Name\*?$/) as HTMLInputElement).readOnly).toBe(true);

      await act(async () => answer(json(201, PEDRO)));
      expect(await screen.findByText(/Account created/)).toBeDefined();
      expect(document.activeElement).not.toBe(document.body);
    });

    it('offers no retry when the administrator is no longer allowed', async () => {
      renderApp(PATHS.users, {
        role: 'ADMINISTRATOR',
        fetch: usersApi([], { 'POST /users': () => json(403, { status: 403 }) }),
      });
      await fillCreateForm();
      await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

      const outcome = announced(
        await screen.findByText(/You are no longer allowed to manage users\./),
      );
      expect(within(outcome).queryByRole('button', { name: 'Try again' })).toBeNull();
    });
  });

  // #276 B: a reload of the list in the background fails, for example when the administrator comes
  // back to the tab with the backend down; the open editor and what was typed in it stay.
  it('keeps the list and an open editor when a reload fails, with a notice', async () => {
    let failing = false;
    const queryClient = createQueryClient({ retryDelay: 0 });
    renderApp(PATHS.users, {
      role: 'ADMINISTRATOR',
      fetch: fakeApi({ 'GET /users': () => (failing ? json(503, { status: 503 }) : page(USERS)) }),
      queryClient,
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Pedro Gómez' }));
    const name = screen.getByLabelText(/^Name\*?$/);
    await userEvent.clear(name);
    await userEvent.type(name, 'Pedro Gómez Ruiz');

    failing = true;
    await queryClient.refetchQueries({ queryKey: ['users'] });

    const notice = await screen.findByRole('alert');
    expect(notice.textContent).toContain('The users could not be refreshed.');
    expect(screen.getByRole('table')).toBeDefined();
    expect(screen.getByLabelText(/^Name\*?$/)).toHaveProperty('value', 'Pedro Gómez Ruiz');

    failing = false;
    await userEvent.click(within(notice).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(screen.getByLabelText(/^Name\*?$/)).toHaveProperty('value', 'Pedro Gómez Ruiz');
  });
});

describe('the editor of an account that leaves the list', () => {
  it('lets the rows open again when the edited row is gone after a reload', async () => {
    let rows = USERS;
    const queryClient = createQueryClient({ retryDelay: 0 });
    renderApp(PATHS.users, {
      role: 'ADMINISTRATOR',
      fetch: fakeApi({ 'GET /users': () => page(rows) }),
      queryClient,
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Pedro Gómez' }));

    rows = [USERS[0]!, USERS[2]!];
    await queryClient.refetchQueries({ queryKey: ['users'] });
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Edit Pedro Gómez' })).toBeNull(),
    );

    expect(screen.queryByLabelText(/^Name\*?$/)).toBeNull();
    expect(primaryButtons()).toEqual(['New staff account']);
    // The row is back: its editor does not reopen by itself.
    rows = USERS;
    await queryClient.refetchQueries({ queryKey: ['users'] });
    expect(await screen.findByRole('button', { name: 'Edit Pedro Gómez' })).toBeDefined();
    expect(screen.queryByLabelText(/^Name\*?$/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Edit Rosa Díaz' }));
    expect(await screen.findByRole('heading', { name: 'Edit Rosa Díaz' })).toBeDefined();
  });
});

describe('new staff account button', () => {
  it('is not shown while the form is open, and gets the focus back when it closes', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi([]) });

    await userEvent.click(await screen.findByRole('button', { name: 'New staff account' }));

    expect(screen.queryByRole('button', { name: 'New staff account' })).toBeNull();
    expect(screen.getByRole('form', { name: 'New staff account' })).toBeDefined();

    await userEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(screen.queryByRole('form', { name: 'New staff account' })).toBeNull();
    const button = await screen.findByRole('button', { name: 'New staff account' });
    await waitFor(() => expect(document.activeElement).toBe(button));
  });
});

/** The labels of the primary buttons on screen: `Button`, not the names that open a row. */
function primaryButtons(): string[] {
  return screen
    .getAllByRole('button')
    .filter((button) => /_button_\w+ _primary_/.test(button.className))
    .map((button) => button.querySelector('span')?.textContent ?? button.textContent ?? '');
}

describe('one primary button per view', () => {
  it('is New staff account when nothing is open', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi([]) });
    await screen.findByRole('button', { name: 'Edit Pedro Gómez' });

    expect(primaryButtons()).toEqual(['New staff account']);
  });

  it('is Save changes when an account is open', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi([]) });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Pedro Gómez' }));

    expect(primaryButtons()).toEqual(['Save changes']);
    expect(screen.getByRole('button', { name: 'New staff account' }).className).toContain(
      '_secondary_',
    );
  });

  it('is Create account when the form is open', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi([]) });
    await userEvent.click(await screen.findByRole('button', { name: 'New staff account' }));

    expect(primaryButtons()).toEqual(['Create account']);
  });

  it('is Create account when the form and an account are both open', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi([]) });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Pedro Gómez' }));
    await userEvent.click(screen.getByRole('button', { name: 'New staff account' }));

    expect(primaryButtons()).toEqual(['Create account']);
    expect(screen.getByRole('button', { name: 'Save changes' }).className).toContain('_secondary_');
  });

  it('goes back to New staff account when the open editor is closed', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi([]) });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Pedro Gómez' }));
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(primaryButtons()).toEqual(['New staff account']);
  });

  it('goes back to Save changes when the form closes with an account open', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi([]) });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Pedro Gómez' }));
    await userEvent.click(screen.getByRole('button', { name: 'New staff account' }));
    const form = screen.getByRole('form', { name: 'New staff account' });
    await userEvent.click(within(form).getByRole('button', { name: 'Close' }));

    expect(primaryButtons()).toEqual(['Save changes']);
  });
});
