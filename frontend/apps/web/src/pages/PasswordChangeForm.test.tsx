import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { PATHS } from '../routing/access';
import { fakeApi, findFormMessage, json, queryFormMessage, renderApp } from '../test-utils';

// Acceptance tests of #166 for the step of the sign-in page that #165 adds: an account that must
// change its password chooses a new one before its first session.

const EMAIL = 'rosa.medina@example.com';
const GIVEN_PASSWORD = 'given-by-the-admin';
const NEW_PASSWORD = 'only-i-know-this';
const CHANGED = 'Your password has changed. Sign in with the new one.';

const PASSWORD_CHANGE_REQUIRED = () =>
  json(403, {
    type: 'about:blank',
    title: 'Forbidden',
    status: 403,
    code: 'PASSWORD_CHANGE_REQUIRED',
  });

function problem(status: number, code?: string) {
  return () => json(status, { type: 'about:blank', title: 'Error', status, code });
}

function noContent() {
  return new Response(null, { status: 204 });
}

/** Signs in with the given password, which the API answers with the change step. */
async function reachThePasswordChange() {
  await userEvent.type(await screen.findByLabelText('Email'), EMAIL);
  await userEvent.type(screen.getByLabelText('Password'), GIVEN_PASSWORD);
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  await screen.findByRole('heading', { name: 'Choose your password' });
}

async function typeNewPassword(newPassword = NEW_PASSWORD, repeated = newPassword) {
  await userEvent.type(screen.getByLabelText('New password'), newPassword);
  await userEvent.type(screen.getByLabelText('Repeat the new password'), repeated);
}

function changeButton() {
  return screen.getByRole('button', { name: 'Change the password' });
}

/** What a screen reader reads after the field's name: its error, then its hint. */
function descriptionOf(field: HTMLElement) {
  return (field.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ');
}

function expectEmptyPasswordFields() {
  expect(screen.getByLabelText('New password')).toHaveProperty('value', '');
  expect(screen.getByLabelText('Repeat the new password')).toHaveProperty('value', '');
}

describe('PasswordChangeForm', () => {
  it('asks for a new password, sends it with the given one and returns to the sign-in', async () => {
    const bodies: unknown[] = [];
    const fetch = fakeApi({
      'POST /sessions': PASSWORD_CHANGE_REQUIRED,
      'POST /password-changes': async (request) => {
        bodies.push(await request.json());
        return noContent();
      },
    });
    renderApp(PATHS.signIn, { fetch });

    await reachThePasswordChange();
    expect(screen.getByText(new RegExp(EMAIL))).toBeDefined();
    await waitFor(() => expect(document.title).toBe('Choose your password · UrbanPulse'));
    expect(document.activeElement).toBe(screen.getByLabelText('New password'));
    await typeNewPassword();
    await userEvent.click(changeButton());

    expect(await findFormMessage(CHANGED, 'success')).toBeDefined();
    expect(bodies).toEqual([
      { email: EMAIL, currentPassword: GIVEN_PASSWORD, newPassword: NEW_PASSWORD },
    ]);
    expect(screen.getByLabelText('Email')).toHaveProperty('value', EMAIL);
    expect(screen.getByLabelText('Password')).toHaveProperty('value', '');
    expect(document.activeElement).toBe(screen.getByLabelText('Password'));
  });

  it('goes back to the sign-in without sending anything', async () => {
    const fetch = fakeApi({ 'POST /sessions': PASSWORD_CHANGE_REQUIRED });
    renderApp(PATHS.signIn, { fetch });

    await reachThePasswordChange();
    await userEvent.click(screen.getByRole('button', { name: 'Back to sign in' }));

    expect(await screen.findByRole('heading', { name: 'Sign in to UrbanPulse' })).toBeDefined();
    expect(queryFormMessage(CHANGED, 'success')).toBeUndefined();
    expect(screen.getByLabelText('Password')).toHaveProperty('value', '');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  // The form of the step is gone with the focus: it goes to the field that comes next.
  it('puts the focus on the password when the user goes back to sign in', async () => {
    renderApp(PATHS.signIn, { fetch: fakeApi({ 'POST /sessions': PASSWORD_CHANGE_REQUIRED }) });

    await reachThePasswordChange();
    await userEvent.click(screen.getByRole('button', { name: 'Back to sign in' }));

    const password = await screen.findByLabelText('Password');
    await waitFor(() => expect(document.activeElement).toBe(password));
    expect(screen.getByLabelText('Email')).toHaveProperty('value', EMAIL);
  });

  it.each([
    ['short', 'Short-1', 'The new password must have at least 8 characters.'],
    ['over 72 bytes', 'ñ'.repeat(40), 'The new password is too long. Use a shorter one.'],
    [
      'the given one',
      GIVEN_PASSWORD,
      'The new password must be different from the one you were given.',
    ],
  ])(
    'refuses a new password that is %s under its field, without sending it',
    async (_, newPassword, message) => {
      const fetch = fakeApi({ 'POST /sessions': PASSWORD_CHANGE_REQUIRED });
      renderApp(PATHS.signIn, { fetch });

      await reachThePasswordChange();
      await typeNewPassword(newPassword);
      await userEvent.click(changeButton());

      const field = screen.getByLabelText('New password');
      expect(descriptionOf(field)).toContain(message);
      expect(field.getAttribute('aria-invalid')).toBe('true');
      // The hint stays beside the error.
      expect(descriptionOf(field)).toContain('At least 8 characters.');
      expect(queryFormMessage(message)).toBeUndefined();
      expect(document.activeElement).toBe(field);
      // Nothing was sent, so the passwords stay for the user to fix.
      expect(field).toHaveProperty('value', newPassword);
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );

  it('says under the repeated password that the two do not match, keeping both', async () => {
    const fetch = fakeApi({ 'POST /sessions': PASSWORD_CHANGE_REQUIRED });
    renderApp(PATHS.signIn, { fetch });
    const mismatch = 'The two new passwords do not match. Type the same one in both fields.';

    await reachThePasswordChange();
    await typeNewPassword(NEW_PASSWORD, `${NEW_PASSWORD}-typo`);
    await userEvent.click(changeButton());

    const repeated = screen.getByLabelText('Repeat the new password');
    expect(descriptionOf(repeated)).toContain(mismatch);
    expect(repeated.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByLabelText('New password').getAttribute('aria-invalid')).toBeNull();
    expect(document.activeElement).toBe(repeated);
    expect(screen.getByLabelText('New password')).toHaveProperty('value', NEW_PASSWORD);
    expect(repeated).toHaveProperty('value', `${NEW_PASSWORD}-typo`);
    expect(fetch).toHaveBeenCalledTimes(1);

    // The message stays while the value is still wrong, and goes once it is right.
    await userEvent.type(repeated, '{Backspace}');
    expect(descriptionOf(repeated)).toContain(mismatch);
    await userEvent.clear(repeated);
    await userEvent.type(repeated, NEW_PASSWORD);
    expect(descriptionOf(repeated)).not.toContain(mismatch);
  });

  it('says the two do not match on leaving the repeated password, with no submit', async () => {
    const fetch = fakeApi({ 'POST /sessions': PASSWORD_CHANGE_REQUIRED });
    renderApp(PATHS.signIn, { fetch });

    await reachThePasswordChange();
    await userEvent.type(screen.getByLabelText('New password'), NEW_PASSWORD);
    const repeated = screen.getByLabelText('Repeat the new password');
    await userEvent.type(repeated, `${NEW_PASSWORD}-typo`);
    await userEvent.tab();

    expect(descriptionOf(repeated)).toContain('The two new passwords do not match.');
    expect(repeated.getAttribute('aria-invalid')).toBe('true');
    expect(repeated).toHaveProperty('value', `${NEW_PASSWORD}-typo`);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  // Shift+Tab back to the first field, or a switch to a password manager, leaves it empty for now.
  it('says nothing on leaving the repeated password empty', async () => {
    renderApp(PATHS.signIn, { fetch: fakeApi({ 'POST /sessions': PASSWORD_CHANGE_REQUIRED }) });

    await reachThePasswordChange();
    await userEvent.type(screen.getByLabelText('New password'), NEW_PASSWORD);
    await userEvent.tab();
    const repeated = screen.getByLabelText('Repeat the new password');
    expect(document.activeElement).toBe(repeated);
    await userEvent.tab({ shift: true });

    expect(descriptionOf(repeated)).toBe('');
    expect(repeated.getAttribute('aria-invalid')).toBeNull();
  });

  it('asks to repeat the password when it is sent with that field empty', async () => {
    const fetch = fakeApi({ 'POST /sessions': PASSWORD_CHANGE_REQUIRED });
    renderApp(PATHS.signIn, { fetch });

    await reachThePasswordChange();
    await userEvent.type(screen.getByLabelText('New password'), NEW_PASSWORD);
    await userEvent.click(changeButton());

    const repeated = screen.getByLabelText('Repeat the new password');
    expect(descriptionOf(repeated)).toContain('Repeat the new password.');
    expect(repeated.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(repeated);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('drops the request to repeat it at the first key, and shows a mismatch only on leaving', async () => {
    renderApp(PATHS.signIn, { fetch: fakeApi({ 'POST /sessions': PASSWORD_CHANGE_REQUIRED }) });

    await reachThePasswordChange();
    await userEvent.type(screen.getByLabelText('New password'), NEW_PASSWORD);
    await userEvent.click(changeButton());
    const repeated = screen.getByLabelText('Repeat the new password');
    expect(descriptionOf(repeated)).toContain('Repeat the new password.');

    await userEvent.type(repeated, 'o');

    expect(descriptionOf(repeated)).toBe('');
    expect(repeated.getAttribute('aria-invalid')).toBeNull();

    await userEvent.tab();

    expect(descriptionOf(repeated)).toContain('The two new passwords do not match.');
    expect(repeated.getAttribute('aria-invalid')).toBe('true');
  });

  // Regression: the message depends on both fields, so fixing the first one may clear it.
  it('drops the mismatch when the new password is changed to equal the repeated one', async () => {
    renderApp(PATHS.signIn, { fetch: fakeApi({ 'POST /sessions': PASSWORD_CHANGE_REQUIRED }) });

    await reachThePasswordChange();
    await typeNewPassword(NEW_PASSWORD, `${NEW_PASSWORD}-typo`);
    await userEvent.click(changeButton());
    const repeated = screen.getByLabelText('Repeat the new password');
    expect(descriptionOf(repeated)).toContain('The two new passwords do not match.');

    const first = screen.getByLabelText('New password');
    await userEvent.type(first, '-typo');

    expect(first).toHaveProperty('value', `${NEW_PASSWORD}-typo`);
    expect(descriptionOf(repeated)).not.toContain('The two new passwords do not match.');
    expect(repeated.getAttribute('aria-invalid')).toBeNull();
    expect(repeated).toHaveProperty('value', `${NEW_PASSWORD}-typo`);
  });

  // T16
  it.each([
    [problem(500), 'The password could not be changed. Try again in a moment.'],
    [problem(503), 'The password could not be changed. Try again in a moment.'],
    [
      () => {
        throw new TypeError('Failed to fetch');
      },
      'UrbanPulse cannot be reached. Check your connection and try again.',
    ],
  ])(
    'explains a server or network failure and lets the user retry (%#)',
    async (answer, message) => {
      const answers = [answer, noContent];
      const fetch = fakeApi({
        'POST /sessions': PASSWORD_CHANGE_REQUIRED,
        'POST /password-changes': () => answers.shift()!(),
      });
      renderApp(PATHS.signIn, { fetch });

      await reachThePasswordChange();
      await typeNewPassword();
      await userEvent.click(changeButton());

      expect(await findFormMessage(message)).toBeDefined();
      expect(queryFormMessage(CHANGED, 'success')).toBeUndefined();
      expect(screen.getByRole('heading', { name: 'Choose your password' })).toBeDefined();
      expectEmptyPasswordFields();
      expect(changeButton().getAttribute('aria-disabled')).toBeNull();

      await typeNewPassword();
      await userEvent.click(changeButton());

      expect(await findFormMessage(CHANGED, 'success')).toBeDefined();
    },
  );

  it('recovers from an unexpected answer without a success message', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fetch = fakeApi({
      'POST /sessions': PASSWORD_CHANGE_REQUIRED,
      'POST /password-changes': () => {
        throw new Error('A bug in the client');
      },
    });
    renderApp(PATHS.signIn, { fetch });

    await reachThePasswordChange();
    await typeNewPassword();
    await userEvent.click(changeButton());

    expect(
      await findFormMessage('The password could not be changed. Try again in a moment.'),
    ).toBeDefined();
    expect(queryFormMessage(CHANGED, 'success')).toBeUndefined();
    expectEmptyPasswordFields();
    expect(changeButton().getAttribute('aria-disabled')).toBeNull();
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it.each([
    [
      problem(401, 'INVALID_CREDENTIALS'),
      'The password you signed in with is no longer valid. Go back and sign in again.',
    ],
    [
      problem(403, 'ACCOUNT_DISABLED'),
      'This account is disabled. Ask an administrator to enable it.',
    ],
    [
      problem(422, 'VALIDATION_FAILED'),
      'Choose another password: at least 8 characters, different from the one you were given.',
    ],
    [problem(429, 'TOO_MANY_ATTEMPTS'), 'Too many attempts. Wait a few minutes and try again.'],
  ])('explains a refused change (%#)', async (answer, message) => {
    const fetch = fakeApi({
      'POST /sessions': PASSWORD_CHANGE_REQUIRED,
      'POST /password-changes': answer,
    });
    renderApp(PATHS.signIn, { fetch });

    await reachThePasswordChange();
    await typeNewPassword();
    await userEvent.click(changeButton());

    expect(await findFormMessage(message)).toBeDefined();
    expect(queryFormMessage(CHANGED, 'success')).toBeUndefined();
    expectEmptyPasswordFields();
  });

  // T17
  it('sends one request even when the button is pressed twice', async () => {
    let release: () => void = () => undefined;
    const fetch = fakeApi({
      'POST /sessions': PASSWORD_CHANGE_REQUIRED,
      'POST /password-changes': () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(noContent());
        }),
    });
    renderApp(PATHS.signIn, { fetch });

    await reachThePasswordChange();
    await typeNewPassword();
    await userEvent.click(changeButton());
    const pending = changeButton();
    expect(pending.getAttribute('aria-busy')).toBe('true');
    expect(pending.getAttribute('aria-disabled')).toBe('true');
    expect(pending.textContent).toContain('Changing the password…');
    expect(
      screen.getByRole('button', { name: 'Back to sign in' }).getAttribute('aria-disabled'),
    ).toBe('true');
    await userEvent.click(pending);
    // No success before the API answers.
    expect(queryFormMessage(CHANGED, 'success')).toBeUndefined();
    release();

    expect(await findFormMessage(CHANGED, 'success')).toBeDefined();
    const changes = fetch.mock.calls.filter(
      ([request]) => new URL(request.url).pathname === '/api/v1/password-changes',
    );
    expect(changes).toHaveLength(1);
  });
});
