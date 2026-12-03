import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CHART_UNAVAILABLE } from '../map/ChartTable';
import { fakeApi, json, userWith } from '../test-utils';
import { STATISTICS } from './audit-statistics.fixtures';

afterEach(() => {
  vi.doUnmock('./AuditPlot');
  vi.resetModules();
  vi.restoreAllMocks();
});

/**
 * The overview, loaded after the chart module is replaced: its charts are lazy, so the module is
 * read again for each test. The session comes from the same fresh modules as the overview.
 */
async function renderOverview() {
  const { AuditOverview } = await import('./AuditOverview');
  const { SessionProvider } = await import('../session/SessionContext');
  const { createQueryClient } = await import('../query-client');
  const fetch = fakeApi({ 'GET /audit-statistics': () => json(200, STATISTICS) });
  render(
    <QueryClientProvider client={createQueryClient({ retryDelay: 0 })}>
      <SessionProvider initialUser={userWith('ADMINISTRATOR')} fetch={fetch}>
        <AuditOverview filters={{}} />
      </SessionProvider>
    </QueryClientProvider>,
  );
}

/** The chart reports, as Plotly does through `onError`, that it could not draw. */
function FailingPlot({ onDrawFailed }: { onDrawFailed: () => void }) {
  useEffect(() => onDrawFailed(), [onDrawFailed]);
  return null;
}

/** The wrapper that holds the notice and the table of a chart, which hides them when not failed. */
function figuresOf(title: string): HTMLElement {
  return screen.getByRole('table', { name: title }).closest('div')!;
}

describe('overview chart that cannot be shown', () => {
  // Mutant: `setDrawFailed(true)` is removed, so the chart stays hidden behind its blank plot.
  it('shows the notice and the table of a chart that fails to draw, and only of that chart', async () => {
    // Arrange
    vi.doMock('./AuditPlot', () => ({
      DaysChart: FailingPlot,
      ActorsChart: () => null,
      StatusTimeChart: () => null,
    }));

    // Act
    await renderOverview();
    await screen.findByText(CHART_UNAVAILABLE);

    // Assert
    expect(screen.getAllByText(CHART_UNAVAILABLE)).toHaveLength(1);
    const days = figuresOf('Changes per day');
    expect(within(days).getByText(CHART_UNAVAILABLE)).toBeDefined();
    expect(days.className).not.toContain('visuallyHidden');
    expect(figuresOf('Changes per actor').className).toContain('visuallyHidden');
  });

  // Mutant: `ChartLoadBoundary` is removed, so the failure of a chart breaks the whole screen.
  it('shows the notice and the table of a chart that fails to load, and keeps the others', async () => {
    // Arrange
    // A chart whose file is lost throws when React renders it, as a failed import is reported.
    vi.doMock('./AuditPlot', () => ({
      DaysChart: () => {
        throw new TypeError('Failed to fetch dynamically imported module');
      },
      ActorsChart: () => null,
      StatusTimeChart: () => null,
    }));
    // React reports the error it catches; the test only cares about what the screen shows.
    vi.spyOn(console, 'error').mockImplementation(() => {});

    // Act
    await renderOverview();
    await screen.findByText(CHART_UNAVAILABLE);

    // Assert
    const days = figuresOf('Changes per day');
    expect(within(days).getByText(CHART_UNAVAILABLE)).toBeDefined();
    expect(days.className).not.toContain('visuallyHidden');
    expect(screen.getByRole('table', { name: 'Time in each status' })).toBeDefined();
  });
});
