import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { PATHS } from '../routing/access';
import { fakeApi, json, renderApp } from '../test-utils';

// The two notice pages of the shell (#381): where the user is, why, and what to do next.

describe('notice pages', () => {
  it('says a page does not exist and leads to the home screen', async () => {
    const router = renderApp('/no-such-screen', {
      role: 'ANALYST',
      fetch: vi.fn(async () => json(404, { title: 'Not found' })),
    });

    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeDefined();
    const page = screen.getByRole('main');
    expect(within(page).getByText('There is no screen at this address.')).toBeDefined();
    await userEvent.click(within(page).getByRole('link', { name: 'Go to your home screen' }));

    expect(router.state.location.pathname).toBe(PATHS.reports);
  });

  it('sends a citizen to the mobile app and lets them sign out', async () => {
    const fetch = fakeApi({
      'DELETE /sessions/current': () => new Response(null, { status: 204 }),
    });
    const router = renderApp(PATHS.useMobile, { role: 'CITIZEN', fetch });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Use the UrbanPulse mobile app' }),
    ).toBeDefined();
    const page = screen.getByRole('main');
    expect(within(page).getByText(/This website is for municipal staff/)).toBeDefined();
    await userEvent.click(within(page).getByRole('button', { name: 'Sign out' }));

    expect(await screen.findByRole('heading', { name: 'Sign in to UrbanPulse' })).toBeDefined();
    expect(router.state.location.pathname).toBe(PATHS.signIn);
  });
});
