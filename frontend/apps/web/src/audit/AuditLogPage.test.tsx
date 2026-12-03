import { onlineManager } from '@tanstack/react-query';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PATHS } from '../routing/access';
import { fakeApi, json, renderApp } from '../test-utils';
import { EMPTY_STATISTICS, STATISTICS } from './audit-statistics.fixtures';

// Plotly needs SVG measurements jsdom lacks; the tables carry the figures.
vi.mock('./AuditPlot', () => ({
  DaysChart: () => null,
  ActorsChart: () => null,
  StatusTimeChart: () => null,
}));

const LIST_TABLE = { name: 'Audit entries, newest first' };

const ANA = { id: '7c2e4b1a-9d3f-4e8a-b6c5-1f0a2d3e4b5c', name: 'Ana Admin' };
const INCIDENT_ID = '2b8d4f6a-1c3e-4a5b-9d7f-0e2c4a6b8d1f';

const ENTRIES = [
  {
    id: '9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d',
    instant: '2026-11-02T09:58:31Z',
    actor: ANA,
    action: 'CHANGE_ROLE',
    target: { type: 'USER', id: '11111111-1111-4111-8111-111111111111', label: 'Pedro Gómez' },
    details: { before: { role: 'TECHNICIAN' }, after: { role: 'MUNICIPAL_OPERATOR' } },
  },
  {
    id: '8a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d',
    instant: '2026-11-02T09:00:00Z',
    actor: ANA,
    action: 'CLASSIFY_INCIDENT',
    target: { type: 'INCIDENT', id: INCIDENT_ID, label: 'Broken streetlight' },
    details: null,
  },
  {
    id: '7a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d',
    instant: '2026-11-01T08:00:00Z',
    actor: ANA,
    action: 'CREATE_USER',
    target: { type: 'USER', id: '22222222-2222-4222-8222-222222222222', label: null },
    details: { before: {}, after: { role: 'ANALYST' } },
  },
];

type Answer = (request: Request) => Response | Promise<Response>;

interface StatisticsOptions {
  /** Receives the query of every `GET /audit-statistics`. */
  requests?: URLSearchParams[];
  answer?: Answer;
}

function auditApi(
  requests: URLSearchParams[],
  content: unknown[] = ENTRIES,
  {
    requests: statisticsRequests = [],
    answer = () => json(200, STATISTICS),
  }: StatisticsOptions = {},
) {
  return fakeApi({
    'GET /audit-statistics': (request) => {
      statisticsRequests.push(new URL(request.url).searchParams);
      return answer(request);
    },
    'GET /audit-entries': (request) => {
      requests.push(new URL(request.url).searchParams);
      return json(200, {
        content,
        page: { number: 0, size: 20, totalElements: content.length, totalPages: 1 },
      });
    },
  });
}

// 23:30 in UTC is already 12 November in Málaga (UTC+1): the default period ends that day. Its
// first day, 14 October, is still summer time (UTC+2) in Málaga.
const NOW = new Date('2026-11-11T23:30:00Z');
const DEFAULT_FROM = '2026-10-13T22:00:00.000Z';
const DEFAULT_TO = '2026-11-12T23:00:00.000Z';

function renderAsAdmin(path: string, requests: URLSearchParams[] = [], content?: unknown[]) {
  return renderApp(path, { role: 'ADMINISTRATOR', fetch: auditApi(requests, content) });
}

afterEach(() => {
  onlineManager.setOnline(true);
  vi.useRealTimers();
});

describe('audit log', () => {
  // jsdom is always online, so a failing fetch alone does not show this: with the browser offline,
  // React Query would pause the request and the screen would keep loading.
  it('says the server cannot be reached while the browser is offline', async () => {
    onlineManager.setOnline(false);
    const fetch = fakeApi({
      'GET /audit-entries': () => {
        throw new TypeError('Failed to fetch');
      },
      'GET /audit-statistics': () => json(200, STATISTICS),
    });
    renderApp(PATHS.auditLog, { role: 'ADMINISTRATOR', fetch });

    expect((await screen.findByRole('alert')).textContent).toContain(
      'The server cannot be reached. Check your connection and try again.',
    );
    expect(screen.getByRole('button', { name: 'Try again' })).toBeDefined();
  });

  it('lists the entries with their actor, action, record and changes', async () => {
    renderAsAdmin(PATHS.auditLog);

    const rows = within(await screen.findByRole('table', LIST_TABLE))
      .getAllByRole('row')
      .slice(1);
    expect(rows).toHaveLength(3);
    expect(rows[0]!.textContent).toContain('Role changed');
    expect(rows[0]!.textContent).toContain('Pedro Gómez');
    // The arrow is seen; screen readers hear "changed to" instead.
    expect(rows[0]!.textContent).toContain('Role: Technician → changed to Municipal operator');
    expect(within(rows[0]!).getByText('→').getAttribute('aria-hidden')).toBe('true');
    expect(within(rows[1]!).getByRole('link', { name: 'Broken streetlight' })).toBeDefined();
    expect(rows[1]!.textContent).toContain('No details');
    expect(rows[2]!.textContent).toContain('No longer exists');
  });

  // #491: the table scrolls sideways in a narrow window, and a keyboard can only scroll it if the
  // box takes the focus.
  it('puts the table in a focusable region named by its caption', async () => {
    renderAsAdmin(PATHS.auditLog);

    const region = await screen.findByRole('region', { name: 'Audit entries, newest first' });
    expect(region.tabIndex).toBe(0);
    expect(within(region).getByRole('table')).toBeDefined();
  });

  // #382: the changes read as the detail of an incident does, never as keys and ids.
  it('names the changed fields, the priority and the category of a classification', async () => {
    const LIGHTING = { id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f', name: 'Street lighting' };
    const classified = {
      ...ENTRIES[1],
      details: {
        before: { categoryId: null, priority: null, priorityReason: null },
        after: { categoryId: LIGHTING.id, priority: 'MEDIUM', priorityReason: 'Dark street.' },
      },
    };
    const fetch = fakeApi({
      'GET /audit-entries': () =>
        json(200, {
          content: [classified],
          page: { number: 0, size: 20, totalElements: 1, totalPages: 1 },
        }),
      'GET /categories': () => json(200, [LIGHTING]),
      'GET /audit-statistics': () => json(200, STATISTICS),
    });
    renderApp(PATHS.auditLog, { role: 'ADMINISTRATOR', fetch });

    const [, row] = within(await screen.findByRole('table', LIST_TABLE)).getAllByRole('row');
    expect(await within(row!).findByText(/Street lighting/)).toBeDefined();
    const changes = within(row!)
      .getAllByRole('listitem')
      .map((item) => item.textContent);
    expect(changes).toEqual([
      'Category: none → changed to Street lighting',
      'Priority: none → changed to Medium',
      'Priority reason: none → changed to Dark street.',
    ]);
    expect(screen.getByText('1 entry').getAttribute('role')).toBe('status');
  });

  // #355: the fields of the incident actions read in words, never as keys.
  it('names the fields of a status change, an assignment and a comment', async () => {
    const incident = { type: 'INCIDENT', id: INCIDENT_ID, label: 'Broken streetlight' };
    const entry = (action: string, before: object, after: object) => ({
      id: crypto.randomUUID(),
      instant: '2026-11-02T09:00:00Z',
      actor: ANA,
      action,
      target: incident,
      details: { before, after },
    });
    renderAsAdmin(
      PATHS.auditLog,
      [],
      [
        entry(
          'CHANGE_INCIDENT_STATUS',
          { status: 'ASSIGNED' },
          { status: 'IN_PROGRESS', reasonGiven: true },
        ),
        entry(
          'ASSIGN_INCIDENT',
          { status: 'VALIDATED' },
          {
            status: 'ASSIGNED',
            departmentId: '5d6e7f80-9a1b-4c2d-8e3f-4a5b6c7d8e9f',
            departmentName: 'Street lighting',
            technicianId: '6e7f8091-a2b3-4c4d-9e5f-5b6c7d8e9fa0',
            technicianName: 'Sergio Molina',
            teamGiven: false,
          },
        ),
        entry('COMMENT_INCIDENT', {}, { internal: true }),
      ],
    );

    const rows = within(await screen.findByRole('table', LIST_TABLE))
      .getAllByRole('row')
      .slice(1);
    expect(rows[0]!.textContent).toContain('Incident status: Assigned → changed to In progress');
    expect(rows[0]!.textContent).toContain('Reason given: yes');
    expect(rows[1]!.textContent).toContain('Department: Street lighting');
    expect(rows[1]!.textContent).toContain('Technician: Sergio Molina');
    expect(rows[1]!.textContent).not.toContain('5d6e7f80');
    expect(rows[1]!.textContent).toContain('Incident status: Validated → changed to Assigned');
    expect(rows[1]!.textContent).toContain('Team given: no');
    expect(rows[2]!.textContent).toContain('Internal note: yes');
    expect(rows[0]!.textContent).not.toContain('reasonGiven');
  });

  // #355: an information request is its own action, with no field to show.
  it('shows an information request by its own label, without details', async () => {
    // Arrange
    const request = {
      id: '6a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d',
      instant: '2026-11-02T09:00:00Z',
      actor: ANA,
      action: 'REQUEST_INCIDENT_INFORMATION',
      target: { type: 'INCIDENT', id: INCIDENT_ID, label: 'Broken streetlight' },
      details: { before: {}, after: {} },
    };

    // Act
    renderAsAdmin(PATHS.auditLog, [], [request]);
    const [, row] = within(await screen.findByRole('table', LIST_TABLE)).getAllByRole('row');

    // Assert
    expect(row!.textContent).toContain('Information requested');
    expect(row!.textContent).not.toContain('Incident status changed');
    expect(row!.textContent).toContain('No details');
  });

  // #355: an assignee that was deleted has no name; the id is not shown, the record is gone.
  it('says "No longer exists" for a department and a technician that have no name', async () => {
    // Arrange
    const departmentId = '7f8091a2-b3c4-4d5e-8f6a-6c7d8e9fa0b1';
    const technicianId = '8091a2b3-c4d5-4e6f-9a7b-7d8e9fa0b1c2';
    const assignment = {
      id: '5a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d',
      instant: '2026-11-02T09:00:00Z',
      actor: ANA,
      action: 'ASSIGN_INCIDENT',
      target: { type: 'INCIDENT', id: INCIDENT_ID, label: 'Broken streetlight' },
      details: {
        before: { status: 'VALIDATED' },
        after: { status: 'ASSIGNED', departmentId, technicianId, teamGiven: false },
      },
    };

    // Act
    renderAsAdmin(PATHS.auditLog, [], [assignment]);
    const [, row] = within(await screen.findByRole('table', LIST_TABLE)).getAllByRole('row');

    // Assert
    expect(row!.textContent).toContain('Department: No longer exists');
    expect(row!.textContent).toContain('Technician: No longer exists');
    expect(row!.textContent).not.toContain(departmentId);
    expect(row!.textContent).not.toContain(technicianId);
  });

  it('filters by the actor of a row and shows them in a chip that removes the filter', async () => {
    const requests: URLSearchParams[] = [];
    const router = renderAsAdmin(`${PATHS.auditLog}?page=2`, requests);

    const [first] = await screen.findAllByRole('button', {
      name: 'Show only the entries of Ana Admin',
    });
    await userEvent.click(first!);

    const chip = await screen.findByRole('button', { name: 'Remove the actor filter: Ana Admin' });
    expect(requests.at(-1)!.get('actorId')).toBe(ANA.id);
    // Another filter gives other pages, so it starts on the first one.
    expect(router.state.location.search).toBe(`?actorId=${ANA.id}`);

    await userEvent.click(chip);

    expect(router.state.location.search).toBe('');
  });

  // The address holds only the id, so a page without their rows cannot tell the name.
  it('names the actor generically when no row tells their name', async () => {
    renderAsAdmin(`${PATHS.auditLog}?actorId=${ANA.id}&action=CHANGE_PASSWORD`, [], []);

    expect(await screen.findByText('No entries match these filters')).toBeDefined();
    expect(
      screen.getByRole('button', { name: 'Remove the actor filter: the chosen user' }),
    ).toBeDefined();
  });

  describe('filter by incident', () => {
    it('requests the incident with no days when "Show only this incident" is pressed', async () => {
      // Arrange
      vi.useFakeTimers({ shouldAdvanceTime: true, now: NOW });
      const requests: URLSearchParams[] = [];
      renderAsAdmin(PATHS.auditLog, requests);
      const button = await screen.findByRole('button', {
        name: 'Show only this incident: Broken streetlight',
      });

      // Act
      await userEvent.click(button);

      // Assert
      await screen.findByRole('button', { name: 'Remove the incident filter: Broken streetlight' });
      const last = requests.at(-1)!;
      expect(last.get('incidentId')).toBe(INCIDENT_ID);
      expect(last.has('from')).toBe(false);
      expect(last.has('to')).toBe(false);
    });

    it('offers the button only on entries about an incident', async () => {
      // Arrange
      renderAsAdmin(PATHS.auditLog);

      // Act
      await screen.findByRole('table', LIST_TABLE);

      // Assert
      expect(screen.getAllByText('Show only this incident')).toHaveLength(1);
    });

    it('removes the incident filter when its chip is removed', async () => {
      // Arrange
      const router = renderAsAdmin(`${PATHS.auditLog}?incidentId=${INCIDENT_ID}`);
      const chip = await screen.findByRole('button', {
        name: 'Remove the incident filter: Broken streetlight',
      });

      // Act
      await userEvent.click(chip);

      // Assert
      expect(router.state.location.search).toBe('');
    });

    it('names the incident generically when no row tells its label', async () => {
      // Arrange & Act
      renderAsAdmin(`${PATHS.auditLog}?incidentId=${INCIDENT_ID}`, [], []);

      // Assert
      expect(
        await screen.findByRole('button', {
          name: 'Remove the incident filter: the chosen incident',
        }),
      ).toBeDefined();
    });
  });

  describe('default period', () => {
    it('requests the last 30 days of Málaga when the address has no days', async () => {
      // Arrange
      vi.useFakeTimers({ shouldAdvanceTime: true, now: NOW });
      const requests: URLSearchParams[] = [];

      // Act
      renderAsAdmin(PATHS.auditLog, requests);
      await screen.findByRole('table', LIST_TABLE);

      // Assert
      expect(requests[0]!.get('from')).toBe(DEFAULT_FROM);
      expect(requests[0]!.get('to')).toBe(DEFAULT_TO);
    });

    it('shows the default days in the day fields without writing them to the address', async () => {
      // Arrange
      vi.useFakeTimers({ shouldAdvanceTime: true, now: NOW });

      // Act
      const router = renderAsAdmin(PATHS.auditLog);
      await screen.findByRole('table', LIST_TABLE);

      // Assert
      expect((screen.getByLabelText('From') as HTMLInputElement).value).toBe('2026-10-14');
      expect((screen.getByLabelText('To') as HTMLInputElement).value).toBe('2026-11-12');
      expect(router.state.location.search).toBe('');
    });

    it('uses the days of the address instead of the default', async () => {
      // Arrange
      vi.useFakeTimers({ shouldAdvanceTime: true, now: NOW });
      const requests: URLSearchParams[] = [];

      // Act
      renderAsAdmin(`${PATHS.auditLog}?from=2026-11-01&to=2026-11-05`, requests);
      await screen.findByRole('table', LIST_TABLE);

      // Assert
      expect(requests[0]!.get('from')).toBe('2026-10-31T23:00:00.000Z');
      expect(requests[0]!.get('to')).toBe('2026-11-05T23:00:00.000Z');
    });

    it('goes back to the 30 days when the filters are cleared', async () => {
      // Arrange
      vi.useFakeTimers({ shouldAdvanceTime: true, now: NOW });
      const requests: URLSearchParams[] = [];
      const router = renderAsAdmin(`${PATHS.auditLog}?from=2026-11-01&to=2026-11-05`, requests);
      await screen.findByRole('table', LIST_TABLE);

      // Act
      await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));

      // Assert
      await vi.waitFor(() => expect(requests.at(-1)!.get('from')).toBe(DEFAULT_FROM));
      expect(requests.at(-1)!.get('to')).toBe(DEFAULT_TO);
      expect(router.state.location.search).toBe('');
    });
  });

  describe('days the user did not set', () => {
    const day = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

    it.each([
      [
        'To',
        '2026-11-05',
        'to',
        '2026-11-05T23:00:00.000Z',
        'from',
        DEFAULT_FROM,
        '?from=2026-10-14&to=2026-11-05',
      ],
      [
        'From',
        '2026-09-01',
        'from',
        '2026-08-31T22:00:00.000Z',
        'to',
        DEFAULT_TO,
        '?from=2026-09-01&to=2026-11-12',
      ],
    ])(
      'keeps the other day the bar shows when only %s is set',
      async (label, value, param, instant, other, otherInstant, search) => {
        // Arrange
        vi.useFakeTimers({ shouldAdvanceTime: true, now: NOW });
        const requests: URLSearchParams[] = [];
        const router = renderAsAdmin(PATHS.auditLog, requests);
        await screen.findByRole('table', LIST_TABLE);

        // Act
        fireEvent.change(day(label), { target: { value } });

        // Assert
        await vi.waitFor(() => expect(requests.at(-1)!.get(param)).toBe(instant));
        expect(requests.at(-1)!.get(other)).toBe(otherInstant);
        expect(router.state.location.search).toBe(search);
      },
    );

    it.each(['From', 'To'])(
      'does not add the other day to the address when %s is cleared',
      async (label) => {
        // Arrange
        vi.useFakeTimers({ shouldAdvanceTime: true, now: NOW });
        const router = renderAsAdmin(PATHS.auditLog);
        await screen.findByRole('table', LIST_TABLE);

        // Act
        fireEvent.change(day(label), { target: { value: '' } });

        // Assert
        expect(router.state.location.search).toBe('');
      },
    );

    it('keeps the incident and writes only From when From is set after "Show only this incident"', async () => {
      // Arrange
      vi.useFakeTimers({ shouldAdvanceTime: true, now: NOW });
      const requests: URLSearchParams[] = [];
      const router = renderAsAdmin(PATHS.auditLog, requests);
      await userEvent.click(
        await screen.findByRole('button', { name: 'Show only this incident: Broken streetlight' }),
      );
      await screen.findByRole('button', { name: 'Remove the incident filter: Broken streetlight' });

      // Act
      fireEvent.change(day('From'), { target: { value: '2026-09-01' } });

      // Assert
      await vi.waitFor(() => expect(requests.at(-1)!.get('from')).toBe('2026-08-31T22:00:00.000Z'));
      expect(requests.at(-1)!.get('incidentId')).toBe(INCIDENT_ID);
      expect(requests.at(-1)!.has('to')).toBe(false);
      expect(router.state.location.search).toBe(`?incidentId=${INCIDENT_ID}&from=2026-09-01`);
    });
  });

  describe('period note', () => {
    it('says the last 30 days are shown while the address has no days', async () => {
      // Arrange & Act
      renderAsAdmin(PATHS.auditLog);
      await screen.findByRole('table', LIST_TABLE);

      // Assert
      expect(screen.getByText(/Showing the last 30 days\./)).toBeDefined();
    });

    it('is hidden when the address has a day', async () => {
      // Arrange & Act
      renderAsAdmin(`${PATHS.auditLog}?from=2026-11-01`);
      await screen.findByRole('table', LIST_TABLE);

      // Assert
      expect(screen.queryByText(/Showing the last 30 days/)).toBeNull();
    });

    it('tells how to see older entries when the default period has none', async () => {
      // Arrange & Act
      renderAsAdmin(PATHS.auditLog, [], []);

      // Assert
      expect(await screen.findByText('No entries in the last 30 days')).toBeDefined();
      expect(screen.getByText('Move From back to see older entries.')).toBeDefined();
      expect(screen.queryByText(/Showing the last 30 days/)).toBeNull();
      expect(document.body.textContent.match(/Move From back/g)).toHaveLength(1);
    });
  });

  describe('focus after removing a chip', () => {
    it('moves to the first filter field when the actor chip is removed', async () => {
      // Arrange
      renderAsAdmin(`${PATHS.auditLog}?actorId=${ANA.id}`);
      const chip = await screen.findByRole('button', {
        name: 'Remove the actor filter: Ana Admin',
      });

      // Act
      await userEvent.click(chip);

      // Assert
      expect(document.activeElement).toBe(screen.getAllByRole('checkbox')[0]);
    });

    it('moves to the first filter field when the incident chip is removed', async () => {
      // Arrange
      renderAsAdmin(`${PATHS.auditLog}?incidentId=${INCIDENT_ID}`);
      const chip = await screen.findByRole('button', {
        name: 'Remove the incident filter: Broken streetlight',
      });

      // Act
      await userEvent.click(chip);

      // Assert
      expect(document.activeElement).toBe(screen.getAllByRole('checkbox')[0]);
    });
  });

  describe('incident target by role', () => {
    it('is text, not a link, for the auditor', async () => {
      // Arrange & Act
      renderApp(PATHS.auditLog, { role: 'AUDITOR', fetch: auditApi([]) });
      const table = await screen.findByRole('table', LIST_TABLE);

      // Assert
      expect(within(table).queryByRole('link', { name: 'Broken streetlight' })).toBeNull();
      expect(within(table).getByText('Broken streetlight')).toBeDefined();
    });

    it('stays a link for the administrator', async () => {
      // Arrange & Act
      renderAsAdmin(PATHS.auditLog);
      const table = await screen.findByRole('table', LIST_TABLE);

      // Assert
      expect(within(table).getByRole('link', { name: 'Broken streetlight' })).toBeDefined();
    });
  });

  describe('overview', () => {
    const NO_NETWORK: Answer = () => {
      throw new TypeError('Failed to fetch');
    };
    const SERVER_ERROR: Answer = () =>
      json(500, { type: 'about:blank', title: 'Internal Server Error', status: 500 });

    function renderOverview(
      path: string = PATHS.auditLog,
      statistics: StatisticsOptions = {},
      role: 'ADMINISTRATOR' | 'AUDITOR' = 'ADMINISTRATOR',
    ) {
      return renderApp(path, { role, fetch: auditApi([], ENTRIES, statistics) });
    }

    /** The text beside a figure's label: its value. */
    function figure(label: string): string {
      return screen.getByText(label).parentElement!.textContent!.replace(label, '');
    }

    function cellsOf(name: string): string[][] {
      return within(screen.getByRole('table', { name }))
        .getAllByRole('row')
        .map((row) => [...row.querySelectorAll('th, td')].map((cell) => cell.textContent!));
    }

    describe('request', () => {
      // Mutant: the statistics are asked without the filters of the list.
      it('asks for the last 30 days of Málaga, and for no page, size or sort', async () => {
        // Arrange
        vi.useFakeTimers({ shouldAdvanceTime: true, now: NOW });
        const requests: URLSearchParams[] = [];

        // Act
        renderOverview(`${PATHS.auditLog}?page=2`, { requests });
        await vi.waitFor(() => expect(requests.length).toBeGreaterThan(0));

        // Assert
        const query = requests[0]!;
        expect(query.get('from')).toBe(DEFAULT_FROM);
        expect(query.get('to')).toBe(DEFAULT_TO);
        expect(['page', 'size', 'sort'].filter((name) => query.has(name))).toEqual([]);
      });

      it('sends the actor, the actions and the incident of the address', async () => {
        // Arrange
        const requests: URLSearchParams[] = [];
        const search = `?from=2026-11-01&to=2026-11-05&actorId=${ANA.id}&action=CREATE_USER&action=CHANGE_ROLE&incidentId=${INCIDENT_ID}`;

        // Act
        renderOverview(`${PATHS.auditLog}${search}`, { requests });
        await vi.waitFor(() => expect(requests.length).toBeGreaterThan(0));

        // Assert
        const query = requests[0]!;
        expect(query.get('from')).toBe('2026-10-31T23:00:00.000Z');
        expect(query.get('to')).toBe('2026-11-05T23:00:00.000Z');
        expect(query.get('actorId')).toBe(ANA.id);
        expect(query.getAll('action')).toEqual(['CREATE_USER', 'CHANGE_ROLE']);
        expect(query.get('incidentId')).toBe(INCIDENT_ID);
      });

      it('asks again with the new filter when the filters change', async () => {
        // Arrange
        const requests: URLSearchParams[] = [];
        renderOverview(PATHS.auditLog, { requests });
        const [first] = await screen.findAllByRole('button', {
          name: 'Show only the entries of Ana Admin',
        });

        // Act
        await userEvent.click(first!);

        // Assert
        await vi.waitFor(() => expect(requests.at(-1)!.get('actorId')).toBe(ANA.id));
        expect(['page', 'size', 'sort'].filter((name) => requests.at(-1)!.has(name))).toEqual([]);
      });
    });

    describe('with entries', () => {
      it.each(['ADMINISTRATOR', 'AUDITOR'] as const)(
        'shows the three figures to the %s',
        async (role) => {
          // Arrange & Act
          renderOverview(PATHS.auditLog, {}, role);
          await screen.findByRole('heading', { level: 2, name: 'Overview' });
          await screen.findByText('Filtered entries');

          // Assert
          expect(figure('Filtered entries')).toBe('21');
          expect(figure('Rejected incidents')).toBe('4');
          expect(figure('Reopened incidents')).toBe('2');
        },
      );

      it('names the three charts with a heading each', async () => {
        // Arrange & Act
        renderOverview();
        await screen.findByRole('table', { name: 'Changes per day' });

        // Assert
        const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
        expect(headings).toEqual(['Changes per day', 'Changes per actor', 'Time in each status']);
      });

      it('gives the changes per day as a table with a row per day and a column per group', async () => {
        // Arrange & Act
        renderOverview();
        await screen.findByRole('table', { name: 'Changes per day' });

        // Assert
        expect(cellsOf('Changes per day')).toEqual([
          ['Day', 'Incidents', 'Users', 'Security'],
          ['2026-11-02', '8', '4', '0'],
          ['2026-11-03', '6', '1', '2'],
        ]);
      });

      it('gives the changes per actor with a last row for the other actors', async () => {
        // Arrange & Act
        renderOverview();
        await screen.findByRole('table', { name: 'Changes per actor' });

        // Assert
        expect(cellsOf('Changes per actor')).toEqual([
          ['Actor', 'Entries'],
          ['Ana Admin', '12'],
          ['Sergio Molina', '6'],
          ['Other actors', '3'],
        ]);
      });

      it('has no row for the other actors when the first 10 cover every entry', async () => {
        // Arrange
        const answer = () => json(200, { ...STATISTICS, total: 18, byDay: [STATISTICS.byDay[0]!] });

        // Act
        renderOverview(PATHS.auditLog, { answer });
        await screen.findByRole('table', { name: 'Changes per actor' });

        // Assert
        expect(cellsOf('Changes per actor').map(([actor]) => actor)).toEqual([
          'Actor',
          'Ana Admin',
          'Sergio Molina',
        ]);
      });

      it('gives the time in each status with the status words and readable durations', async () => {
        // Arrange & Act
        renderOverview();
        await screen.findByRole('table', { name: 'Time in each status' });

        // Assert
        expect(cellsOf('Time in each status')).toEqual([
          ['Status', 'Stays', 'Median', '90th percentile'],
          ['Reported', '10', '1 h', '1 d 2 h'],
          ['Assigned', '4', '2 min', '1 d 1 h'],
        ]);
      });
    });

    describe('with no entries', () => {
      it('shows 0 in the figures and says there is nothing to chart, with no chart tables', async () => {
        // Arrange
        const answer = () => json(200, EMPTY_STATISTICS);

        // Act
        renderOverview(PATHS.auditLog, { answer });
        await screen.findByText(
          'No entries match these dates and filters, so there is nothing to chart. Change the dates or clear the filters.',
        );

        // Assert
        expect(figure('Filtered entries')).toBe('0');
        expect(figure('Rejected incidents')).toBe('0');
        expect(figure('Reopened incidents')).toBe('0');
        expect(screen.queryByRole('heading', { level: 3 })).toBeNull();
        expect(screen.queryByRole('table', { name: 'Changes per day' })).toBeNull();
        expect(screen.queryByRole('table', { name: 'Changes per actor' })).toBeNull();
        expect(screen.queryByRole('table', { name: 'Time in each status' })).toBeNull();
      });
    });

    describe('with entries but no time in a status', () => {
      it('says no incident changed status in the block and keeps the other two charts', async () => {
        // Arrange
        const answer = () => json(200, { ...STATISTICS, timeInStatus: [] });

        // Act
        renderOverview(PATHS.auditLog, { answer });
        await screen.findByRole('table', { name: 'Changes per day' });

        // Assert
        expect(screen.getByText('No incident changed status in these entries.')).toBeDefined();
        expect(screen.queryByRole('table', { name: 'Time in each status' })).toBeNull();
        expect(screen.getByRole('table', { name: 'Changes per actor' })).toBeDefined();
      });
    });

    describe('while the statistics of new filters load', () => {
      function overviewSection(): HTMLElement {
        return screen.getByRole('region', { name: 'Overview' });
      }

      it('is busy until they arrive, and not busy after', async () => {
        // Arrange
        let release: (response: Response) => void = () => {};
        const held = new Promise<Response>((resolve) => {
          release = resolve;
        });
        const answer: Answer = (request) =>
          new URL(request.url).searchParams.has('actorId') ? held : json(200, STATISTICS);
        renderOverview(PATHS.auditLog, { answer });
        const [first] = await screen.findAllByRole('button', {
          name: 'Show only the entries of Ana Admin',
        });
        await screen.findByRole('table', { name: 'Changes per day' });
        expect(overviewSection().getAttribute('aria-busy')).not.toBe('true');

        // Act
        await userEvent.click(first!);

        // Assert
        await vi.waitFor(() => expect(overviewSection().getAttribute('aria-busy')).toBe('true'));
        release(json(200, { ...STATISTICS, total: 12 }));
        await vi.waitFor(() => expect(figure('Filtered entries')).toBe('12'));
        expect(overviewSection().getAttribute('aria-busy')).not.toBe('true');
      });
    });

    describe('when the statistics cannot be loaded', () => {
      // Mutant: the error replaces the whole page instead of the Overview section.
      it.each([
        ['answer 500', SERVER_ERROR, 'The charts could not be loaded. Try again in a moment.'],
        [
          'request throws',
          NO_NETWORK,
          'The server cannot be reached. Check your connection and try again.',
        ],
      ])(
        'says so only in the Overview, keeps the list and loads on retry (%s)',
        async (_case, failure, message) => {
          // Arrange
          let failing = true;
          const requests: URLSearchParams[] = [];
          const answer: Answer = (request) => (failing ? failure(request) : json(200, STATISTICS));
          renderOverview(PATHS.auditLog, { requests, answer });

          // Act
          const alert = await screen.findByRole('alert');
          const requestsBefore = requests.length;
          failing = false;
          await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));

          // Assert
          expect(alert.textContent).toContain(message);
          expect(
            within(screen.getByRole('table', LIST_TABLE)).getAllByRole('row').slice(1),
          ).toHaveLength(3);
          expect(await screen.findByText('Filtered entries')).toBeDefined();
          expect(figure('Filtered entries')).toBe('21');
          expect(requests.length).toBeGreaterThan(requestsBefore);
          expect(screen.queryByRole('alert')).toBeNull();
        },
      );

      it('leaves the entries of the list usable while the statistics fail', async () => {
        // Arrange
        const router = renderOverview(PATHS.auditLog, { answer: SERVER_ERROR });
        await screen.findByRole('alert');
        const [first] = screen.getAllByRole('button', {
          name: 'Show only the entries of Ana Admin',
        });

        // Act
        await userEvent.click(first!);

        // Assert
        expect(router.state.location.search).toBe(`?actorId=${ANA.id}`);
      });
    });
  });
});
