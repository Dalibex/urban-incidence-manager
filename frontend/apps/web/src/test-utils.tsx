import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { Role } from '@urbanpulse/domain';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { vi } from 'vitest';

import { createQueryClient } from './query-client';
import { routes } from './routing/routes';
import { SessionProvider, type SessionUser } from './session/SessionContext';

export function userWith(role: Role): SessionUser {
  return { id: 'user-1', name: 'Lucía Martín', email: 'lucia.martin@example.com', role };
}

type Answer = (request: Request) => Response | Promise<Response>;

/** Fake API answering by "METHOD /path"; an unexpected request fails the test. */
export function fakeApi(answers: Record<string, Answer>) {
  return vi.fn(async (request: Request) => {
    const path = new URL(request.url).pathname.replace('/api/v1', '');
    const answer = answers[`${request.method} ${path}`];
    if (!answer) {
      throw new Error(`Unexpected request ${request.method} ${path}`);
    }
    return answer(request);
  });
}

export function json(status: number, body: unknown): Response {
  const contentType = status >= 400 ? 'application/problem+json' : 'application/json';
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': contentType } });
}

/** The only page of a paginated listing, as the API answers it when everything fits in one. */
export function onePage<T>(content: T[]) {
  return {
    content,
    page: {
      number: 0,
      size: 100,
      totalElements: content.length,
      totalPages: content.length === 0 ? 0 : 1,
    },
  };
}

interface RenderOptions {
  role?: Role | null;
  fetch?: (request: Request) => Promise<Response>;
  /** Another user id than {@link userWith}'s, for what is kept per user. */
  userId?: string;
  /** The cache of the app, for a test that makes the page read its data again. */
  queryClient?: QueryClient;
}

/** Renders the real route table at `path`, signed in as `role` or signed out. */
export function renderApp(
  path: string,
  {
    role = null,
    fetch = fakeApi({}),
    userId,
    // A new cache per test, so no test reads the data of another.
    queryClient = createQueryClient({ retryDelay: 0 }),
  }: RenderOptions = {},
) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const user = role ? { ...userWith(role), ...(userId && { id: userId }) } : null;
  render(
    <QueryClientProvider client={queryClient}>
      <SessionProvider initialUser={user} fetch={fetch}>
        <RouterProvider router={router} />
      </SessionProvider>
    </QueryClientProvider>,
  );
  return router;
}
