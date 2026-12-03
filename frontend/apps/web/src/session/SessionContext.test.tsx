/**
 * The web session across reloads and tabs (#310, ADR-0033): in a secure context the refresh token
 * lives in an `HttpOnly` cookie that the page never reads, and a start with nothing in memory asks
 * the API for the session of that cookie. The fake API plays the browser too: it keeps the cookie
 * that its answers set, and sends it with the session requests.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createQueryClient } from '../query-client';
import { RequireRole } from '../routing/RequireRole';
import { PATHS } from '../routing/access';
import { json } from '../test-utils';
import { SessionProvider, useSession } from './SessionContext';

const ANALYST = {
  id: 'user-7',
  name: 'Lucía Martín',
  email: 'lucia.martin@example.com',
  role: 'ANALYST',
  enabled: true,
};

function tokensWith(accessToken: string) {
  return {
    tokenType: 'Bearer',
    accessToken,
    accessTokenExpiresAt: '2026-12-03T10:15:00Z',
    refreshTokenExpiresAt: '2026-12-17T10:00:00Z',
  };
}

interface Recorded {
  method: string;
  path: string;
  body: string;
}

/**
 * A fake API with one refresh token cookie, shared by every "tab" that uses it, as the browser
 * shares it. `cookie` is `null` when the browser holds none.
 */
function fakeServer({ cookie = null as string | null, network = true } = {}) {
  const state = {
    cookie,
    network,
    rotations: 0,
    refreshesInFlight: 0,
    mostInFlight: 0,
    // The status of `GET /users/me` and of the sign-out, to make them fail.
    meStatus: 200,
    signOutStatus: 204,
  };
  const requests: Recorded[] = [];
  const fetch = vi.fn(async (request: Request) => {
    const path = new URL(request.url).pathname.replace('/api/v1', '');
    const body = await request.text();
    requests.push({ method: request.method, path, body });
    if (!state.network) {
      throw new TypeError('Failed to fetch');
    }
    switch (`${request.method} ${path}`) {
      case 'POST /sessions': {
        state.cookie = `cookie-${++state.rotations}`;
        return json(201, tokensWith(`access-${state.rotations}`));
      }
      case 'POST /sessions/refresh': {
        state.refreshesInFlight += 1;
        state.mostInFlight = Math.max(state.mostInFlight, state.refreshesInFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        state.refreshesInFlight -= 1;
        if (body !== '' || state.cookie === null) {
          return json(401, { status: 401, code: 'INVALID_REFRESH_TOKEN' });
        }
        state.cookie = `cookie-${++state.rotations}`;
        return json(200, tokensWith(`access-${state.rotations}`));
      }
      case 'GET /users/me':
        return state.meStatus === 200
          ? json(200, ANALYST)
          : json(state.meStatus, { status: state.meStatus });
      case 'DELETE /sessions/current':
        if (state.signOutStatus !== 204) {
          return json(state.signOutStatus, { status: state.signOutStatus });
        }
        state.cookie = null;
        return new Response(null, { status: 204 });
      default:
        throw new Error(`Unexpected request ${request.method} ${path}`);
    }
  });
  const calls = (method: string, path: string) =>
    requests.filter((request) => request.method === method && request.path === path);
  return { fetch, state, requests, calls };
}

function SessionProbe() {
  const { user, signIn, signOut } = useSession();
  return (
    <div>
      <p>{user ? `Signed in as ${user.name}` : 'Signed out'}</p>
      <button
        type="button"
        onClick={() => void signIn({ email: ANALYST.email, password: 'correct-horse-battery' })}
      >
        Sign in
      </button>
      <button type="button" onClick={() => void signOut()}>
        Sign out
      </button>
    </div>
  );
}

/** One tab of the web app at `path`: a protected page for analysts, and the sign-in screen. */
function openTab(
  server: ReturnType<typeof fakeServer>,
  { path = '/statistics', refreshTokenInCookie = true } = {},
) {
  const router = createMemoryRouter(
    [
      {
        element: <RequireRole roles={['ANALYST']} />,
        children: [{ path: '/statistics', element: <SessionProbe /> }],
      },
      { path: PATHS.signIn, element: <SessionProbe /> },
    ],
    { initialEntries: [path] },
  );
  const view = render(
    <QueryClientProvider client={createQueryClient({ retryDelay: 0 })}>
      <SessionProvider fetch={server.fetch} refreshTokenInCookie={refreshTokenInCookie}>
        <RouterProvider router={router} />
      </SessionProvider>
    </QueryClientProvider>,
  );
  return { router, view };
}

describe('#310: the web session across reloads and tabs', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it('restores the session of the cookie and keeps the address the tab opened', async () => {
    const server = fakeServer({ cookie: 'cookie-0' });

    const { router } = openTab(server);

    expect(await screen.findByText('Signed in as Lucía Martín')).toBeTruthy();
    expect(router.state.location.pathname).toBe('/statistics');
    expect(server.calls('POST', '/sessions/refresh')).toEqual([
      { method: 'POST', path: '/sessions/refresh', body: '' },
    ]);
  });

  it('says it is loading the session while it asks for it, instead of the sign-in screen', async () => {
    const server = fakeServer({ cookie: 'cookie-0' });

    openTab(server);

    expect(screen.getByRole('status').textContent).toBe('Loading your session…');
    expect(screen.queryByText('Signed out')).toBeNull();
    expect(await screen.findByText('Signed in as Lucía Martín')).toBeTruthy();
  });

  it('shows the sign-in screen when there is no cookie', async () => {
    const server = fakeServer();

    const { router } = openTab(server);

    expect(await screen.findByText('Signed out')).toBeTruthy();
    expect(router.state.location.pathname).toBe(PATHS.signIn);
    expect(server.calls('GET', '/users/me')).toHaveLength(0);
  });

  it('shows the sign-in screen without the network, and tries the cookie again at the next start', async () => {
    const server = fakeServer({ cookie: 'cookie-0', network: false });

    openTab(server);

    expect(await screen.findByText('Signed out')).toBeTruthy();
    expect(server.state.cookie).toBe('cookie-0');
  });

  it('keeps the session of the cookie when the user cannot be read at start', async () => {
    const server = fakeServer({ cookie: 'cookie-0' });
    server.state.meStatus = 503;

    openTab(server);

    expect(await screen.findByText('Signed out')).toBeTruthy();
    expect(server.calls('DELETE', '/sessions/current')).toHaveLength(0);
    expect(server.state.cookie).toBe('cookie-1');
  });

  it('asks for the cookie on sign-in and keeps no refresh token in the page', async () => {
    const server = fakeServer();
    openTab(server, { path: PATHS.signIn });
    await screen.findByText('Signed out');

    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Signed in as Lucía Martín')).toBeTruthy();
    expect(JSON.parse(server.calls('POST', '/sessions')[0]?.body ?? '')).toMatchObject({
      refreshTokenTransport: 'COOKIE',
    });
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it('after signing out, a reload shows the sign-in screen', async () => {
    const server = fakeServer({ cookie: 'cookie-0' });
    const { view } = openTab(server, { path: PATHS.signIn });
    await screen.findByText('Signed in as Lucía Martín');

    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await screen.findByText('Signed out');
    view.unmount();
    openTab(server);

    expect(await screen.findByText('Signed out')).toBeTruthy();
    expect(server.calls('DELETE', '/sessions/current')).toHaveLength(1);
  });

  it('a sign-out the server did not confirm is finished at the next start, which shows the sign-in screen', async () => {
    const server = fakeServer({ cookie: 'cookie-0' });
    const { view } = openTab(server, { path: PATHS.signIn });
    await screen.findByText('Signed in as Lucía Martín');
    server.state.signOutStatus = 503;

    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await screen.findByText('Signed out');
    view.unmount();
    server.state.signOutStatus = 204;
    openTab(server);

    expect(await screen.findByText('Signed out')).toBeTruthy();
    expect(server.calls('DELETE', '/sessions/current')).toHaveLength(2);
    expect(server.state.cookie).toBeNull();
    expect(window.localStorage.getItem('urbanpulse.sign-out-pending')).toBeNull();
  });

  it('keeps the sign-out to finish while the API cannot be reached', async () => {
    const server = fakeServer({ cookie: 'cookie-0' });
    const { view } = openTab(server, { path: PATHS.signIn });
    await screen.findByText('Signed in as Lucía Martín');
    server.state.network = false;

    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await screen.findByText('Signed out');
    view.unmount();
    openTab(server);

    expect(await screen.findByText('Signed out')).toBeTruthy();
    expect(window.localStorage.getItem('urbanpulse.sign-out-pending')).toBe('true');
    expect(server.calls('GET', '/users/me')).toHaveLength(1);
  });

  it('a new sign-in forgets a sign-out still to finish', async () => {
    window.localStorage.setItem('urbanpulse.sign-out-pending', 'true');
    const server = fakeServer();
    openTab(server, { path: PATHS.signIn });
    await screen.findByText('Signed out');

    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Signed in as Lucía Martín')).toBeTruthy();
    expect(window.localStorage.getItem('urbanpulse.sign-out-pending')).toBeNull();
  });

  it('two tabs that start together send their refreshes one at a time', async () => {
    let queue: Promise<unknown> = Promise.resolve();
    vi.stubGlobal('navigator', {
      ...navigator,
      locks: {
        request: (_name: string, refresh: () => Promise<unknown>) => {
          const run = queue.then(refresh, refresh);
          queue = run.catch(() => undefined);
          return run;
        },
      },
    });
    const server = fakeServer({ cookie: 'cookie-0' });

    await act(async () => {
      openTab(server);
      openTab(server);
    });

    await waitFor(() => expect(screen.getAllByText('Signed in as Lucía Martín')).toHaveLength(2));
    expect(server.calls('POST', '/sessions/refresh')).toHaveLength(2);
    expect(server.state.mostInFlight).toBe(1);
  });

  it('keeps both tokens in memory outside a secure context, as before', async () => {
    const server = fakeServer({ cookie: 'cookie-0' });

    openTab(server, { refreshTokenInCookie: false });

    expect(await screen.findByText('Signed out')).toBeTruthy();
    expect(server.requests).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByText('Signed in as Lucía Martín');
    expect(JSON.parse(server.calls('POST', '/sessions')[0]?.body ?? '')).not.toHaveProperty(
      'refreshTokenTransport',
    );
  });
});
