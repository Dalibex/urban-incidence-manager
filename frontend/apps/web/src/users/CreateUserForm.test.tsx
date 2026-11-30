import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { PATHS } from '../routing/access';
import { fakeApi, json, renderApp, userWith } from '../test-utils';

type Answer = Parameters<typeof fakeApi>[0][string];

// The form of a new staff account after #385: the checks when a field loses the focus, the focus
// that goes to the first mistake, and the single request of a double press.

const ME = userWith('ADMINISTRATOR');

function usersApi(extra: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'GET /users': () =>
      json(200, {
        content: [{ ...ME, role: 'ADMINISTRATOR', enabled: true }],
        page: { number: 0, size: 20, totalElements: 1, totalPages: 1 },
      }),
    ...extra,
  });
}

async function openForm() {
  await userEvent.click(await screen.findByRole('button', { name: 'New staff account' }));
}

const NAME = /^Name\*?$/;
const EMAIL = /^Email\*?$/;
const PASSWORD = /^Initial password\*?$/;

describe('new staff account form', () => {
  it('starts with the focus on the name', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi() });

    await openForm();

    expect(document.activeElement).toBe(screen.getByLabelText(NAME));
  });

  it('says what is missing in an empty required field when it loses the focus', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi() });
    await openForm();
    // The field shows its message only once it was typed in.
    await userEvent.type(screen.getByLabelText(NAME), 'a');
    await userEvent.clear(screen.getByLabelText(NAME));
    await userEvent.tab();

    const name = screen.getByLabelText(NAME);
    const message = screen.getByText('Enter the name.');
    expect(name.getAttribute('aria-invalid')).toBe('true');
    expect(name.getAttribute('aria-describedby')).toContain(message.id);
  });

  it('says nothing when an untouched field loses the focus', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi() });
    await openForm();

    await userEvent.tab();

    expect(screen.queryByText('Enter the name.')).toBeNull();
    expect(screen.getByLabelText(NAME).getAttribute('aria-invalid')).toBeNull();
  });

  it('says the email is missing when it loses the focus empty', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi() });
    await openForm();

    await userEvent.type(screen.getByLabelText(EMAIL), 'a');
    await userEvent.clear(screen.getByLabelText(EMAIL));
    await userEvent.tab();

    expect(screen.getByText('Enter the email.')).toBeDefined();
  });

  it('says a short password is too short when it loses the focus', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi() });
    await openForm();

    await userEvent.type(screen.getByLabelText(PASSWORD), 'short');
    await userEvent.tab();

    expect(screen.getByText('The password needs at least 8 characters.')).toBeDefined();
  });

  it('removes the message as soon as the field is fixed', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi() });
    await openForm();
    await userEvent.type(screen.getByLabelText(NAME), 'a');
    await userEvent.clear(screen.getByLabelText(NAME));
    await userEvent.tab();
    expect(screen.getByText('Enter the name.')).toBeDefined();

    await userEvent.type(screen.getByLabelText(NAME), 'Ana');

    expect(screen.queryByText('Enter the name.')).toBeNull();
    expect(screen.getByLabelText(NAME).getAttribute('aria-invalid')).toBeNull();
  });

  it('sends nothing and moves the focus to the first invalid field on submit', async () => {
    const fetch = usersApi();
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch });
    await openForm();
    await userEvent.type(screen.getByLabelText(NAME), 'Ana Torres');

    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(document.activeElement).toBe(screen.getByLabelText(EMAIL));
    expect(screen.getByText('Enter the email.')).toBeDefined();
    expect(screen.getByText('The password needs at least 8 characters.')).toBeDefined();
    expect(screen.getByText('Choose a role.')).toBeDefined();
    // Only the list was requested.
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('puts the focus on the role when it is the only mistake', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi() });
    await openForm();
    await userEvent.type(screen.getByLabelText(NAME), 'Ana Torres');
    await userEvent.type(screen.getByLabelText(EMAIL), 'ana.torres@example.com');
    await userEvent.type(screen.getByLabelText(PASSWORD), 'correct-horse');

    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(document.activeElement).toBe(screen.getByLabelText(/^Role\*?$/));
    expect(screen.getByText('Choose a role.')).toBeDefined();
  });

  it('sends one request on a double press and keeps the button name while it is busy', async () => {
    let answer: (response: Response) => void = () => undefined;
    let sent = 0;
    renderApp(PATHS.users, {
      role: 'ADMINISTRATOR',
      fetch: usersApi({
        'POST /users': () => {
          sent += 1;
          return new Promise<Response>((resolve) => {
            answer = resolve;
          });
        },
      }),
    });
    await openForm();
    await userEvent.type(screen.getByLabelText(NAME), 'Ana Torres');
    await userEvent.type(screen.getByLabelText(EMAIL), 'ana.torres@example.com');
    await userEvent.type(screen.getByLabelText(PASSWORD), 'correct-horse');
    await userEvent.selectOptions(screen.getByLabelText(/^Role\*?$/), 'Analyst');

    await userEvent.dblClick(screen.getByRole('button', { name: 'Create account' }));

    const creating = screen.getByRole('button', { name: 'Create account' });
    await waitFor(() => expect(creating.getAttribute('aria-busy')).toBe('true'));
    answer(
      json(201, {
        id: '33333333-3333-4333-8333-333333333333',
        name: 'Ana Torres',
        email: 'ana.torres@example.com',
        role: 'ANALYST',
        enabled: true,
      }),
    );

    expect(await screen.findByText(/Account created/)).toBeDefined();
    expect(sent).toBe(1);
  });

  it('says nothing about an untouched email or password when they lose the focus', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi() });
    await openForm();

    await userEvent.click(screen.getByLabelText(EMAIL));
    await userEvent.tab();
    await userEvent.tab();

    expect(screen.queryByText('Enter the email.')).toBeNull();
    expect(screen.queryByText(/The password needs at least/)).toBeNull();
  });

  it('removes the message of each field from a submit as soon as that field is edited', async () => {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi() });
    await openForm();
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByText('Enter the name.')).toBeDefined();
    expect(screen.getByText('Enter the email.')).toBeDefined();
    expect(screen.getByText('The password needs at least 8 characters.')).toBeDefined();
    expect(screen.getByText('Choose a role.')).toBeDefined();

    await userEvent.type(screen.getByLabelText(NAME), 'A');
    expect(screen.queryByText('Enter the name.')).toBeNull();
    expect(screen.getByText('Enter the email.')).toBeDefined();

    await userEvent.type(screen.getByLabelText(EMAIL), 'a');
    expect(screen.queryByText('Enter the email.')).toBeNull();
    expect(screen.getByText('The password needs at least 8 characters.')).toBeDefined();

    await userEvent.type(screen.getByLabelText(PASSWORD), 'x');
    expect(screen.queryByText('The password needs at least 8 characters.')).toBeNull();
    expect(screen.getByText('Choose a role.')).toBeDefined();

    await userEvent.selectOptions(screen.getByLabelText(/^Role\*?$/), 'Analyst');
    expect(screen.queryByText('Choose a role.')).toBeNull();
  });
});

describe('focus of the new staff account form after a retry', () => {
  const NO_NETWORK: Answer = () => {
    throw new TypeError('Failed to fetch');
  };

  /** Answers each request with the next answer, and with the last one from then on. */
  function inTurn(...answers: Answer[]): Answer {
    return (request) => (answers.length > 1 ? answers.shift()! : answers[0]!)(request);
  }

  async function fillAndFail(post: Answer) {
    renderApp(PATHS.users, { role: 'ADMINISTRATOR', fetch: usersApi({ 'POST /users': post }) });
    await openForm();
    await userEvent.type(screen.getByLabelText(NAME), 'Ana Torres');
    await userEvent.type(screen.getByLabelText(EMAIL), 'ana.torres@example.com');
    await userEvent.type(screen.getByLabelText(PASSWORD), 'correct-horse');
    await userEvent.selectOptions(screen.getByLabelText(/^Role\*?$/), 'Analyst');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    const message = await screen.findByText(/The server cannot be reached/);
    return message.closest('[role="status"]')!;
  }

  it('moves the focus to Show it in the list, in the message region that was already there', async () => {
    const region = await fillAndFail(
      inTurn(NO_NETWORK, () =>
        json(409, { status: 409, code: 'EMAIL_ALREADY_EXISTS', title: 'Conflict' }),
      ),
    );

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    const action = await screen.findByRole('button', { name: 'Show it in the list' });
    await waitFor(() => expect(document.activeElement).toBe(action));
    expect(document.activeElement).not.toBe(document.body);
    expect(region.isConnected).toBe(true);
    expect(region.textContent).toContain('your earlier attempt may have created');
  });

  it('moves the focus to the first field when the retry ends without a Try again', async () => {
    await fillAndFail(
      inTurn(NO_NETWORK, () => json(403, { status: 403, title: 'Forbidden', type: 'about:blank' })),
    );

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    await screen.findByText(/no longer allowed to manage users/);
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText(NAME));
  });

  it('moves the focus to the first invalid field when the retry is refused for a field', async () => {
    await fillAndFail(
      inTurn(NO_NETWORK, () =>
        json(422, {
          status: 422,
          title: 'Unprocessable',
          errors: [{ field: 'password', message: 'Too weak.' }],
        }),
      ),
    );

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    await screen.findByText('Too weak.');
    expect(document.activeElement).toBe(screen.getByLabelText(PASSWORD));
  });
});
