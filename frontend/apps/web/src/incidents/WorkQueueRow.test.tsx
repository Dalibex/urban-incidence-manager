import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { components } from '@urbanpulse/api-client';
import { describe, expect, it } from 'vitest';

import { incidentPath, PATHS } from '../routing/access';
import { fakeApi, json, onePage, renderApp } from '../test-utils';

type Incident = components['schemas']['IncidentResponse'];

const NO_PAGE = { content: [], page: { number: 0, size: 100, totalElements: 0, totalPages: 0 } };

const INCIDENT: Incident = {
  id: '9b2e4f1a-3c5d-4e6f-8a7b-1c2d3e4f5a6b',
  title: 'Pothole on Calle Larios',
  description: 'A deep pothole in the bus lane.',
  status: 'ASSIGNED',
  priority: 'HIGH',
  priorityReason: 'Buses cross it.',
  category: { id: 'c1', name: 'Pavement' },
  location: {
    latitude: 36.7213,
    longitude: -4.4214,
    accuracy: 12.5,
    address: 'Calle Larios 12',
    addressStatus: 'AVAILABLE',
    addressSource: null,
    neighborhood: null,
    district: null,
    districtStatus: 'PENDING',
    districtSource: null,
  },
  reportedAt: '2026-11-02T09:58:31Z',
  updatedAt: '2026-11-03T08:12:00Z',
  closedAt: null,
  mergedIntoId: null,
  version: 1,
};

function queueApi() {
  return fakeApi({
    'GET /incidents': () =>
      json(200, {
        content: [
          {
            id: INCIDENT.id,
            title: INCIDENT.title,
            status: INCIDENT.status,
            priority: INCIDENT.priority,
            category: INCIDENT.category,
            address: INCIDENT.location.address,
            addressStatus: 'AVAILABLE',
            reportedAt: INCIDENT.reportedAt,
            updatedAt: INCIDENT.updatedAt,
          },
        ],
        page: { number: 0, size: 20, totalElements: 1, totalPages: 1 },
      }),
    'GET /categories': () => json(200, []),
    'GET /departments': () => json(200, []),
    [`GET /incidents/${INCIDENT.id}`]: () => json(200, INCIDENT),
    [`GET /incidents/${INCIDENT.id}/status-changes`]: () => json(200, onePage([])),
    [`GET /incidents/${INCIDENT.id}/classification-changes`]: () => json(200, NO_PAGE),
    [`GET /incidents/${INCIDENT.id}/comments`]: () => json(200, NO_PAGE),
    [`GET /incidents/${INCIDENT.id}/attachments`]: () => json(200, []),
    [`GET /incidents/${INCIDENT.id}/urban-context`]: () =>
      json(200, { status: 'UNAVAILABLE', capturedAt: null, weather: null }),
  });
}

describe('work queue row (#382)', () => {
  it('opens the detail from a click on a cell and leads back to the queue as it was left', async () => {
    const queue = `${PATHS.workQueue}?status=ASSIGNED&priority=HIGH`;
    const router = renderApp(queue, { role: 'TECHNICIAN', fetch: queueApi() });

    await userEvent.click(await screen.findByText('Pavement'));

    expect(await screen.findByRole('heading', { level: 1, name: INCIDENT.title })).toBeDefined();
    expect(router.state.location.pathname).toBe(incidentPath(INCIDENT.id));

    await userEvent.click(screen.getByRole('link', { name: 'Back to the work queue' }));

    const { pathname, search } = router.state.location;
    expect(pathname + search).toBe(queue);
  });
});
