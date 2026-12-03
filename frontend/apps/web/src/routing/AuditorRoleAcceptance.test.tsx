import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { STATISTICS } from '../audit/audit-statistics.fixtures';
import { fakeApi, json, renderApp } from '../test-utils';
import { PATHS } from './access';

// Acceptance tests of #359 for the auditor in the web (#355): the part of T12 that a test can check.
// T12 stays manual for the sign-in with the code, a real reload of the browser and the loading rows
// of the audit log. The API side of the role (T1, T2, T9) is in AuditorRoleAcceptanceIT.

// Plotly needs SVG measurements jsdom lacks; the tables carry the figures.
vi.mock('../audit/AuditPlot', () => ({
  DaysChart: () => null,
  ActorsChart: () => null,
  StatusTimeChart: () => null,
}));

const EMPTY_PAGE = { content: [], page: { number: 0, size: 20, totalElements: 0, totalPages: 0 } };

function auditorApi() {
  return fakeApi({
    'GET /audit-entries': () => json(200, EMPTY_PAGE),
    'GET /audit-statistics': () => json(200, STATISTICS),
    'GET /categories': () => json(200, []),
  });
}

/** The paths of the requests the app sent, without the API prefix. */
function requestedPaths(fetch: ReturnType<typeof fakeApi>): string[] {
  return fetch.mock.calls.map(([request]) => new URL(request.url).pathname.replace('/api/v1', ''));
}

function menuLinks(): string[] {
  const nav = screen.getByRole('navigation', { name: 'Main' });
  return [...nav.querySelectorAll('a')].map((link) => link.textContent ?? '');
}

/** Presses Tab until `element` has the focus, and fails if a whole turn of the page misses it. */
async function tabTo(user: ReturnType<typeof userEvent.setup>, element: HTMLElement) {
  const reachable = document.querySelectorAll('a[href], button, input, select, textarea').length;
  for (let presses = 0; presses <= reachable + 1; presses++) {
    if (document.activeElement === element) {
      return;
    }
    await user.tab();
  }
  expect(document.activeElement).toBe(element);
}

describe('the auditor in the web (#359)', () => {
  it('T12 opens the menu with only the audit log, reached with the keyboard', async () => {
    const user = userEvent.setup();
    const router = renderApp(PATHS.home, { role: 'AUDITOR', fetch: auditorApi() });

    expect(await screen.findByRole('heading', { level: 1, name: 'Audit log' })).toBeDefined();
    expect(router.state.location.pathname).toBe(PATHS.auditLog);
    expect(menuLinks()).toEqual(['Audit log']);

    const auditLink = screen.getByRole('link', { name: 'Audit log' });
    await tabTo(user, auditLink);
    expect(document.activeElement).toBe(auditLink);
  });

  it('T12 shows "No access" at /users opened by its address, without asking the API for users', async () => {
    const fetch = auditorApi();
    const router = renderApp(PATHS.users, { role: 'AUDITOR', fetch });

    expect(await screen.findByRole('heading', { level: 1, name: 'No access' })).toBeDefined();
    expect(router.state.location.pathname).toBe(PATHS.users);
    expect(menuLinks()).toEqual(['Audit log']);
    expect(requestedPaths(fetch).filter((path) => path.startsWith('/users'))).toEqual([]);
  });

  it('T12 still shows "No access" at /users after a reload', async () => {
    renderApp(PATHS.users, { role: 'AUDITOR', fetch: auditorApi() });
    await screen.findByRole('heading', { level: 1, name: 'No access' });

    // A reload loads the app again at the same address, with the session it keeps.
    cleanup();
    const fetch = auditorApi();
    const router = renderApp(PATHS.users, { role: 'AUDITOR', fetch });

    expect(await screen.findByRole('heading', { level: 1, name: 'No access' })).toBeDefined();
    expect(router.state.location.pathname).toBe(PATHS.users);
    expect(screen.queryByRole('heading', { level: 1, name: 'Users' })).toBeNull();
    expect(requestedPaths(fetch).filter((path) => path.startsWith('/users'))).toEqual([]);
  });

  it('T12 leaves "No access" for the audit log with the keyboard alone', async () => {
    const user = userEvent.setup();
    const router = renderApp(PATHS.users, { role: 'AUDITOR', fetch: auditorApi() });
    await screen.findByRole('heading', { level: 1, name: 'No access' });

    await tabTo(user, screen.getByRole('link', { name: 'Go to your home screen' }));
    await user.keyboard('{Enter}');

    expect(await screen.findByRole('heading', { level: 1, name: 'Audit log' })).toBeDefined();
    expect(router.state.location.pathname).toBe(PATHS.auditLog);
  });

  it('T12 shows the auditor the overview figures above the audit log', async () => {
    // Arrange & Act
    renderApp(PATHS.auditLog, { role: 'AUDITOR', fetch: auditorApi() });
    const heading = await screen.findByRole('heading', { level: 2, name: 'Overview' });
    const total = (await screen.findByText('Filtered entries')).parentElement!;

    // Assert
    expect(heading).toBeDefined();
    expect(total.textContent).toContain('21');
    expect(screen.getByText('Rejected incidents').parentElement!.textContent).toContain('4');
    expect(screen.getByText('Reopened incidents').parentElement!.textContent).toContain('2');
  });
});
