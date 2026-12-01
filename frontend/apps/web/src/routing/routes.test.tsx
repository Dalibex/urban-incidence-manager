import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { fakeApi, json, renderApp } from '../test-utils';
import { incidentPath, landingPath, PATHS } from './access';

// The inbox loads its first page as soon as it opens.
const EMPTY_PAGE = { content: [], page: { number: 0, size: 20, totalElements: 0, totalPages: 0 } };

describe('routes', () => {
  it.each([
    ['MUNICIPAL_OPERATOR', PATHS.inbox, 'Inbox'],
    ['TECHNICIAN', PATHS.workQueue, 'Work queue'],
    ['ADMINISTRATOR', PATHS.users, 'Users'],
    ['ANALYST', PATHS.reports, 'Reports'],
    ['CITIZEN', PATHS.useMobile, 'Use the UrbanPulse mobile app'],
  ] as const)('lands a %s on %s', async (role, path, heading) => {
    const router = renderApp(PATHS.home, { role });

    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeDefined();
    expect(router.state.location.pathname).toBe(path);
  });

  // #62, T5: a role that opens another role's route sees "No access" at the same address, with a
  // link to its own screen.
  it.each([
    ['CITIZEN', PATHS.inbox],
    ['MUNICIPAL_OPERATOR', PATHS.users],
    ['ANALYST', PATHS.workQueue],
  ] as const)(
    'shows "No access" to a %s at %s, with a link to their screen',
    async (role, path) => {
      const router = renderApp(path, { role });

      expect(await screen.findByRole('heading', { level: 1, name: 'No access' })).toBeDefined();
      expect(router.state.location.pathname).toBe(path);
      const link = screen.getByRole('link', { name: 'Go to your home screen' });
      expect(link.getAttribute('href')).toBe(landingPath(role));
    },
  );

  // #355: the auditor sees only the audit log; any other screen says "No access".
  describe('for an auditor', () => {
    const AUDITOR_API = () =>
      fakeApi({
        'GET /audit-entries': () =>
          json(200, {
            content: [],
            page: { number: 0, size: 20, totalElements: 0, totalPages: 0 },
          }),
        'GET /categories': () => json(200, []),
      });
    const INCIDENT_ID = '3f1c2a9e-7b4d-4c1a-9e2f-5d6b7a8c9d0e';

    it('lands on the audit log and links only to it', async () => {
      const router = renderApp(PATHS.home, { role: 'AUDITOR', fetch: AUDITOR_API() });

      expect(await screen.findByRole('heading', { level: 1, name: 'Audit log' })).toBeDefined();
      expect(router.state.location.pathname).toBe(PATHS.auditLog);
      const nav = screen.getByRole('navigation', { name: 'Main' });
      expect([...nav.querySelectorAll('a')].map((link) => link.textContent)).toEqual(['Audit log']);
    });

    it('shows "No access" at an address of another role, and leads back to the audit log', async () => {
      const router = renderApp(PATHS.auditLog, { role: 'AUDITOR', fetch: AUDITOR_API() });
      expect(await screen.findByRole('heading', { level: 1, name: 'Audit log' })).toBeDefined();

      await router.navigate(PATHS.users);

      expect(await screen.findByRole('heading', { level: 1, name: 'No access' })).toBeDefined();
      expect(router.state.location.pathname).toBe(PATHS.users);
      const nav = screen.getByRole('navigation', { name: 'Main' });
      expect([...nav.querySelectorAll('a')].map((link) => link.textContent)).toEqual(['Audit log']);

      await userEvent.click(screen.getByRole('link', { name: 'Go to your home screen' }));

      expect(await screen.findByRole('heading', { level: 1, name: 'Audit log' })).toBeDefined();
      expect(router.state.location.pathname).toBe(PATHS.auditLog);
    });

    it('shows "No access" at an incident detail', async () => {
      const router = renderApp(incidentPath(INCIDENT_ID), {
        role: 'AUDITOR',
        fetch: AUDITOR_API(),
      });

      expect(await screen.findByRole('heading', { level: 1, name: 'No access' })).toBeDefined();
      expect(router.state.location.pathname).toBe(incidentPath(INCIDENT_ID));
    });
  });

  it('titles the tab "No access" for a role at the address of another role, with one title', async () => {
    renderApp(PATHS.users, { role: 'MUNICIPAL_OPERATOR' });

    await screen.findByRole('heading', { level: 1, name: 'No access' });

    expect(document.title).toBe('No access · UrbanPulse');
    expect(document.head.querySelectorAll('title')).toHaveLength(1);
  });

  it('sends a visitor without a session to sign in', async () => {
    const router = renderApp(PATHS.inbox);

    expect(await screen.findByRole('heading', { name: 'Sign in to UrbanPulse' })).toBeDefined();
    expect(router.state.location.pathname).toBe(PATHS.signIn);
  });

  it('links the navbar only to the screens of the role', async () => {
    renderApp(PATHS.inbox, { role: 'MUNICIPAL_OPERATOR' });

    const nav = await screen.findByRole('navigation', { name: 'Main' });
    const links = nav.querySelectorAll('a');
    expect([...links].map((link) => link.textContent)).toEqual(['Inbox', 'Map']);
  });

  it('shows the active user and signs them out on the API', async () => {
    const signOut = vi.fn(() => new Response(null, { status: 204 }));
    const fetch = fakeApi({
      'GET /incidents': () => json(200, EMPTY_PAGE),
      'DELETE /sessions/current': signOut,
    });
    const router = renderApp(PATHS.inbox, { role: 'MUNICIPAL_OPERATOR', fetch });
    expect(await screen.findByText('Lucía Martín')).toBeDefined();

    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    expect(await screen.findByRole('heading', { name: 'Sign in to UrbanPulse' })).toBeDefined();
    expect(router.state.location.pathname).toBe(PATHS.signIn);
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it('shows not found for an unknown address', async () => {
    renderApp('/no-such-screen', { role: 'ANALYST' });

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeDefined();
  });
});
