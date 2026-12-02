import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { createQueryClient } from '../query-client';
import { PATHS } from '../routing/access';
import { fakeApi, json, renderApp } from '../test-utils';
import { STATISTICS } from './audit-statistics.fixtures';

// Plotly needs SVG measurements jsdom lacks; the tables carry the figures.
vi.mock('./AuditPlot', () => ({
  DaysChart: () => null,
  ActorsChart: () => null,
  StatusTimeChart: () => null,
}));

const LIST_TABLE = { name: 'Audit entries, newest first' };

const BEFORE_ID = '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f';
const AFTER_ID = '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a';

const CLASSIFIED = {
  id: '9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d',
  instant: '2026-11-02T09:58:31Z',
  actor: { id: '7c2e4b1a-9d3f-4e8a-b6c5-1f0a2d3e4b5c', name: 'Ana Admin' },
  action: 'CLASSIFY_INCIDENT',
  target: { type: 'INCIDENT', id: '2b8d4f6a-1c3e-4a5b-9d7f-0e2c4a6b8d1f', label: 'Streetlight' },
  details: { before: { categoryId: BEFORE_ID }, after: { categoryId: AFTER_ID } },
};

function auditApi(categories: () => Response) {
  return fakeApi({
    'GET /audit-entries': () =>
      json(200, {
        content: [CLASSIFIED],
        page: { number: 0, size: 20, totalElements: 1, totalPages: 1 },
      }),
    'GET /categories': categories,
    'GET /audit-statistics': () => json(200, STATISTICS),
  });
}

function theRow(): HTMLElement {
  return within(screen.getByRole('table', LIST_TABLE)).getAllByRole('row')[1]!;
}

describe('audit log, category changes (#382)', () => {
  it('says a category is no longer available when it is not among the active ones', async () => {
    renderApp(PATHS.auditLog, {
      role: 'ADMINISTRATOR',
      fetch: auditApi(() => json(200, [{ id: 'other', name: 'Parks' }])),
    });

    await screen.findByText(/no longer available/);

    const [change] = within(theRow()).getAllByRole('listitem');
    expect(change!.textContent).toBe(
      'Category: a category no longer available → changed to a category no longer available',
    );
    expect(theRow().textContent).not.toContain(BEFORE_ID);
  });

  it('says "a category", never its id, while the categories cannot be read', async () => {
    const queryClient = createQueryClient({ retryDelay: 0 });
    renderApp(PATHS.auditLog, {
      role: 'ADMINISTRATOR',
      queryClient,
      fetch: auditApi(() => json(500, { status: 500 })),
    });
    await screen.findByRole('table', LIST_TABLE);
    await waitFor(() => expect(queryClient.getQueryState(['categories'])?.status).toBe('error'));

    const [change] = within(theRow()).getAllByRole('listitem');
    expect(change!.textContent).toBe('Category: a category → changed to a category');
    expect(theRow().textContent).not.toContain(BEFORE_ID);
    expect(theRow().textContent).not.toContain(AFTER_ID);
    const cellTitle = within(theRow())
      .getByTitle(/^Category:/)
      .getAttribute('title');
    expect(cellTitle).toBe('Category: a category changed to a category');
  });
});
