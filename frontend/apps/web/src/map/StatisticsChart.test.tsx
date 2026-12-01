import { render, screen, within } from '@testing-library/react';
import type { Layout } from 'plotly.js-basic-dist-min';
import { describe, expect, it, vi } from 'vitest';

import { iconShapes } from './category-icons';
import { CHART_UNAVAILABLE } from './ChartTable';
import type { DashboardChart } from './dashboard-data';
import { StatisticsChart } from './StatisticsChart';

// Plotly draws with SVG measurements jsdom does not have. A stand-in shows whether Plotly was told
// to write the names of the bars itself.
vi.mock('plotly.js-basic-dist-min', () => ({ default: {} }));
vi.mock('react-plotly.js/factory', () => ({
  default: () =>
    function PlotStandIn({ layout }: { layout: Partial<Layout> }) {
      return (
        <p
          data-testid="plot"
          data-font-size={layout.font?.size}
          data-tooltip-font-size={layout.hoverlabel?.font?.size}
        >
          tick labels {String(layout.yaxis?.showticklabels)}
        </p>
      );
    },
}));

const BY_CATEGORY: DashboardChart = {
  id: 'category',
  title: 'By category',
  bars: [
    { label: 'Street lighting', count: 3, color: '#2563EB', icon: 'STREET_LIGHTING' },
    { label: 'Not classified', count: 1, color: '#64748B', icon: 'GENERIC' },
  ],
};

const BY_STATUS: DashboardChart = {
  id: 'status',
  title: 'By status',
  bars: [{ label: 'Reported', count: 3, color: '#D97706' }],
};

// #267: the names of a chart with icons are written beside it, each with its icon, because Plotly
// placed its images over them.
describe('a dashboard chart with category icons', () => {
  it('writes each name with its icon beside the bars, and Plotly writes none', () => {
    render(<StatisticsChart chart={BY_CATEGORY} />);

    const names = screen.getAllByRole('listitem', { hidden: true });
    expect(names.map((name) => name.textContent)).toEqual(['Street lighting', 'Not classified']);
    expect(names[0]!.querySelector('path')?.getAttribute('d')).toBe(
      iconShapes('STREET_LIGHTING')[0]![1].d,
    );
    expect(screen.getByTestId('plot').textContent).toBe('tick labels false');
  });

  it('keeps the column and the plot out of reach of a screen reader, which reads the table', () => {
    render(<StatisticsChart chart={BY_CATEGORY} />);

    expect(screen.queryAllByRole('listitem')).toEqual([]);
    expect(screen.getByTestId('plot').closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('gives a screen reader the figures as a table with a caption and headers, in full', () => {
    const large: DashboardChart = {
      ...BY_STATUS,
      bars: [{ label: 'Reported', count: 12_345, color: '#D97706' }],
    };
    render(<StatisticsChart chart={large} />);

    const table = screen.getByRole('table', { name: 'Incidents by status' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Status', 'Incidents']);
    expect(within(table).getByRole('row', { name: /Reported/ }).textContent).toBe('Reported12,345');
    // Out of sight, and without the notice that the chart is missing.
    expect(table.parentElement!.className).not.toBe('');
    expect(screen.queryByText(CHART_UNAVAILABLE)).toBeNull();
  });

  it('names the groups of the table as the chart groups them', () => {
    render(<StatisticsChart chart={BY_CATEGORY} />);

    expect(
      within(screen.getByRole('table', { name: 'Incidents by category' })).getAllByRole(
        'columnheader',
      )[0]!.textContent,
    ).toBe('Category');
  });

  it('leaves a chart without icons to Plotly, names included', () => {
    render(<StatisticsChart chart={BY_STATUS} />);

    expect(screen.queryAllByRole('listitem', { hidden: true })).toEqual([]);
    expect(screen.getByTestId('plot').textContent).toBe('tick labels true');
  });

  // #384: the counts, the names and the tooltip of a chart are read at the small text size, 14 px.
  it('writes its text and its tooltip at 14 px', () => {
    render(<StatisticsChart chart={BY_STATUS} />);

    const plot = screen.getByTestId('plot');
    expect(plot.dataset.fontSize).toBe('14');
    expect(plot.dataset.tooltipFontSize).toBe('14');
  });
});
