import type { components } from '@urbanpulse/api-client';
import { colors, spacing, STATUS_LABELS } from '@urbanpulse/ui';
import Plotly, { type Data, type Layout } from 'plotly.js-basic-dist-min';
import { useMemo } from 'react';
import createPlotlyComponent from 'react-plotly.js/factory';

import { BAR_BAND_PX, BAR_GAP_PX, CHART_MARGIN_PX, chartHeight } from '../map/dashboard-data';
import { COUNT_ROOM_PX, PLOT_CONFIG, PLOT_THEME } from '../map/plot-theme';
import {
  DAYS_CHART_HEIGHT_PX,
  formatDuration,
  GROUP_LABELS,
  DURATIONS_HEADER_PX,
  HOURS_AXIS_PX,
  statusChartHeight,
  type AuditActionGroup,
  type DayChanges,
} from './audit-statistics';

type AuditActorCount = components['schemas']['AuditActorCount'];
type AuditStatusTime = components['schemas']['AuditStatusTime'];

// The basic bundle (bar, pie, scatter), as the charts of the map (#173).
const Plot = createPlotlyComponent(Plotly);

const SECONDS_PER_HOUR = 3600;

/** Room at the right of the plot for the durations of a status ("17 h 30 min · 1 d 21 h"), in pixels. */
const DURATIONS_ROOM_PX = 192;

const MS_PER_DAY = 86_400_000;

/** The category of the bar of the other actors: it cannot clash with the id of an actor. */
const OTHER_ACTORS_KEY = 'other-actors';

/** The most day labels the axis of the days writes before it skips days. */
const MAX_DAY_LABELS = 7;

/** Colour and fill pattern of each group: the pattern tells them apart without the colour. */
const GROUP_MARKS: Record<AuditActionGroup, { color: string; pattern: '' | '/' | 'x' }> = {
  INCIDENTS: { color: colors.chartIncidents, pattern: '' },
  USERS: { color: colors.chartUsers, pattern: '/' },
  SECURITY: { color: colors.chartSecurity, pattern: 'x' },
};

interface PlotProps {
  /** Plotly could not draw the chart: the figures show as a table instead. */
  onDrawFailed: () => void;
}

function baseLayout(height: number): Partial<Layout> {
  return {
    height,
    autosize: true,
    ...PLOT_THEME,
  };
}

function Chart({
  data,
  layout,
  onDrawFailed,
}: PlotProps & { data: Data[]; layout: Partial<Layout> }) {
  return (
    <Plot
      data={data}
      layout={layout}
      config={PLOT_CONFIG}
      style={{ width: '100%', height: layout.height }}
      useResizeHandler
      onError={onDrawFailed}
    />
  );
}

/** Changes per day: a column per day, stacked by group, each group with its colour and pattern. */
export function DaysChart({ days, onDrawFailed }: PlotProps & { days: readonly DayChanges[] }) {
  const data = useMemo(
    () =>
      (Object.keys(GROUP_MARKS) as AuditActionGroup[]).map((group): Data => ({
        type: 'bar',
        name: GROUP_LABELS[group],
        x: days.map((day) => day.day),
        y: days.map((day) => day[group]),
        hovertemplate: `${GROUP_LABELS[group]}: %{y:,}<extra>%{x|%d %b %Y}</extra>`,
        // The 2 px edge of the page colour is the gap between the segments of a stack.
        marker: {
          color: GROUP_MARKS[group].color,
          line: { color: colors.background, width: 2 },
          // Overlay: the stripes draw over the colour of the group instead of replacing it.
          pattern: {
            shape: GROUP_MARKS[group].pattern,
            fillmode: 'overlay',
            bgcolor: GROUP_MARKS[group].color,
            fgcolor: colors.background,
            size: 6,
            solidity: 0.35,
          },
        },
      })),
    [days],
  );
  const first = days[0]?.day;
  const last = days[days.length - 1]?.day;
  const layout = useMemo<Partial<Layout>>(() => {
    // A label per day up to a week; after that, one per 2 days, 3 days and so on, from the first day.
    const span =
      first && last ? Math.round((Date.parse(last) - Date.parse(first)) / MS_PER_DAY) + 1 : 1;
    return {
      ...baseLayout(DAYS_CHART_HEIGHT_PX),
      barmode: 'stack',
      bargap: 0.3,
      margin: { t: CHART_MARGIN_PX, r: spacing.sm, b: spacing.xl + spacing.md, l: spacing.xl },
      showlegend: true,
      legend: { orientation: 'h', x: 0, y: -0.25, traceorder: 'normal' },
      xaxis: {
        type: 'date',
        tickformat: '%d %b',
        tick0: first,
        dtick: MS_PER_DAY * Math.ceil(span / MAX_DAY_LABELS),
        fixedrange: true,
        showgrid: false,
      },
      yaxis: {
        gridcolor: colors.line,
        zerolinecolor: colors.line,
        fixedrange: true,
        rangemode: 'tozero',
        automargin: true,
      },
    };
  }, [first, last]);
  return <Chart data={data} layout={layout} onDrawFailed={onDrawFailed} />;
}

interface ActorsChartProps extends PlotProps {
  actors: readonly AuditActorCount[];
  /** The entries of the actors outside the first 10, as one more bar; 0 draws none. */
  other: number;
}

/** Changes per actor: a bar each, the count at its end, the actor on the axis. */
export function ActorsChart({ actors, other, onDrawFailed }: ActorsChartProps) {
  const bars = useMemo(
    () => [
      ...actors.map(({ actor, count }) => ({
        key: actor.id,
        name: actor.name,
        count,
        color: colors.primary,
      })),
      ...(other > 0
        ? [{ key: OTHER_ACTORS_KEY, name: 'Other actors', count: other, color: colors.neutral }]
        : []),
    ],
    [actors, other],
  );
  const data = useMemo<Data[]>(
    () => [
      {
        type: 'bar',
        orientation: 'h',
        // The id is the category: two actors with one name are two bars. The axis shows the names.
        y: bars.map((bar) => bar.key),
        x: bars.map((bar) => bar.count),
        customdata: bars.map((bar) => bar.name),
        text: bars.map((bar) => bar.count.toLocaleString('en-US')),
        textposition: 'outside',
        cliponaxis: false,
        textfont: { color: colors.text },
        hovertemplate: '%{customdata}: %{x:,}<extra></extra>',
        marker: { color: bars.map((bar) => bar.color) },
      },
    ],
    [bars],
  );
  const layout = useMemo<Partial<Layout>>(
    () => ({
      ...baseLayout(chartHeight(bars.length)),
      margin: { t: CHART_MARGIN_PX, r: COUNT_ROOM_PX, b: CHART_MARGIN_PX, l: spacing.sm },
      bargap: BAR_GAP_PX / BAR_BAND_PX,
      showlegend: false,
      xaxis: {
        visible: false,
        range: [0, Math.max(1, ...bars.map((bar) => bar.count))],
        fixedrange: true,
      },
      yaxis: {
        type: 'category',
        tickvals: bars.map((bar) => bar.key),
        ticktext: bars.map((bar) => bar.name),
        autorange: 'reversed',
        automargin: true,
        fixedrange: true,
      },
    }),
    [bars],
  );
  return <Chart data={data} layout={layout} onDrawFailed={onDrawFailed} />;
}

/** Time in each status: a bar for the median and a tick at the 90th percentile, in hours. */
export function StatusTimeChart({
  times,
  onDrawFailed,
}: PlotProps & { times: readonly AuditStatusTime[] }) {
  const data = useMemo<Data[]>(() => {
    const names = times.map(({ status }) => STATUS_LABELS[status]);
    const hours = (seconds: number) => seconds / SECONDS_PER_HOUR;
    return [
      {
        type: 'bar',
        orientation: 'h',
        name: 'Median',
        y: names,
        x: times.map((time) => hours(time.medianSeconds)),
        customdata: times.map((time) => formatDuration(time.medianSeconds)),
        hovertemplate: '%{y}, median: %{customdata}<extra></extra>',
        marker: { color: colors.primary },
      },
      {
        // A thin line from the end of the median bar to the tick, so the tick reads as part of its row.
        type: 'scatter',
        mode: 'lines',
        name: 'Median to 90th percentile',
        y: times.flatMap(({ status }) => [STATUS_LABELS[status], STATUS_LABELS[status], null]),
        x: times.flatMap((time) => [hours(time.medianSeconds), hours(time.p90Seconds), null]),
        line: { color: colors.text, width: 1 },
        hoverinfo: 'skip',
        cliponaxis: false,
      },
      {
        type: 'scatter',
        mode: 'markers',
        name: '90th percentile',
        y: names,
        x: times.map((time) => hours(time.p90Seconds)),
        cliponaxis: false,
        customdata: times.map((time) => formatDuration(time.p90Seconds)),
        hovertemplate: '%{y}, 90th percentile: %{customdata}<extra></extra>',
        marker: {
          symbol: 'line-ns-open',
          size: BAR_BAND_PX,
          color: colors.text,
          line: { color: colors.text, width: 2 },
        },
      },
    ];
  }, [times]);
  const layout = useMemo<Partial<Layout>>(
    () => ({
      ...baseLayout(statusChartHeight(times.length)),
      margin: {
        t: CHART_MARGIN_PX + DURATIONS_HEADER_PX,
        r: DURATIONS_ROOM_PX,
        b: HOURS_AXIS_PX,
        l: spacing.sm,
      },
      // The durations in words, at the right of the plot: each one on the band of its status (Plotly
      // places it, so it cannot drift from its bar), under a header that names both numbers.
      annotations: [
        {
          xref: 'paper',
          yref: 'paper',
          x: 1,
          y: 1,
          xanchor: 'left',
          yanchor: 'bottom',
          xshift: spacing.sm,
          showarrow: false,
          text: 'Median · 90th percentile',
          font: { color: colors.textMuted },
        },
        ...times.map((time) => ({
          xref: 'paper' as const,
          yref: 'y' as const,
          x: 1,
          y: STATUS_LABELS[time.status],
          xanchor: 'left' as const,
          xshift: spacing.sm,
          showarrow: false,
          text: `${formatDuration(time.medianSeconds)} · ${formatDuration(time.p90Seconds)}`,
        })),
      ],
      bargap: BAR_GAP_PX / BAR_BAND_PX,
      showlegend: false,
      xaxis: {
        title: { text: 'Hours' },
        rangemode: 'tozero',
        gridcolor: colors.line,
        zerolinecolor: colors.line,
        fixedrange: true,
      },
      yaxis: { type: 'category', autorange: 'reversed', automargin: true, fixedrange: true },
    }),
    [times],
  );
  return <Chart data={data} layout={layout} onDrawFailed={onDrawFailed} />;
}
