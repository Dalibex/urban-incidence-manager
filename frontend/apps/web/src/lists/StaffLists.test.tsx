import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SKELETON_DELAY_MS } from '@urbanpulse/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { STATISTICS } from '../audit/audit-statistics.fixtures';
import { createQueryClient } from '../query-client';
import { PATHS } from '../routing/access';
import { fakeApi, json, renderApp } from '../test-utils';

// Plotly needs SVG measurements jsdom lacks; the tables carry the figures.
vi.mock('../audit/AuditPlot', () => ({
  DaysChart: () => null,
  ActorsChart: () => null,
  StatusTimeChart: () => null,
}));

/**
 * What the three staff lists (incidents, users, audit log) share (#382), through the real route
 * table: the table skeleton, the result count, the empty states and their focus, a failed reload,
 * the focus when the results change under it, and the longest values the API accepts. Each list is described once and every case runs on each.
 */

const PAGE_SIZE = 20;
const API_MAX_TITLE =
  'Streetlight out at the crossing of the ring road and the old harbour '.repeat(3);
const LONG_TITLE = API_MAX_TITLE.slice(0, 200);

interface ListUnderTest {
  name: string;
  path: string;
  role: 'MUNICIPAL_OPERATOR' | 'ADMINISTRATOR';
  endpoint: string;
  /** What else the screen asks for on its own. */
  others: Record<string, () => Response>;
  /** How the table of the list is named, apart from the tables of the charts of its screen. */
  table: { name?: string };
  columns: string[];
  noun: [string, string];
  row: (index: number) => unknown;
  /** An address that filters, and the title the empty state gets with it. */
  filtered: { search: string; title: string };
  unfilteredTitle: string;
  pastTheLastTitle: (page: number) => string;
  firstFilter: () => HTMLElement;
}

const LISTS: ListUnderTest[] = [
  {
    name: 'incidents',
    path: PATHS.inbox,
    role: 'MUNICIPAL_OPERATOR',
    endpoint: 'GET /incidents',
    others: { 'GET /categories': () => json(200, []), 'GET /departments': () => json(200, []) },
    table: {},
    columns: ['Title', 'Address', 'Category', 'Status', 'Priority', 'Reported'],
    noun: ['incident', 'incidents'],
    row: (index) => ({
      id: `d1000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      title: `Incident ${index}`,
      status: 'REPORTED',
      priority: null,
      category: null,
      address: null,
      addressStatus: 'UNAVAILABLE',
      reportedAt: '2026-11-02T09:58:31Z',
      updatedAt: '2026-11-02T09:58:31Z',
    }),
    filtered: { search: '?status=REPORTED', title: 'No incidents match these filters' },
    unfilteredTitle: 'There are no incidents yet',
    pastTheLastTitle: (page) => `Page ${page} has no incidents`,
    firstFilter: () => screen.getByRole('checkbox', { name: 'Reported' }),
  },
  {
    name: 'users',
    path: PATHS.users,
    role: 'ADMINISTRATOR',
    endpoint: 'GET /users',
    others: {},
    table: {},
    columns: ['Name', 'Email', 'Role', 'Status'],
    noun: ['user', 'users'],
    row: (index) => ({
      id: `d2000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      name: `User ${index}`,
      email: `user.${index}@example.com`,
      role: 'CITIZEN',
      enabled: true,
    }),
    filtered: { search: '?name=zzz', title: 'No users match these filters' },
    unfilteredTitle: 'There are no users yet',
    pastTheLastTitle: (page) => `Page ${page} has no users`,
    firstFilter: () => screen.getByRole('textbox', { name: 'Name contains' }),
  },
  {
    name: 'audit log',
    path: PATHS.auditLog,
    role: 'ADMINISTRATOR',
    endpoint: 'GET /audit-entries',
    others: { 'GET /audit-statistics': () => json(200, STATISTICS) },
    table: { name: 'Audit entries, newest first' },
    columns: ['Actor', 'Action', 'Record', 'Changes', 'When'],
    noun: ['entry', 'entries'],
    row: (index) => ({
      id: `d3000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      instant: '2026-11-02T09:58:31Z',
      actor: { id: 'd4000000-0000-4000-8000-000000000001', name: 'Ana Admin' },
      action: 'CREATE_USER',
      target: null,
      details: null,
    }),
    filtered: { search: '?action=ENABLE_USER', title: 'No entries match these filters' },
    // Unfiltered still means the default period of the last 30 days, never all the history.
    unfilteredTitle: 'No entries in the last 30 days',
    pastTheLastTitle: (page) => `Page ${page} has no entries`,
    firstFilter: () => screen.getByRole('checkbox', { name: 'Account created' }),
  },
];

// `from` and `to` are not here: the audit log sends them on its own for its default period of 30
// days (#355), so their presence does not mean the user filtered.
const FILTER_PARAMS = ['status', 'name', 'action', 'priority', 'email', 'role'];

/** The answer of the API for one page of `total` rows, as it slices them. */
function answerWith(list: ListUnderTest, total: number, query: URLSearchParams): Response {
  const page = Number(query.get('page') ?? 0);
  const rows = Math.max(0, Math.min(PAGE_SIZE, total - page * PAGE_SIZE));
  return json(200, {
    content: Array.from({ length: rows }, (_, index) => list.row(page * PAGE_SIZE + index)),
    page: {
      number: page,
      size: PAGE_SIZE,
      totalElements: total,
      totalPages: Math.ceil(total / PAGE_SIZE),
    },
  });
}

function isFiltered(query: URLSearchParams): boolean {
  return FILTER_PARAMS.some((name) => query.has(name));
}

function apiFor(
  list: ListUnderTest,
  answer: (query: URLSearchParams) => Response | Promise<Response>,
  requests: URLSearchParams[] = [],
) {
  return fakeApi({
    ...list.others,
    [list.endpoint]: (request) => {
      const query = new URL(request.url).searchParams;
      requests.push(query);
      return answer(query);
    },
  });
}

/** The box of the results, which takes the focus when what had it goes away. */
function resultsBox(inside: Element): Element | null {
  return inside.closest('[tabindex="-1"]');
}

/** The count line: the only status of the screen that is not the loading message. */
function countLine(): HTMLElement | undefined {
  return screen
    .queryAllByRole('status')
    .find((status) => !status.textContent?.startsWith('Loading'));
}

describe.each(LISTS)('$name list (#382)', (list) => {
  const [singular, plural] = list.noun;

  describe('while the first page loads', () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('shows a skeleton table with the same columns and a page of rows, and no count', async () => {
      let release: (response: Response) => void = () => {};
      const pending = new Promise<Response>((resolve) => {
        release = resolve;
      });
      renderApp(list.path, {
        role: list.role,
        fetch: apiFor(list, () => pending),
      });
      act(() => {
        vi.advanceTimersByTime(SKELETON_DELAY_MS);
      });

      // Hidden from screen readers, which hear "Loading …" instead, so it is read from the DOM.
      const skeleton = screen
        .getAllByTestId('skeleton')
        .find((candidate) => candidate.querySelector('thead'))!;
      const headers = [...skeleton.querySelectorAll('thead th')].map((th) => th.textContent);
      expect(headers).toEqual(list.columns);
      expect(skeleton.querySelectorAll('tbody tr')).toHaveLength(PAGE_SIZE);
      expect(screen.queryByRole('table', list.table)).toBeNull();
      expect(countLine()?.textContent ?? '').toBe('');

      await act(async () => {
        release(answerWith(list, 3, new URLSearchParams()));
      });

      expect(await screen.findByRole('table', list.table)).toBeDefined();
      expect(screen.queryByTestId('skeleton')).toBeNull();
      expect(countLine()?.textContent).toBe(`3 ${plural}`);
    });

    // #491: only the real table is a keyboard stop; the skeleton is a picture of it.
    it('does not make the skeleton a focusable region', () => {
      renderApp(list.path, {
        role: list.role,
        fetch: apiFor(list, () => new Promise<Response>(() => {})),
      });
      act(() => {
        vi.advanceTimersByTime(SKELETON_DELAY_MS);
      });

      // The audit log also shows the skeleton of its Overview; the one of the list has the headers.
      const skeleton = screen
        .getAllByTestId('skeleton')
        .find((candidate) => candidate.querySelector('thead'))!;
      expect(skeleton.querySelector('[tabindex]')).toBeNull();
      expect(skeleton.querySelector('[role="region"]')).toBeNull();
    });
  });

  describe('the count', () => {
    it('keeps the previous text while the next page loads and changes once to the new one', async () => {
      let release: (response: Response) => void = () => {};
      const requests: URLSearchParams[] = [];
      renderApp(list.path, {
        role: list.role,
        fetch: apiFor(
          list,
          (query) =>
            query.get('page') === '1'
              ? new Promise<Response>((resolve) => {
                  release = resolve;
                })
              : answerWith(list, 1284, query),
          requests,
        ),
      });
      const first = `1,284 ${plural}, page 1 of 65`;
      const count = await screen.findByText(first);
      const texts: (string | null)[] = [];
      const observer = new MutationObserver(() => texts.push(count.textContent));
      observer.observe(count, { childList: true, characterData: true, subtree: true });

      await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
      await waitFor(() => expect(requests.some((query) => query.get('page') === '1')).toBe(true));

      expect(count.textContent).toBe(first);
      expect(texts).toEqual([]);

      await act(async () => {
        release(answerWith(list, 1284, new URLSearchParams({ page: '1' })));
      });

      await waitFor(() => expect(count.textContent).toBe(`1,284 ${plural}, page 2 of 65`));
      observer.disconnect();
      expect(texts).toEqual([`1,284 ${plural}, page 2 of 65`]);
      expect(count.isConnected).toBe(true);
    });

    it('says "No ..." when the list is empty', async () => {
      renderApp(list.path, { role: list.role, fetch: apiFor(list, (q) => answerWith(list, 0, q)) });

      expect((await screen.findByText(`No ${plural}`)).getAttribute('role')).toBe('status');
    });

    it('uses the singular for one', async () => {
      renderApp(list.path, { role: list.role, fetch: apiFor(list, (q) => answerWith(list, 1, q)) });

      expect((await screen.findByText(`1 ${singular}`)).getAttribute('role')).toBe('status');
    });

    it('counts a page past the last one by its total, with no page', async () => {
      renderApp(`${list.path}?page=9`, {
        role: list.role,
        fetch: apiFor(list, (q) => answerWith(list, 25, q)),
      });

      await screen.findByText(list.pastTheLastTitle(9));

      expect(countLine()?.textContent).toBe(`25 ${plural}`);
      expect(screen.getByText('The list has 2 pages.')).toBeDefined();
    });
  });

  describe('the pagination', () => {
    it('is not shown for a list of one page', async () => {
      renderApp(list.path, {
        role: list.role,
        fetch: apiFor(list, (q) => answerWith(list, PAGE_SIZE, q)),
      });

      await screen.findByText(`${PAGE_SIZE} ${plural}`);

      expect(screen.queryByRole('navigation', { name: /^Pages of the/ })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Next page' })).toBeNull();
    });

    it('is shown from two pages on', async () => {
      renderApp(list.path, {
        role: list.role,
        fetch: apiFor(list, (q) => answerWith(list, PAGE_SIZE + 1, q)),
      });

      expect(await screen.findByRole('button', { name: 'Next page' })).toBeDefined();
      expect(screen.getByRole('button', { name: 'Previous page' })).toBeDefined();
    });
  });

  describe('the empty states', () => {
    it('offers to clear filters that match nothing and moves the focus to the first filter', async () => {
      const requests: URLSearchParams[] = [];
      const router = renderApp(`${list.path}${list.filtered.search}`, {
        role: list.role,
        fetch: apiFor(list, (q) => answerWith(list, isFiltered(q) ? 0 : 3, q), requests),
      });

      const title = await screen.findByText(list.filtered.title);
      await userEvent.click(
        within(title.parentElement!).getByRole('button', { name: 'Clear filters' }),
      );

      expect(await screen.findByRole('table', list.table)).toBeDefined();
      expect(router.state.location.search).toBe('');
      expect(document.activeElement).toBe(list.firstFilter());
    });

    it('leads a page past the last one to the first page, with the focus on the first filter', async () => {
      const requests: URLSearchParams[] = [];
      const router = renderApp(`${list.path}?page=4`, {
        role: list.role,
        fetch: apiFor(list, (q) => answerWith(list, 25, q), requests),
      });

      const title = await screen.findByText(list.pastTheLastTitle(4));
      await userEvent.click(
        within(title.parentElement!).getByRole('button', { name: 'Go to the first page' }),
      );

      expect(await screen.findByRole('table', list.table)).toBeDefined();
      expect(router.state.location.search).toBe('');
      expect(requests.at(-1)!.get('page')).toBe('0');
      expect(document.activeElement).toBe(list.firstFilter());
    });

    it('has no action when the list is empty and unfiltered', async () => {
      renderApp(list.path, { role: list.role, fetch: apiFor(list, (q) => answerWith(list, 0, q)) });

      const title = await screen.findByText(list.unfilteredTitle);

      expect(within(title.parentElement!).queryByRole('button')).toBeNull();
    });
  });

  // #276: coming back to the tab after the data went stale reloads it; a failure keeps the rows.
  it('keeps the rows when a reload fails, with a notice above them that tries again', async () => {
    let failing = false;
    const queryClient = createQueryClient({ retryDelay: 0 });
    renderApp(list.path, {
      role: list.role,
      queryClient,
      fetch: apiFor(list, (q) => (failing ? json(503, { status: 503 }) : answerWith(list, 3, q))),
    });
    const table = await screen.findByRole('table', list.table);

    failing = true;
    await act(() => queryClient.refetchQueries({ type: 'active' }));

    const notice = await screen.findByRole('alert');
    expect(notice.textContent).toMatch(/could not be refreshed\./);
    expect(screen.getByRole('table', list.table)).toBe(table);
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    expect(countLine()?.textContent).toBe(`3 ${plural}`);
    // The notice is inside the results, so its button going away leaves the focus there.
    expect(resultsBox(notice)).toBe(resultsBox(table));

    failing = false;
    within(notice).getByRole('button', { name: 'Try again' }).focus();
    await userEvent.keyboard('{Enter}');

    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(document.activeElement).toBe(resultsBox(screen.getByRole('table', list.table)));
  });

  describe('the focus when the results change under it', () => {
    it('stays in the results when Try again, pressed from the keyboard, loads the list', async () => {
      let failing = true;
      renderApp(list.path, {
        role: list.role,
        fetch: apiFor(list, (q) => (failing ? json(500, { status: 500 }) : answerWith(list, 3, q))),
      });
      const retry = await screen.findByRole('button', { name: 'Try again' });

      failing = false;
      retry.focus();
      await userEvent.keyboard('{Enter}');

      const table = await screen.findByRole('table', list.table);
      expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
      expect(document.activeElement).toBe(resultsBox(table));
    });

    it('stays in the results when the next page, opened from the keyboard, comes back empty', async () => {
      renderApp(list.path, {
        role: list.role,
        // Rows went away between the two pages: the second one is past the last.
        fetch: apiFor(list, (q) => answerWith(list, q.get('page') === '1' ? 20 : 25, q)),
      });
      const next = await screen.findByRole('button', { name: 'Next page' });

      next.focus();
      await userEvent.keyboard('{Enter}');

      const title = await screen.findByText(list.pastTheLastTitle(2));
      expect(screen.getByText('The list has 1 page.')).toBeDefined();
      expect(screen.queryByRole('button', { name: 'Next page' })).toBeNull();
      expect(document.activeElement).toBe(resultsBox(title));
    });

    it('stays in the results when the next page, opened from the keyboard, fails', async () => {
      renderApp(list.path, {
        role: list.role,
        fetch: apiFor(list, (q) =>
          q.get('page') === '1' ? json(500, { status: 500 }) : answerWith(list, 25, q),
        ),
      });
      const next = await screen.findByRole('button', { name: 'Next page' });

      next.focus();
      await userEvent.keyboard('{Enter}');

      const retry = await screen.findByRole('button', { name: 'Try again' });
      expect(screen.queryByRole('button', { name: 'Next page' })).toBeNull();
      expect(document.activeElement).toBe(resultsBox(retry));
    });

    it('focus the user moved out of the results is not pulled back', async () => {
      const router = renderApp(list.path, {
        role: list.role,
        fetch: apiFor(list, (q) => answerWith(list, isFiltered(q) ? 0 : 3, q)),
      });
      const table = await screen.findByRole('table', list.table);
      table.querySelector<HTMLElement>('tbody :is(a, button)')!.focus();

      // The user moves to the filters, the rows go away, and then they click on the page.
      list.firstFilter().focus();
      await act(() => router.navigate(`${list.path}${list.filtered.search}`));
      await screen.findByText(list.filtered.title);
      expect(document.activeElement).toBe(list.firstFilter());
      (document.activeElement as HTMLElement).blur();

      // A later render of the list: the same empty state, at another address.
      await act(() => router.navigate(`${list.path}${list.filtered.search}&page=2`));
      await waitFor(() => expect(router.state.location.search).toContain('page=2'));

      expect(document.activeElement).toBe(document.body);
    });
  });

  describe('while the next page loads over an empty state', () => {
    it('keeps the filtered empty state after Clear filters, never the unfiltered one', async () => {
      let release: (response: Response) => void = () => {};
      renderApp(`${list.path}${list.filtered.search}`, {
        role: list.role,
        fetch: apiFor(list, (q) =>
          isFiltered(q)
            ? answerWith(list, 0, q)
            : new Promise<Response>((resolve) => {
                release = resolve;
              }),
        ),
      });
      const title = await screen.findByText(list.filtered.title);

      await userEvent.click(
        within(title.parentElement!).getByRole('button', { name: 'Clear filters' }),
      );

      expect(screen.queryByText(list.unfilteredTitle)).toBeNull();
      expect(screen.getByText(list.filtered.title)).toBeDefined();
      await act(async () => {
        release(answerWith(list, 3, new URLSearchParams()));
      });
      expect(await screen.findByRole('table', list.table)).toBeDefined();
      expect(screen.queryByText(list.unfilteredTitle)).toBeNull();
    });

    it('keeps the page past the last one after Go to the first page, never "Page 1 has no ..."', async () => {
      let release: (response: Response) => void = () => {};
      renderApp(`${list.path}?page=4`, {
        role: list.role,
        fetch: apiFor(list, (q) =>
          q.get('page') === '0'
            ? new Promise<Response>((resolve) => {
                release = resolve;
              })
            : answerWith(list, 25, q),
        ),
      });
      const title = await screen.findByText(list.pastTheLastTitle(4));

      await userEvent.click(
        within(title.parentElement!).getByRole('button', { name: 'Go to the first page' }),
      );

      expect(screen.queryByText(list.pastTheLastTitle(1))).toBeNull();
      expect(screen.getByText(list.pastTheLastTitle(4))).toBeDefined();
      await act(async () => {
        release(answerWith(list, 25, new URLSearchParams()));
      });
      expect(await screen.findByRole('table', list.table)).toBeDefined();
    });
  });
});

describe('the longest values the API accepts (#382)', () => {
  const inbox = LISTS[0]!;

  it('renders a 200-character title whole, in the cell and in its title, with the other values missing', async () => {
    const incident = {
      ...(inbox.row(1) as object),
      title: LONG_TITLE,
      category: null,
      priority: null,
      address: null,
    };
    renderApp(PATHS.inbox, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: apiFor(inbox, () =>
        json(200, {
          content: [incident],
          page: { number: 0, size: PAGE_SIZE, totalElements: 1284, totalPages: 65 },
        }),
      ),
    });

    const link = await screen.findByRole('link', { name: LONG_TITLE });

    expect(LONG_TITLE).toHaveLength(200);
    expect(link.textContent).toBe(LONG_TITLE);
    expect(link.closest('td')!.getAttribute('title')).toBe(LONG_TITLE);
    const row = link.closest('tr')!;
    expect(within(row).getByText('Not classified')).toBeDefined();
    expect(within(row).getByText('Not set')).toBeDefined();
    expect(row.textContent).not.toMatch(/null|undefined|NaN/);
  });
});
