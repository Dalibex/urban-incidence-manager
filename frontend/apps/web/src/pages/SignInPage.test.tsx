import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { PATHS } from '../routing/access';
import { fakeApi, findFormMessage, json, queryFormMessage, renderApp } from '../test-utils';

const TOKENS = {
  tokenType: 'Bearer',
  accessToken: 'access-1',
  accessTokenExpiresAt: '2026-11-02T10:15:00Z',
  refreshToken: 'refresh-1',
  refreshTokenExpiresAt: '2026-11-16T10:00:00Z',
};

const OPERATOR = {
  id: '7c2e4b1a-9d3f-4e8a-b6c5-1f0a2d3e4b5c',
  name: 'Lucía Martín',
  email: 'lucia.martin@example.com',
  role: 'MUNICIPAL_OPERATOR',
};

async function submit(email = 'lucia.martin@example.com', password = 'secret-password') {
  await userEvent.type(await screen.findByLabelText('Email'), email);
  await userEvent.type(screen.getByLabelText('Password'), password);
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

function problem(status: number, code?: string) {
  return () => json(status, { type: 'about:blank', title: 'Error', status, code });
}

/** Whether the field's `aria-describedby` points at an element that contains `region`. */
function isDescribedBy(field: HTMLElement, region: HTMLElement) {
  const ids = field.getAttribute('aria-describedby')?.split(' ') ?? [];
  return ids.some((id) => document.getElementById(id)?.contains(region));
}

function expectReady(button: HTMLElement) {
  expect(button.getAttribute('aria-busy')).toBeNull();
  expect(button.getAttribute('aria-disabled')).toBeNull();
}

describe('SignInPage', () => {
  it('signs in and lands the user on the screen of their role', async () => {
    const fetch = fakeApi({
      'POST /sessions': () => json(201, TOKENS),
      'GET /users/me': (request) =>
        request.headers.get('Authorization') === 'Bearer access-1'
          ? json(200, OPERATOR)
          : json(401, { status: 401 }),
    });
    const router = renderApp(PATHS.signIn, { fetch });

    await submit();

    expect(await screen.findByRole('heading', { name: 'Inbox' })).toBeDefined();
    expect(router.state.location.pathname).toBe(PATHS.inbox);
    expect(screen.getByText('Lucía Martín')).toBeDefined();
  });

  it('names the step in the title of the browser tab and shows the wordmark', async () => {
    renderApp(PATHS.signIn);

    await screen.findByRole('heading', { name: 'Sign in to UrbanPulse' });

    await waitFor(() => expect(document.title).toBe('Sign in · UrbanPulse'));
    expect(screen.getByText('UrbanPulse')).toBeDefined();
  });

  it('gives password managers the fields they look for', async () => {
    renderApp(PATHS.signIn);

    const email = await screen.findByLabelText('Email');
    const password = screen.getByLabelText('Password');

    expect(email.getAttribute('type')).toBe('email');
    expect(email.getAttribute('name')).toBe('email');
    expect(email.getAttribute('autocomplete')).toBe('username');
    expect(password.getAttribute('type')).toBe('password');
    expect(password.getAttribute('name')).toBe('password');
    expect(password.getAttribute('autocomplete')).toBe('current-password');
  });

  it('says under the email what is wrong with it when the field is left', async () => {
    renderApp(PATHS.signIn);

    await userEvent.type(await screen.findByLabelText('Email'), 'lucia.martin');
    await userEvent.tab();

    const email = screen.getByRole('textbox', {
      name: 'Email',
      description: 'Enter an email such as name@example.com.',
    });
    expect(email.getAttribute('aria-invalid')).toBe('true');
  });

  it('sends nothing with empty fields, says why under each and focuses the first', async () => {
    const fetch = fakeApi({});
    renderApp(PATHS.signIn, { fetch });

    await userEvent.click(await screen.findByRole('button', { name: 'Sign in' }));

    const email = screen.getByRole('textbox', { name: 'Email', description: 'Enter your email.' });
    expect(document.activeElement).toBe(email);
    expect(screen.getByText('Enter your password.')).toBeDefined();
    expect(screen.getByLabelText('Password').getAttribute('aria-invalid')).toBe('true');
    expect(fetch).not.toHaveBeenCalled();

    // The message goes as soon as the field changes.
    await userEvent.type(email, 'l');
    expect(screen.queryByText('Enter your email.')).toBeNull();
  });

  it.each([
    [
      problem(401, 'INVALID_CREDENTIALS'),
      'The email or the password is not correct. Check them and try again.',
    ],
    [
      problem(403, 'ACCOUNT_DISABLED'),
      'This account is disabled. Ask an administrator to enable it.',
    ],
    [problem(429), 'Too many attempts. Wait a few minutes and try again.'],
    [
      () => {
        throw new TypeError('Failed to fetch');
      },
      'UrbanPulse cannot be reached. Check your connection and try again.',
    ],
  ])('explains a failed sign-in in one message for both fields (%#)', async (answer, message) => {
    const router = renderApp(PATHS.signIn, { fetch: fakeApi({ 'POST /sessions': answer }) });

    await submit();

    const region = await findFormMessage(message);
    expect(router.state.location.pathname).toBe(PATHS.signIn);
    expectReady(screen.getByRole('button', { name: 'Sign in' }));
    // The server does not say which field is wrong: both are marked and read the message.
    for (const label of ['Email', 'Password']) {
      const field = screen.getByLabelText(label);
      expect(field.getAttribute('aria-invalid')).toBe('true');
      expect(isDescribedBy(field, region)).toBe(true);
    }
  });

  it.each([
    ['400', problem(400)],
    ['422', problem(422, 'VALIDATION_FAILED')],
  ])('asks for a valid email and password when the API answers %s', async (_, answer) => {
    renderApp(PATHS.signIn, { fetch: fakeApi({ 'POST /sessions': answer }) });

    await submit();

    const region = await findFormMessage('Enter a valid email and your password.');
    const button = screen.getByRole('button', { name: 'Sign in' });
    expectReady(button);
    expect(isDescribedBy(screen.getByLabelText('Email'), region)).toBe(true);
  });

  it('asks to try again in a moment when the API fails with a 500', async () => {
    renderApp(PATHS.signIn, { fetch: fakeApi({ 'POST /sessions': problem(500) }) });

    await submit();

    await findFormMessage('Sign-in failed. Try again in a moment.');
    const button = screen.getByRole('button', { name: 'Sign in' });
    expectReady(button);
  });

  it('recovers from an unexpected answer and marks the fields as invalid', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // A misconfigured proxy answering the app's HTML instead of JSON.
    const fetch = fakeApi({
      'POST /sessions': () => json(201, TOKENS),
      'GET /users/me': () =>
        new Response('<!doctype html>', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      'DELETE /sessions/current': () => new Response(null, { status: 204 }),
    });
    renderApp(PATHS.signIn, { fetch });

    await submit();

    expect(await findFormMessage('Sign-in failed. Try again in a moment.')).toBeDefined();
    expectReady(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByLabelText('Email').getAttribute('aria-invalid')).toBe('true');
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('sends one request even when the button is pressed twice', async () => {
    let release: () => void = () => undefined;
    const fetch = fakeApi({
      'POST /sessions': () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(problem(401, 'INVALID_CREDENTIALS')());
        }),
    });
    renderApp(PATHS.signIn, { fetch });

    await submit();
    // Busy, it keeps its name and says what it does.
    const button = screen.getByRole('button', { name: 'Sign in' });
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.textContent).toContain('Signing in…');
    await userEvent.click(button);
    release();

    expect(
      await findFormMessage('The email or the password is not correct. Check them and try again.'),
    ).toBeDefined();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('drops the answer of the server when the form is sent again with an empty field', async () => {
    const fetch = fakeApi({ 'POST /sessions': problem(401, 'INVALID_CREDENTIALS') });
    renderApp(PATHS.signIn, { fetch });
    const refused = 'The email or the password is not correct. Check them and try again.';

    await submit();
    await findFormMessage(refused);
    await userEvent.clear(screen.getByLabelText('Password'));
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(queryFormMessage(refused)).toBeUndefined();
    const email = screen.getByLabelText('Email');
    expect(email.getAttribute('aria-invalid')).toBeNull();
    expect(email.getAttribute('aria-describedby')).toBeNull();
    expect(screen.getByText('Enter your password.')).toBeDefined();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps a message given on sending until the value is right', async () => {
    renderApp(PATHS.signIn);

    await userEvent.type(await screen.findByLabelText('Email'), 'abc');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    const wrongShape = 'Enter an email such as name@example.com.';
    expect(screen.getByText(wrongShape)).toBeDefined();

    await userEvent.type(screen.getByLabelText('Email'), '@');
    expect(screen.getByText(wrongShape)).toBeDefined();

    await userEvent.type(screen.getByLabelText('Email'), 'example.com');
    expect(screen.queryByText(wrongShape)).toBeNull();
  });

  it('clears a message given on sending once it no longer applies, and gives the new one on leaving', async () => {
    renderApp(PATHS.signIn);
    await userEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
    const wrongShape = 'Enter an email such as name@example.com.';
    expect(screen.getByText('Enter your email.')).toBeDefined();

    await userEvent.type(screen.getByLabelText('Email'), 'abc');
    expect(screen.queryByText('Enter your email.')).toBeNull();
    expect(screen.queryByText(wrongShape)).toBeNull();

    await userEvent.tab();
    expect(screen.getByText(wrongShape)).toBeDefined();
  });

  it('announces that the session has expired, above the form', async () => {
    const fetch = fakeApi({
      'POST /sessions': () => json(201, TOKENS),
      'GET /users/me': () => json(200, OPERATOR),
      'GET /incidents': problem(401),
      'GET /categories': () => json(200, []),
      'GET /departments': () => json(200, []),
      'POST /sessions/refresh': problem(401, 'INVALID_REFRESH_TOKEN'),
    });
    const router = renderApp(PATHS.signIn, { fetch });

    await submit();

    const notice = await findFormMessage('Your session has expired. Sign in again.', 'info');
    expect(router.state.location.pathname).toBe(PATHS.signIn);
    // A polite region in the flow of the page, before the form, not over it.
    expect(notice.getAttribute('role')).toBe('status');
    const form = screen.getByLabelText('Email').closest('form')!;
    expect(notice.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(queryFormMessage('The email or the password is not correct.')).toBeUndefined();
  });
});
