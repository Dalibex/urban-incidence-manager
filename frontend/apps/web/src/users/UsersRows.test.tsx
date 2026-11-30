import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { PATHS } from '../routing/access';
import { fakeApi, json, renderApp, userWith } from '../test-utils';

const ME = userWith('ADMINISTRATOR');

const USERS = [
  { id: ME.id, name: ME.name, email: ME.email, role: 'ADMINISTRATOR', enabled: true },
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

function renderUsers() {
  return renderApp(PATHS.users, {
    role: 'ADMINISTRATOR',
    fetch: fakeApi({
      'GET /users': () =>
        json(200, {
          content: USERS,
          page: { number: 0, size: 20, totalElements: USERS.length, totalPages: 1 },
        }),
    }),
  });
}

describe('users rows (#382)', () => {
  it.each([
    ['Enter', '{Enter}'],
    ['Space', ' '],
  ])('toggles the editor from %s on the name button', async (_key, key) => {
    renderUsers();
    const name = await screen.findByRole('button', { name: 'Edit Pedro Gómez' });
    const user = userEvent.setup();
    name.focus();

    await user.keyboard(key);
    expect(name.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByLabelText('Name')).toBeDefined();

    // The editor took the focus; a keyboard user comes back to the name button to close it.
    name.focus();
    await user.keyboard(key);
    expect(name.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByLabelText('Name')).toBeNull();
  });

  it('returns the focus to the name button when the editor closes', async () => {
    renderUsers();
    const name = await screen.findByRole('button', { name: 'Edit Pedro Gómez' });
    const user = userEvent.setup();
    await user.click(name);

    await user.click(screen.getByRole('button', { name: 'Close' }));

    expect(screen.queryByLabelText('Name')).toBeNull();
    expect(document.activeElement).toBe(name);
  });

  it('opens the editor of a deactivated user from a click on its row', async () => {
    renderUsers();
    const name = await screen.findByRole('button', { name: 'Edit Rosa Díaz' });

    await userEvent.click(screen.getByText('rosa.diaz@example.com'));

    expect(name.getAttribute('aria-expanded')).toBe('true');
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Rosa Díaz');
  });

  it('keeps an open editor and what was typed when its row is clicked again', async () => {
    renderUsers();
    const name = await screen.findByRole('button', { name: 'Edit Pedro Gómez' });
    const user = userEvent.setup();
    await user.click(screen.getByText('pedro.gomez@example.com'));
    const field = screen.getByLabelText('Name') as HTMLInputElement;
    await user.clear(field);
    await user.type(field, 'Pedro Gómez Ruiz');

    // Say, to copy the email.
    await user.click(screen.getByText('pedro.gomez@example.com'));

    expect(name.getAttribute('aria-expanded')).toBe('true');
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Pedro Gómez Ruiz');
  });

  it('keeps an open editor and what was typed when another row is clicked', async () => {
    renderUsers();
    const pedro = await screen.findByRole('button', { name: 'Edit Pedro Gómez' });
    const rosa = screen.getByRole('button', { name: 'Edit Rosa Díaz' });
    const user = userEvent.setup();
    await user.click(pedro);
    const field = screen.getByLabelText('Name') as HTMLInputElement;
    await user.clear(field);
    await user.type(field, 'Pedro Gómez Ruiz');

    // Say, to copy another user's email.
    await user.click(screen.getByText('rosa.diaz@example.com'));

    expect(pedro.getAttribute('aria-expanded')).toBe('true');
    expect(rosa.getAttribute('aria-expanded')).toBe('false');
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Pedro Gómez Ruiz');
  });

  it("switches to another account from that account's name", async () => {
    renderUsers();
    const pedro = await screen.findByRole('button', { name: 'Edit Pedro Gómez' });
    const rosa = screen.getByRole('button', { name: 'Edit Rosa Díaz' });
    const user = userEvent.setup();
    await user.click(pedro);

    await user.click(rosa);

    expect(pedro.getAttribute('aria-expanded')).toBe('false');
    expect(rosa.getAttribute('aria-expanded')).toBe('true');
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Rosa Díaz');
  });
});
