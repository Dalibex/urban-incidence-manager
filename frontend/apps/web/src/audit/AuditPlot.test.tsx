import { colors } from '@urbanpulse/ui';
import { render } from '@testing-library/react';
import type { Data, Layout } from 'plotly.js-basic-dist-min';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ActorsChart } from './AuditPlot';

const drawn = vi.hoisted(() => ({ data: [] as Data[], layout: {} as Partial<Layout> }));

vi.mock('plotly.js-basic-dist-min', () => ({ default: {} }));
// Plotly needs a real canvas: the test reads the figure the chart hands to it instead.
vi.mock('react-plotly.js/factory', () => ({
  default: () =>
    function PlotStub(props: { data: Data[]; layout: Partial<Layout> }) {
      drawn.data = props.data;
      drawn.layout = props.layout;
      return null;
    },
}));

const MARIA_ONE = { id: '11111111-1111-4111-8111-111111111111', name: 'María García' };
const MARIA_TWO = { id: '22222222-2222-4222-8222-222222222222', name: 'María García' };

describe('changes per actor chart', () => {
  beforeEach(() => {
    drawn.data = [];
    drawn.layout = {};
  });

  it('draws a bar for each actor even when two actors share a name', () => {
    // Arrange
    const actors = [
      { actor: MARIA_ONE, count: 40 },
      { actor: MARIA_TWO, count: 25 },
    ];

    // Act
    render(<ActorsChart actors={actors} other={7} onDrawFailed={vi.fn()} />);

    // Assert
    const bar = drawn.data[0] as {
      x: number[];
      y: string[];
      customdata: string[];
      marker: { color: string[] };
    };
    const axis = drawn.layout.yaxis as { tickvals: string[]; ticktext: string[] };
    expect(new Set(bar.y).size).toBe(3);
    expect(bar.y.slice(0, 2)).toEqual([MARIA_ONE.id, MARIA_TWO.id]);
    expect(axis.tickvals).toEqual(bar.y);
    expect(axis.ticktext).toEqual(['María García', 'María García', 'Other actors']);
    expect(bar.customdata).toEqual(axis.ticktext);
    expect(bar.x).toEqual([40, 25, 7]);
    expect(bar.marker.color[2]).toBe(colors.neutral);
  });
});
