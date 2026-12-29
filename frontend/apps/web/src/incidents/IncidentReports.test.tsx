import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { components } from '@urbanpulse/api-client';
import type { Role } from '@urbanpulse/domain';
import { describe, expect, it } from 'vitest';

import { incidentPath } from '../routing/access';
import { fakeApi, json, onePage, renderApp } from '../test-utils';

type Incident = components['schemas']['IncidentResponse'];
type Report = components['schemas']['IncidentReportEntryResponse'];

/**
 * The *Reports* section of the detail (#338, ADR-0029): the report that opened the incident and
 * those of the incidents merged into it, paginated, never with who sent them.
 */

const INCIDENT: Incident = {
  id: '8a1b2c3d-4e5f-4a6b-9c7d-0e1f2a3b4c5d',
  title: 'Street light off',
  description: 'The street light in front of number 12 has been off for three days.',
  status: 'ASSIGNED',
  priority: 'HIGH',
  priorityReason: null,
  category: { id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', name: 'Street lighting' },
  location: {
    latitude: 36.7213,
    longitude: -4.4214,
    accuracy: 12.5,
    address: 'Calle Larios 12',
    addressStatus: 'AVAILABLE',
    addressSource: null,
    neighborhood: 'Centro Histórico',
    district: 'Centro',
    districtStatus: 'AVAILABLE',
    districtSource: null,
  },
  reportedAt: '2026-11-02T09:58:31Z',
  updatedAt: '2026-11-04T10:00:00Z',
  closedAt: null,
  mergedIntoId: null,
  version: 6,
};

const MERGED_ID = '3f1c2a9e-7b4d-4c1a-9e2f-5d6b7a8c9d0e';

const OWN: Report = {
  id: 'r1',
  title: 'Street light off',
  description: 'The street light in front of number 12 has been off for three days.',
  category: { id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', name: 'Street lighting' },
  location: { latitude: 36.7213, longitude: -4.4214, accuracy: 12.5 },
  reportedAt: '2026-11-02T09:58:31Z',
  originIncidentId: INCIDENT.id,
};

const JOINED: Report = {
  id: 'r2',
  title: 'Lamp post dark',
  description: 'The lamp post at the corner is dark at night.',
  category: null,
  location: { latitude: 36.7214, longitude: -4.4215, accuracy: null },
  reportedAt: '2026-11-03T18:20:00Z',
  originIncidentId: MERGED_ID,
};

function api(reports: (page: string | null) => Response, requestedPages: (string | null)[] = []) {
  return fakeApi({
    'GET /categories': () => json(200, [INCIDENT.category]),
    'GET /departments': () => json(200, []),
    'GET /technicians': () => json(200, onePage([])),
    [`GET /incidents/${INCIDENT.id}`]: () => json(200, INCIDENT),
    [`GET /incidents/${INCIDENT.id}/status-changes`]: () => json(200, onePage([])),
    [`GET /incidents/${INCIDENT.id}/classification-changes`]: () => json(200, onePage([])),
    [`GET /incidents/${INCIDENT.id}/comments`]: () => json(200, onePage([])),
    [`GET /incidents/${INCIDENT.id}/attachments`]: () => json(200, []),
    [`GET /incidents/${INCIDENT.id}/urban-context`]: () =>
      json(200, { status: 'UNAVAILABLE', capturedAt: null, weather: null }),
    [`GET /incidents/${INCIDENT.id}/reports`]: (request) => {
      const page = new URL(request.url).searchParams.get('page');
      requestedPages.push(page);
      return reports(page);
    },
  });
}

async function reportsSection() {
  return within(await screen.findByRole('region', { name: 'Reports' }));
}

describe('the reports of an incident (#338)', () => {
  it.each<Role>(['MUNICIPAL_OPERATOR', 'ADMINISTRATOR', 'TECHNICIAN'])(
    'shows %s every report, with a link to the incident a merged one opened',
    async (role) => {
      renderApp(incidentPath(INCIDENT.id), {
        role,
        fetch: api(() => json(200, onePage([OWN, JOINED]))),
      });
      const section = await reportsSection();

      const items = await section.findAllByRole('listitem');
      expect(items.map((item) => within(item).getAllByRole('paragraph')[0]?.textContent)).toEqual([
        'Street light off',
        'Lamp post dark',
      ]);
      expect(section.getByText('2 reports, from this incident and the ones merged into it.'));
      expect(within(items[0]!).queryByRole('link')).toBeNull();
      expect(
        within(items[1]!)
          .getByRole('link', { name: 'From a merged incident' })
          .getAttribute('href'),
      ).toBe(incidentPath(MERGED_ID));
      expect(within(items[1]!).getByText('No category chosen')).toBeDefined();
      expect(within(items[1]!).getByText('36.72140, -4.42150')).toBeDefined();
    },
  );

  it('never shows who sent a report', async () => {
    renderApp(incidentPath(INCIDENT.id), {
      role: 'MUNICIPAL_OPERATOR',
      // An author the API never sends: the section shows only the fields it knows.
      fetch: api(() =>
        json(
          200,
          onePage([{ ...OWN, reporter: { name: 'Ana García', email: 'ana@example.com' } }]),
        ),
      ),
    });
    const section = await reportsSection();

    await section.findByRole('listitem');
    expect(section.queryByText(/Ana García|ana@example.com/)).toBeNull();
  });

  it('reads the next page of reports on request', async () => {
    const pages: (string | null)[] = [];
    renderApp(incidentPath(INCIDENT.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: api(
        (page) =>
          json(200, {
            content: page === '1' ? [JOINED] : [OWN],
            page: { number: Number(page), size: 10, totalElements: 11, totalPages: 2 },
          }),
        pages,
      ),
    });
    const section = await reportsSection();

    await section.findByText('Street light off');
    await userEvent.click(section.getByRole('button', { name: 'Next page' }));

    expect(await section.findByText('Lamp post dark')).toBeDefined();
    expect(pages).toEqual(['0', '1']);
  });

  it('starts on the first page of the incident a link leads to, both already read', async () => {
    const other: Incident = { ...INCIDENT, id: MERGED_ID, title: 'Lamp post dark' };
    const twoPages = (first: Report, second: Report) => (request: Request) => {
      const page = Number(new URL(request.url).searchParams.get('page'));
      return json(200, {
        content: [page === 0 ? first : second],
        page: { number: page, size: 10, totalElements: 11, totalPages: 2 },
      });
    };
    const detailOf = (incident: Incident, reports: (request: Request) => Response) => ({
      [`GET /incidents/${incident.id}`]: () => json(200, incident),
      [`GET /incidents/${incident.id}/status-changes`]: () => json(200, onePage([])),
      [`GET /incidents/${incident.id}/classification-changes`]: () => json(200, onePage([])),
      [`GET /incidents/${incident.id}/comments`]: () => json(200, onePage([])),
      [`GET /incidents/${incident.id}/attachments`]: () => json(200, []),
      [`GET /incidents/${incident.id}/urban-context`]: () =>
        json(200, { status: 'UNAVAILABLE', capturedAt: null, weather: null }),
      [`GET /incidents/${incident.id}/reports`]: reports,
    });
    const fromOther = { ...OWN, id: 'r3', title: 'Other, first page', originIncidentId: MERGED_ID };
    const toFirst = { ...OWN, id: 'r4', title: 'Other, second page' };
    renderApp(incidentPath(INCIDENT.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: fakeApi({
        'GET /categories': () => json(200, [INCIDENT.category]),
        'GET /departments': () => json(200, []),
        'GET /technicians': () => json(200, onePage([])),
        ...detailOf(INCIDENT, twoPages(OWN, JOINED)),
        ...detailOf(other, twoPages(fromOther, toFirst)),
      }),
    });
    const next = async () =>
      userEvent.click((await reportsSection()).getByRole('button', { name: 'Next page' }));
    const follow = async () =>
      userEvent.click(
        await (await reportsSection()).findByRole('link', { name: 'From a merged incident' }),
      );

    await (await reportsSection()).findByText('Street light off');
    await next();
    await follow();
    expect(await screen.findByRole('heading', { name: 'Lamp post dark', level: 1 })).toBeDefined();
    expect(await (await reportsSection()).findByText('Other, first page')).toBeDefined();

    // Back to the first incident, already in the cache: its first page, at once.
    await next();
    await follow();
    expect(
      await screen.findByRole('heading', { name: 'Street light off', level: 1 }),
    ).toBeDefined();
    const section = await reportsSection();
    expect(section.queryByText(/^Other,/)).toBeNull();
    expect(section.getByText('Street light off')).toBeDefined();
    expect(section.queryByText('Lamp post dark')).toBeNull();
  });

  it('offers to read the reports again when they could not be loaded', async () => {
    let fail = true;
    renderApp(incidentPath(INCIDENT.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: api(() => (fail ? json(500, { status: 500 }) : json(200, onePage([OWN])))),
    });
    const section = await reportsSection();

    expect(
      await section.findByText('The reports could not be loaded. Try again in a moment.'),
    ).toBeDefined();
    fail = false;
    await userEvent.click(section.getByRole('button', { name: 'Try again' }));
    expect(await section.findByText('One citizen reported it.')).toBeDefined();
  });

  // T12 of #340: without network the list says the server cannot be reached and offers a retry.
  it('says the server cannot be reached without network, and reads the reports on retry', async () => {
    let offline = true;
    renderApp(incidentPath(INCIDENT.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: api(() => {
        if (offline) {
          throw new TypeError('Failed to fetch');
        }
        return json(200, onePage([OWN]));
      }),
    });
    const section = await reportsSection();

    expect(
      await section.findByText(
        'The server cannot be reached. Check your connection and try again.',
      ),
    ).toBeDefined();
    offline = false;
    await userEvent.click(section.getByRole('button', { name: 'Try again' }));
    expect(await section.findByText('One citizen reported it.')).toBeDefined();
  });

  it('leads a merged incident to the incident it was merged into', async () => {
    const merged: Incident = { ...INCIDENT, status: 'MERGED', mergedIntoId: MERGED_ID };
    renderApp(incidentPath(INCIDENT.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: fakeApi({
        'GET /categories': () => json(200, []),
        [`GET /incidents/${INCIDENT.id}`]: () => json(200, merged),
        [`GET /incidents/${INCIDENT.id}/status-changes`]: () => json(200, onePage([])),
        [`GET /incidents/${INCIDENT.id}/classification-changes`]: () => json(200, onePage([])),
        [`GET /incidents/${INCIDENT.id}/comments`]: () => json(200, onePage([])),
        [`GET /incidents/${INCIDENT.id}/attachments`]: () => json(200, []),
        [`GET /incidents/${INCIDENT.id}/urban-context`]: () =>
          json(200, { status: 'UNAVAILABLE', capturedAt: null, weather: null }),
        // Its reports moved to the incident it joined.
        [`GET /incidents/${INCIDENT.id}/reports`]: () => json(200, onePage([])),
      }),
    });

    const report = within(await screen.findByRole('region', { name: 'Report' }));
    expect(report.getByText(/Merged into another incident of the same problem/)).toBeDefined();
    expect(
      report
        .getByRole('link', { name: 'Open the incident it was merged into' })
        .getAttribute('href'),
    ).toBe(incidentPath(MERGED_ID));
    expect(
      await (
        await reportsSection()
      ).findByText('Its reports moved to the incident it was merged into.'),
    ).toBeDefined();
  });
});
