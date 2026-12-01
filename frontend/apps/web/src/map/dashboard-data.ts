import type { components } from '@urbanpulse/api-client';
import { colors, spacing, STATUS_LABELS, statusColor } from '@urbanpulse/ui';

import { PRIORITY_LABELS } from '../incidents/labels';
import { iconKeyOf, type IconKey } from './category-icons';
import type { HideablePanel } from './map-preferences';

type Statistics = components['schemas']['IncidentStatisticsResponse'];
type Category = components['schemas']['CategoryResponse'];
type Priority = components['schemas']['Priority'];

// What a group without a value is called. These are facts about the incidents (nobody set a
// priority, a category or an assignment yet), not unknown data, so they are counted like any group.
export const NO_PRIORITY = 'No priority';
export const NOT_CLASSIFIED = 'Not classified';
export const NOT_ASSIGNED = 'Not assigned';

/** The title of each part of the summary, also its name in the Customize list, in its order. */
export const PANEL_TITLES: Record<HideablePanel, string> = {
  priority: 'By priority',
  status: 'By status',
  category: 'By category',
  department: 'By department',
  latest: 'Latest reported',
};

/** One bar of a dashboard chart. */
export interface ChartBar {
  label: string;
  count: number;
  color: string;
  /** The icon of a category bar, beside its name (#267); the other charts have none. */
  icon?: IconKey;
}

/** A chart of the dashboard: its title, which also names it for assistive technologies. */
export interface DashboardChart {
  /** What it groups by; also the panel the user can fold. */
  id: 'status' | 'category' | 'department';
  title: string;
  bars: ChartBar[];
}

/** One figure of the row under the total, the priorities. */
export interface PriorityFigure {
  priority: Priority | null;
  label: string;
  count: number;
}

// A category or a department is not a status: one hue for all of them, as one ranked series, and
// the group without a value in a lighter gray, so it never reads as one more category.
const GROUP_COLOR = colors.primary;
const NO_VALUE_COLOR = colors.neutral;

/** The priorities the API counted, in its order: `HIGH` to `LOW`, then without priority. */
export function priorityFigures(statistics: Statistics): PriorityFigure[] {
  return statistics.byPriority.map(({ priority, count }) => ({
    priority,
    label: priority ? PRIORITY_LABELS[priority] : NO_PRIORITY,
    count,
  }));
}

/**
 * The three charts, in the order the dashboard shows them. The status bars wear the colour of the
 * markers, so the chart also reads as the colour key of the map, and the category bars wear the
 * icon of the markers. Without `categories`, each category bar has the generic icon.
 */
export function dashboardCharts(
  statistics: Statistics,
  categories?: readonly Category[],
): DashboardChart[] {
  return [
    {
      id: 'status',
      title: PANEL_TITLES.status,
      bars: statistics.byStatus.map(({ status, count }) => ({
        label: STATUS_LABELS[status],
        count,
        color: statusColor(status),
      })),
    },
    {
      id: 'category',
      title: PANEL_TITLES.category,
      bars: statistics.byCategory.map(({ categoryId, name, count }) => ({
        ...groupBar(name, NOT_CLASSIFIED, count),
        icon: iconKeyOf(categoryId, categories),
      })),
    },
    {
      id: 'department',
      title: PANEL_TITLES.department,
      bars: statistics.byDepartment.map(({ name, count }) => groupBar(name, NOT_ASSIGNED, count)),
    },
  ];
}

function groupBar(name: string | null, noValue: string, count: number): ChartBar {
  return name === null
    ? { label: noValue, count, color: NO_VALUE_COLOR }
    : { label: name, count, color: GROUP_COLOR };
}

/** What each chart names its groups in the column header of its table: "Status", "Category". */
export const GROUP_HEADINGS: Record<DashboardChart['id'], string> = {
  status: 'Status',
  category: 'Category',
  department: 'Department',
};

/**
 * The room of a bar: 24 px of bar (the most a bar is, so a short list does not draw slabs) and the
 * 2 px of page colour that separates it from the next one. The names are 14 px and fit in it.
 */
export const BAR_THICKNESS_PX = 24;
export const BAR_GAP_PX = 2;
export const BAR_BAND_PX = BAR_THICKNESS_PX + BAR_GAP_PX;

/** Top and bottom margin of the plot; the column of names beside it keeps the same. */
export const CHART_MARGIN_PX = spacing.xs;

/** The height of a chart, so its placeholder takes the same room while Plotly loads. */
export function chartHeight(barCount: number): number {
  return 2 * CHART_MARGIN_PX + barCount * BAR_BAND_PX;
}

/** From this count on, a figure is written short (`12.3K`); below it, every digit counts. */
export const COMPACT_FROM = 10_000;

const FULL = new Intl.NumberFormat('en');
const COMPACT = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

/** A count as the dashboard writes it, and in full for a tooltip and a screen reader. */
export interface FormattedCount {
  short: string;
  full: string;
}

/**
 * A count that fits its column: `3,000` as it is, `12,345` as `12.3K`, so a large number never
 * spills out of its place. The full number goes with it, so nothing is lost.
 */
export function formatCount(count: number): FormattedCount {
  const full = FULL.format(count);
  return { short: count >= COMPACT_FROM ? COMPACT.format(count) : full, full };
}

const RELATIVE = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/**
 * How long ago an incident was reported, in the largest unit that fits: "5 minutes ago",
 * "30 hours ago", "3 days ago". An instant in the future (a clock out of step) reads "just now".
 */
export function reportedAgo(reportedAt: string, now: Date): string {
  const elapsed = Math.max(0, now.getTime() - new Date(reportedAt).getTime());
  // `Intl` says "this minute", which reads oddly in a list.
  if (elapsed < MINUTE_MS) {
    return 'just now';
  }
  if (elapsed < HOUR_MS) {
    return RELATIVE.format(-Math.floor(elapsed / MINUTE_MS), 'minute');
  }
  // In hours up to two days: "yesterday" would read as a calendar day, which 30 hours may not be.
  if (elapsed < 2 * DAY_MS) {
    return RELATIVE.format(-Math.floor(elapsed / HOUR_MS), 'hour');
  }
  return RELATIVE.format(-Math.floor(elapsed / DAY_MS), 'day');
}
