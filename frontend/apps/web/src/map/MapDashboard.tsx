import { formatInstant } from '@urbanpulse/ui';
import { useMemo, type ReactNode } from 'react';

import { EmptyState } from '../components/EmptyState';
import { hasFilters, type IncidentFilters } from '../incidents/filters/incident-filters';
import { MultiChoiceField } from '../incidents/filters/MultiChoiceField';
import {
  useCategories,
  useIncidentStatistics,
  useLatestIncidents,
} from '../incidents/incident-queries';
import incidentStyles from '../incidents/Incidents.module.css';
import { isUnreachable, LoadFailure, RefreshFailure } from '../components/LoadFailure';
import { LoadingSkeleton, SkeletonLine, SkeletonText } from '../components/LoadingSkeleton';
import { StatusBadge } from '../components/StatusBadge';
import {
  dashboardCharts,
  formatCount,
  PANEL_TITLES,
  priorityFigures,
  reportedAgo,
} from './dashboard-data';
import { LazyStatisticsChart } from './LazyStatisticsChart';
import styles from './Map.module.css';
import type { HideablePanel, MapPanel } from './map-preferences';
import { useChangeFlash } from './use-change-flash';

const HIDEABLE_PANELS = Object.keys(PANEL_TITLES) as HideablePanel[];

interface MapDashboardProps {
  filters: IncidentFilters;
  /** Whether a panel of the dashboard is open, as the user left it. */
  isOpen: (panel: MapPanel) => boolean;
  onToggle: (panel: MapPanel, open: boolean) => void;
  /** Whether a part of the dashboard is shown at all, as the user chose in Customize (#265). */
  isShown: (panel: HideablePanel) => boolean;
  onShow: (panel: HideablePanel, shown: boolean) => void;
  /** Opens the summary of an incident of the latest list, as a marker does. */
  onSelectIncident: (incidentId: string) => void;
  /**
   * Whether the page already says, with one notice, that the server cannot be reached. A part that
   * fails to refresh for that reason then says nothing of its own; any other failure still does.
   */
  unreachableNoticeShown?: boolean;
}

/**
 * The indicators beside the map (#177): how many incidents match the filters of the map, by
 * priority, status, category and department, and the latest ones reported. The API counts them with
 * the same filters and scope as the map, with no cap, and they are read again with the markers. A
 * failed refresh keeps the last counts with a warning; they are never shown as zeros. Each panel
 * folds, can be hidden from Customize, and stays as the user left it. The total is always there.
 * A count that changes with a refresh is highlighted for a moment (#384).
 */
export function MapDashboard({
  filters,
  isOpen,
  onToggle,
  isShown,
  onShow,
  onSelectIncident,
  unreachableNoticeShown = false,
}: MapDashboardProps) {
  const statistics = useIncidentStatistics(filters);
  // The same cached list as the filters and the map: only the icons of the category bars need it.
  const categories = useCategories();
  const charts = useMemo(
    () => (statistics.data ? dashboardCharts(statistics.data, categories.data) : []),
    [statistics.data, categories.data],
  );

  // What the counts on screen belong to: the previous counts stay under new filters until the new
  // ones replace them, and then a different count is a different list, not a change.
  const countsKey = `${JSON.stringify(filters)}|${statistics.isPlaceholderData}`;

  const shownCount = HIDEABLE_PANELS.filter(isShown).length;
  const customizeSummary =
    shownCount === HIDEABLE_PANELS.length
      ? 'All shown'
      : shownCount === 0
        ? 'None shown'
        : `${shownCount} of ${HIDEABLE_PANELS.length} shown`;

  // A hidden part is not rendered at all, so it asks for nothing.
  const panel = (id: HideablePanel, children: ReactNode) =>
    isShown(id) && (
      <DashboardPanel
        key={id}
        title={PANEL_TITLES[id]}
        open={isOpen(id)}
        onToggle={(open) => onToggle(id, open)}
      >
        {children}
      </DashboardPanel>
    );

  return (
    <section className={styles.dashboard} aria-labelledby="dashboard-title">
      <div className={styles.dashboardHeader}>
        <h2 id="dashboard-title" className={styles.dashboardTitle}>
          Summary
        </h2>
        <MultiChoiceField
          compact
          label="Customize"
          summary={customizeSummary}
          choices={HIDEABLE_PANELS.map((id) => ({
            id,
            label: PANEL_TITLES[id],
            checked: isShown(id),
          }))}
          onToggle={(id, checked) => onShow(id as HideablePanel, checked)}
        />
      </div>

      {statistics.isPending ? (
        <LoadingSkeleton what="the summary">
          <SummarySkeleton />
        </LoadingSkeleton>
      ) : statistics.isError && !statistics.data ? (
        <LoadFailure
          what="The summary"
          error={statistics.error}
          retrying={statistics.isFetching}
          onRetry={() => void statistics.refetch()}
        />
      ) : (
        <>
          {statistics.isError && !(unreachableNoticeShown && isUnreachable(statistics.error)) && (
            <RefreshFailure
              what="The summary"
              error={statistics.error}
              shownSince={statistics.dataUpdatedAt}
              retrying={statistics.isFetching}
              onRetry={() => void statistics.refetch()}
            />
          )}

          <dl className={styles.figures}>
            <Figure
              className={styles.totalFigure}
              label="Incidents"
              count={statistics.data.total}
              resetKey={countsKey}
            />
          </dl>

          {statistics.data.total === 0 ? (
            hasFilters(filters) ? (
              <EmptyState
                title="Nothing to count with these filters."
                description="Change or clear the filters to count other incidents."
              />
            ) : (
              <EmptyState
                title="There are no incidents to count."
                description="The counts appear when the first incident is reported."
              />
            )
          ) : (
            <>
              {panel(
                'priority',
                <dl className={styles.figures}>
                  {priorityFigures(statistics.data).map((figure) => (
                    <Figure
                      key={figure.label}
                      label={figure.label}
                      count={figure.count}
                      resetKey={countsKey}
                    />
                  ))}
                </dl>,
              )}
              {charts.map((chart) => panel(chart.id, <LazyStatisticsChart chart={chart} />))}
            </>
          )}
        </>
      )}

      {/* A line and not an empty state with a button: each part is shown again from Customize. */}
      {shownCount === 0 && (
        <p className={incidentStyles.muted}>
          Every part of the summary is hidden. Show them again from Customize.
        </p>
      )}

      {panel(
        'latest',
        <LatestIncidents
          filters={filters}
          onSelect={onSelectIncident}
          unreachableNoticeShown={unreachableNoticeShown}
        />,
      )}
    </section>
  );
}

interface FigureProps {
  label: string;
  count: number;
  /** Changes when the counts belong to other filters, so that the change is not highlighted. */
  resetKey: string;
  className?: string;
}

/**
 * A label and its count. A count that changes with a refresh gets a brief highlight (CSS, only
 * without reduced motion); the new count is in the page at once either way.
 */
function Figure({ label, count, resetKey, className }: FigureProps) {
  const changes = useChangeFlash(count, resetKey);
  return (
    <div className={className}>
      <dt>{label}</dt>
      <dd key={changes} className={changes > 0 ? styles.changed : undefined}>
        <Count count={count} />
      </dd>
    </div>
  );
}

/** The total and the row of priorities, with the size of the figures that replace them. */
function SummarySkeleton() {
  return (
    <div className={styles.figures}>
      <div className={styles.totalFigure}>
        <SkeletonLine width="4rem" height="var(--font-size-title)" />
        <SkeletonLine width="5rem" />
      </div>
      {[0, 1, 2, 3].map((figure) => (
        <div key={figure}>
          <SkeletonLine width="2.5rem" height="var(--font-size-heading)" />
          <SkeletonLine width="4rem" />
        </div>
      ))}
    </div>
  );
}

interface DashboardPanelProps {
  title: string;
  open: boolean;
  onToggle: (open: boolean) => void;
  children: ReactNode;
}

/** A part of the dashboard that folds to its title. */
function DashboardPanel({ title, open, onToggle, children }: DashboardPanelProps) {
  return (
    <details
      className={styles.panelBlock}
      open={open}
      onToggle={(event) => onToggle(event.currentTarget.open)}
    >
      <summary>
        <h3 className={styles.chartTitle}>{title}</h3>
      </summary>
      <div className={styles.chart}>{children}</div>
    </details>
  );
}

/**
 * A count that never spills out of its column: short when it is large (`12.3K`), with the exact
 * number in its tooltip and for a screen reader.
 */
function Count({ count }: { count: number }) {
  const { short, full } = formatCount(count);
  if (short === full) {
    return <>{full}</>;
  }
  return (
    <span title={full}>
      <span aria-hidden="true">{short}</span>
      <span className={incidentStyles.visuallyHidden}>{full}</span>
    </span>
  );
}

interface LatestIncidentsProps {
  filters: IncidentFilters;
  onSelect: (incidentId: string) => void;
  unreachableNoticeShown: boolean;
}

/**
 * The latest incidents reported that match the filters of the map, newest first, each opening its
 * summary like a marker. Its own request, so a failure here leaves the counts in place.
 */
function LatestIncidents({ filters, onSelect, unreachableNoticeShown }: LatestIncidentsProps) {
  const latest = useLatestIncidents(filters);

  if (latest.isPending) {
    return (
      <LoadingSkeleton what="the latest incidents">
        <div className={styles.latest}>
          {[0, 1, 2].map((item) => (
            <SkeletonText key={item} widths={['85%', '45%']} />
          ))}
        </div>
      </LoadingSkeleton>
    );
  }
  if (latest.isError && !latest.data) {
    return (
      <LoadFailure
        what="The latest incidents"
        error={latest.error}
        retrying={latest.isFetching}
        onRetry={() => void latest.refetch()}
      />
    );
  }
  // "How long ago" is counted from when the list was read, so it changes with every refresh (this
  // reads `dataUpdatedAt`, which renders the list again each time) and never claims to be newer
  // than the data.
  const readAt = new Date(latest.dataUpdatedAt);
  return (
    <>
      {latest.isError && !(unreachableNoticeShown && isUnreachable(latest.error)) && (
        <RefreshFailure
          what="The latest incidents"
          error={latest.error}
          shownSince={latest.dataUpdatedAt}
          retrying={latest.isFetching}
          onRetry={() => void latest.refetch()}
        />
      )}
      {latest.data.content.length === 0 ? (
        <EmptyState title={hasFilters(filters) ? 'None with these filters.' : 'None yet.'} />
      ) : (
        <ol className={styles.latest}>
          {latest.data.content.map((incident) => (
            <li key={incident.id}>
              <button
                type="button"
                className={styles.latestItem}
                onClick={() => onSelect(incident.id)}
              >
                <span className={styles.latestTitle}>{incident.title}</span>
                <span className={styles.latestMeta}>
                  <StatusBadge status={incident.status} />
                  <time dateTime={incident.reportedAt} title={formatInstant(incident.reportedAt)}>
                    {reportedAgo(incident.reportedAt, readAt)}
                  </time>
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
