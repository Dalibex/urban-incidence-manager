import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import type { components } from '@urbanpulse/api-client';
import type { Role } from '@urbanpulse/domain';
import { useEffect } from 'react';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { vi } from 'vitest';

import type { MapArea } from './incidents/incident-queries';
import { createQueryClient } from './query-client';
import { routes } from './routing/routes';
import { SessionProvider, type SessionUser } from './session/SessionContext';

/** The part of the city a map stand-in reports once drawn, as the real map does on load. */
export const FIRST_MAP_AREA: MapArea = {
  minLatitude: 36.65,
  minLongitude: -4.55,
  maxLatitude: 36.78,
  maxLongitude: -4.3,
};

/**
 * For a stand-in of `IncidentMap`: reports {@link FIRST_MAP_AREA} once mounted, as the real map does
 * on load. The map page reads no position until the map reports its area (#360).
 */
export function useReportFirstMapArea(onAreaChange: ((area: MapArea) => void) | undefined) {
  useEffect(() => {
    onAreaChange?.(FIRST_MAP_AREA);
    // Once, as the load of the real map.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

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

/**
 * The report that opened `incident`, as `GET /incidents/{id}/reports` lists it (ADR-0029): what the
 * citizen sent, never who they are.
 */
export function reportOf(
  incident: Pick<
    components['schemas']['IncidentResponse'],
    'id' | 'title' | 'description' | 'category' | 'location' | 'reportedAt'
  >,
): components['schemas']['IncidentReportEntryResponse'] {
  const { latitude, longitude, accuracy } = incident.location;
  return {
    id: `report-of-${incident.id}`,
    title: incident.title,
    description: incident.description,
    category: incident.category,
    location: { latitude, longitude, accuracy },
    reportedAt: incident.reportedAt,
    originIncidentId: incident.id,
  };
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

const TONE_PREFIX = { error: 'Error', info: 'Note', success: 'Done' } as const;
type Tone = keyof typeof TONE_PREFIX;

/** The polite region of a `FormMessage` that says `message` now, if there is one. */
export function queryFormMessage(message: string, tone: Tone = 'error'): HTMLElement | undefined {
  const text = `${TONE_PREFIX[tone]}: ${message}`;
  return screen.queryAllByRole('status').find((region) => region.textContent === text);
}

/** Waits for the polite region of a `FormMessage` that says `message`, and returns it. */
export function findFormMessage(message: string, tone: Tone = 'error'): Promise<HTMLElement> {
  return waitFor(() => {
    const region = queryFormMessage(message, tone);
    if (!region) {
      throw new Error(`No ${tone} message says "${message}"`);
    }
    return region;
  });
}
