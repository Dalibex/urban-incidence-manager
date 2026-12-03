import { screen, within } from '@testing-library/react';
import type { components } from '@urbanpulse/api-client';
import { formatInstant } from '@urbanpulse/ui';
import { describe, expect, it } from 'vitest';

import { incidentPath } from '../routing/access';
import { fakeApi, json, onePage, renderApp } from '../test-utils';

type Incident = components['schemas']['IncidentResponse'];

/**
 * What the heading of the detail says about the incident (#383): its status, its priority and the
 * two dates, which the Report panel does not repeat.
 */

const INCIDENT: Incident = {
  id: '3f1c2a9e-7b4d-4c1a-9e2f-5d6b7a8c9d0e',
  title: 'Street light off',
  description: 'It has been off for three days.',
  status: 'VALIDATED',
  priority: 'HIGH',
  priorityReason: 'The street is dark near a school.',
  category: { id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', name: 'Street lighting' },
  location: {
    latitude: 36.7213,
    longitude: -4.4214,
    accuracy: 12.5,
    address: null,
    addressStatus: 'UNAVAILABLE' as const,
    addressSource: null,
    neighborhood: null,
    district: null,
    districtStatus: 'PENDING',
    districtSource: null,
  },
  reportedAt: '2026-11-02T09:58:31Z',
  updatedAt: '2026-11-03T14:20:00Z',
  closedAt: null,
  mergedIntoId: null,
  version: 3,
};

function open(incident: Incident) {
  renderApp(incidentPath(incident.id), {
    role: 'MUNICIPAL_OPERATOR',
    fetch: fakeApi({
      'GET /categories': () => json(200, []),
      [`GET /incidents/${incident.id}`]: () => json(200, incident),
      [`GET /incidents/${incident.id}/status-changes`]: () => json(200, onePage([])),
      [`GET /incidents/${incident.id}/attachments`]: () => json(200, []),
      [`GET /incidents/${incident.id}/urban-context`]: () =>
        json(200, { status: 'UNAVAILABLE', capturedAt: null, weather: null }),
    }),
  });
}

async function heading() {
  const title = await screen.findByRole('heading', { level: 1, name: 'Street light off' });
  return within(title.closest('header')!);
}

describe('the heading of the incident detail (#383)', () => {
  it('says the priority of a classified incident', async () => {
    open(INCIDENT);

    expect((await heading()).getByText('Priority: High')).toBeTruthy();
  });

  it('says the priority is not set instead of leaving it out', async () => {
    open({ ...INCIDENT, priority: null, priorityReason: null });

    const header = await heading();
    expect(header.getByText('Priority not set')).toBeTruthy();
    expect(header.queryByText(/^Priority: /)).toBeNull();
  });

  it('shows when it was reported and last changed as machine-readable times', async () => {
    open(INCIDENT);

    const header = await heading();
    const reported = header.getByText(/^Reported/);
    const changed = header.getByText(/^Last change/);
    expect(reported.querySelector('time')?.getAttribute('datetime')).toBe(INCIDENT.reportedAt);
    expect(reported.textContent).toContain(formatInstant(INCIDENT.reportedAt));
    expect(changed.querySelector('time')?.getAttribute('datetime')).toBe(INCIDENT.updatedAt);
    expect(changed.textContent).toContain(formatInstant(INCIDENT.updatedAt));
  });

  it('does not list the priority or the dates again in the Report panel', async () => {
    open(INCIDENT);

    const report = within(await screen.findByRole('region', { name: 'Report' }));
    expect(report.queryByText('Priority', { selector: 'dt' })).toBeNull();
    expect(report.queryByText('Reported', { selector: 'dt' })).toBeNull();
    expect(report.queryByText('Last change', { selector: 'dt' })).toBeNull();
    // What only the panel says stays there.
    expect(report.getByText('Category', { selector: 'dt' })).toBeTruthy();
    expect(report.getByText('Why this priority', { selector: 'dt' })).toBeTruthy();
  });
});
