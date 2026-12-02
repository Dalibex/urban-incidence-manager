import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { STATISTICS } from '../audit/audit-statistics.fixtures';
import { PATHS } from '../routing/access';
import { fakeApi, json, renderApp } from '../test-utils';

// Plotly needs SVG measurements jsdom lacks; the tables carry the figures.
vi.mock('../audit/AuditPlot', () => ({
  DaysChart: () => null,
  ActorsChart: () => null,
  StatusTimeChart: () => null,
}));

/**
 * The cases of the [Test] #389 that can be automated, on the four staff lists of #382: T3 (the
 * shared failure and offline states, with *Try again*) and T5 (statuses read as text). T1 is in
 * `packages/ui/src/tokens.test.ts`; T2, T4, T5 with a real screen reader and T6 are manual.
 */

const INCIDENT = {
  id: 'e1000000-0000-4000-8000-000000000001',
  title: 'Streetlight out on Calle Larios',
  status: 'IN_PROGRESS',
  priority: 'MEDIUM',
  category: null,
  address: null,
  addressStatus: 'UNAVAILABLE',
  reportedAt: '2026-11-02T09:58:31Z',
  updatedAt: '2026-11-02T09:58:31Z',
};

const ACTIVE_USER = {
  id: 'e2000000-0000-4000-8000-000000000001',
  name: 'Tomás Técnico',
  email: 'tomas@example.com',
  role: 'TECHNICIAN',
  enabled: true,
};

const DEACTIVATED_USER = {
  ...ACTIVE_USER,
  id: 'e2000000-0000-4000-8000-000000000002',
  name: 'Diana Deactivated',
  email: 'diana@example.com',
  enabled: false,
};

const ENTRY = {
  id: 'e3000000-0000-4000-8000-000000000001',
  instant: '2026-11-02T09:58:31Z',
  actor: { id: 'e4000000-0000-4000-8000-000000000001', name: 'Ana Admin' },
  action: 'CREATE_USER',
  target: null,
  details: null,
};

function pageOf(content: unknown[]) {
  return {
    content,
    page: { number: 0, size: 20, totalElements: content.length, totalPages: 1 },
  };
}

type Answer = () => Response;

const SERVER_ERROR: Answer = () => json(503, { status: 503 });
const NO_NETWORK: Answer = () => {
  throw new TypeError('Failed to fetch');
};

interface ListUnderTest {
  name: string;
  path: string;
  role: 'MUNICIPAL_OPERATOR' | 'TECHNICIAN' | 'ADMINISTRATOR';
  endpoint: string;
  others: Record<string, () => Response>;
  /** How the table of the list is named, apart from the tables of the charts of its screen. */
  table: { name?: string };
  what: string;
  rows: unknown[];
  firstRowText: string;
}

const NO_OPTIONS = {
  'GET /categories': () => json(200, []),
  'GET /departments': () => json(200, []),
};

const LISTS: ListUnderTest[] = [
  {
    name: 'inbox',
    path: PATHS.inbox,
    role: 'MUNICIPAL_OPERATOR',
    endpoint: 'GET /incidents',
    others: NO_OPTIONS,
    table: {},
    what: 'The incidents',
    rows: [INCIDENT],
    firstRowText: INCIDENT.title,
  },
  {
    name: 'work queue',
    path: PATHS.workQueue,
    role: 'TECHNICIAN',
    endpoint: 'GET /incidents',
    others: NO_OPTIONS,
    table: {},
    what: 'The incidents',
    rows: [INCIDENT],
    firstRowText: INCIDENT.title,
  },
  {
    name: 'users',
    path: PATHS.users,
    role: 'ADMINISTRATOR',
    endpoint: 'GET /users',
    others: {},
    table: {},
    what: 'The users',
    rows: [ACTIVE_USER, DEACTIVATED_USER],
    firstRowText: ACTIVE_USER.name,
  },
  {
    name: 'audit log',
    path: PATHS.auditLog,
    role: 'ADMINISTRATOR',
    endpoint: 'GET /audit-entries',
    others: { 'GET /audit-statistics': () => json(200, STATISTICS) },
    table: { name: 'Audit entries, newest first' },
    what: 'The audit log',
    rows: [ENTRY],
    firstRowText: ENTRY.actor.name,
  },
];

/**
 * The list answers `failure` until `recover` is called, then its rows. It keeps failing through
 * the query client's own retries of a transient error, so the screen reaches its failure state.
 */
function apiFailingUntilRecovered(list: ListUnderTest, failure: Answer) {
  let failing = true;
  const fetch = fakeApi({
    ...list.others,
    [list.endpoint]: () => (failing ? failure() : json(200, pageOf(list.rows))),
  });
  return {
    fetch,
    recover: () => {
      failing = false;
    },
  };
}

/** The cells of the body row that holds `text`, as they are read. */
async function cellsOfRow(text: string): Promise<string[]> {
  const table = await screen.findByRole('table');
  const row = within(table)
    .getAllByRole('row')
    .find((candidate) => candidate.textContent?.includes(text));
  expect(row).toBeDefined();
  return within(row!)
    .getAllByRole('cell')
    .map((cell) => cell.textContent ?? '');
}

/** The first row of the list, read inside its own table, not in the tables of the charts. */
async function firstRowOf(list: ListUnderTest) {
  return within(await screen.findByRole('table', list.table)).findByText(list.firstRowText);
}

describe.each(LISTS)('$name, cases of #389 (#382)', (list) => {
  it('T3 shows the shared failure with Try again when the first page fails, and loads on retry', async () => {
    const { fetch, recover } = apiFailingUntilRecovered(list, SERVER_ERROR);
    renderApp(list.path, { role: list.role, fetch });

    const failure = await screen.findByRole('alert');
    expect(failure.textContent).toContain(
      `${list.what} could not be loaded. Try again in a moment.`,
    );
    expect(screen.queryByRole('table', list.table)).toBeNull();

    recover();
    await userEvent.click(within(failure).getByRole('button', { name: 'Try again' }));

    expect(await firstRowOf(list)).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('T3 says the server cannot be reached without network, and loads on retry', async () => {
    const { fetch, recover } = apiFailingUntilRecovered(list, NO_NETWORK);
    renderApp(list.path, { role: list.role, fetch });

    const failure = await screen.findByRole('alert');
    expect(failure.textContent).toContain(
      'The server cannot be reached. Check your connection and try again.',
    );
    expect(failure.textContent).not.toContain('could not be loaded');

    recover();
    await userEvent.click(within(failure).getByRole('button', { name: 'Try again' }));

    expect(await firstRowOf(list)).toBeDefined();
  });
});

describe('statuses read as text, not only as a colour (#389 T5, #382)', () => {
  it.each([
    ['inbox', PATHS.inbox, 'MUNICIPAL_OPERATOR'],
    ['work queue', PATHS.workQueue, 'TECHNICIAN'],
  ] as const)('T5 the %s reads the status and the priority by name', async (_, path, role) => {
    renderApp(path, {
      role,
      fetch: fakeApi({
        ...NO_OPTIONS,
        'GET /incidents': () => json(200, pageOf([INCIDENT])),
      }),
    });

    const cells = await cellsOfRow(INCIDENT.title);
    expect(cells).toContain('In progress');
    expect(cells).toContain('Medium');
  });

  it('T5 the users list reads Active and Deactivated by name', async () => {
    renderApp(PATHS.users, {
      role: 'ADMINISTRATOR',
      fetch: fakeApi({ 'GET /users': () => json(200, pageOf([ACTIVE_USER, DEACTIVATED_USER])) }),
    });

    expect(await cellsOfRow(ACTIVE_USER.name)).toContain('Active');
    expect(await cellsOfRow(DEACTIVATED_USER.name)).toContain('Deactivated');
  });
});
