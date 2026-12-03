import type { components } from '@urbanpulse/api-client';
import { STATUS_LABELS } from '@urbanpulse/ui';
import { Component, lazy, Suspense, useState, type ReactNode } from 'react';

import { LoadFailure, RefreshFailure } from '../components/LoadFailure';
import { LoadingSkeleton, SkeletonLine } from '../components/LoadingSkeleton';
import incidentStyles from '../incidents/Incidents.module.css';
import { CHART_UNAVAILABLE } from '../map/ChartTable';
import { chartHeight } from '../map/dashboard-data';
import type { AuditFilters } from './audit-filters';
import { useAuditStatistics } from './audit-queries';
import {
  actorBars,
  changesPerDay,
  DAYS_CHART_HEIGHT_PX,
  formatDuration,
  GROUP_LABELS,
  otherActorsCount,
  statusChartHeight,
} from './audit-statistics';
import styles from './AuditLog.module.css';

type AuditStatistics = components['schemas']['AuditStatisticsResponse'];

// Plotly travels in its own file, fetched the first time the log has entries to chart (#173).
const DaysChart = lazy(() => import('./AuditPlot').then((m) => ({ default: m.DaysChart })));
const ActorsChart = lazy(() => import('./AuditPlot').then((m) => ({ default: m.ActorsChart })));
const StatusTimeChart = lazy(() =>
  import('./AuditPlot').then((m) => ({ default: m.StatusTimeChart })),
);

const NOTHING_TO_CHART =
  'No entries match these dates and filters, so there is nothing to chart. Change the dates or clear the filters.';

/** The figures and charts of the entries that match the filters, above the list (#358, RF18). */
export function AuditOverview({ filters }: { filters: AuditFilters }) {
  const statistics = useAuditStatistics(filters);
  return (
    <section
      className={styles.overview}
      aria-labelledby="audit-overview-title"
      aria-busy={statistics.isPlaceholderData}
    >
      <h2 id="audit-overview-title" className={styles.overviewTitle}>
        Overview
      </h2>
      {statistics.isPending ? (
        <OverviewSkeleton />
      ) : statistics.isLoadingError ? (
        <LoadFailure
          what="The charts"
          error={statistics.error}
          retrying={statistics.isFetching}
          onRetry={() => void statistics.refetch()}
        />
      ) : (
        <>
          {statistics.isRefetchError && (
            <RefreshFailure
              what="The charts"
              error={statistics.error}
              shownSince={statistics.dataUpdatedAt}
              retrying={statistics.isFetching}
              onRetry={() => void statistics.refetch()}
            />
          )}
          <OverviewContent statistics={statistics.data} />
        </>
      )}
    </section>
  );
}

function OverviewContent({ statistics }: { statistics: AuditStatistics }) {
  const { total, byDay, byActor, timeInStatus } = statistics;
  const days = changesPerDay(byDay);
  const other = otherActorsCount(total, byActor);
  return (
    <>
      <dl className={styles.figures}>
        <Figure label="Filtered entries" value={total} />
        <Figure label="Rejected incidents" value={statistics.rejectedIncidents} />
        <Figure label="Reopened incidents" value={statistics.reopenedIncidents} />
      </dl>
      {total === 0 ? (
        <p className={incidentStyles.muted}>{NOTHING_TO_CHART}</p>
      ) : (
        <div className={styles.charts}>
          <ChartBlock
            title="Changes per day"
            columns={['Day', ...Object.values(GROUP_LABELS)]}
            rows={days.map((d) => [d.day, d.INCIDENTS, d.USERS, d.SECURITY])}
            height={DAYS_CHART_HEIGHT_PX}
            plot={(onDrawFailed) => <DaysChart days={days} onDrawFailed={onDrawFailed} />}
          />
          <ChartBlock
            title="Changes per actor"
            columns={['Actor', 'Entries']}
            rows={[
              ...byActor.map(({ actor, count }) => [actor.name, count]),
              ...(other > 0 ? [['Other actors', other]] : []),
            ]}
            height={chartHeight(actorBars(byActor, other))}
            plot={(onDrawFailed) => (
              <ActorsChart actors={byActor} other={other} onDrawFailed={onDrawFailed} />
            )}
          />
          {timeInStatus.length === 0 ? (
            <div className={styles.chart}>
              <h3 className={styles.chartTitle}>Time in each status</h3>
              <p className={incidentStyles.muted}>No incident changed status in these entries.</p>
            </div>
          ) : (
            <ChartBlock
              title="Time in each status"
              note="Bar: median · Mark: 90th percentile"
              columns={['Status', 'Stays', 'Median', '90th percentile']}
              rows={timeInStatus.map((time) => [
                STATUS_LABELS[time.status],
                time.stays,
                formatDuration(time.medianSeconds),
                formatDuration(time.p90Seconds),
              ])}
              height={statusChartHeight(timeInStatus.length)}
              plot={(onDrawFailed) => (
                <StatusTimeChart times={timeInStatus} onDrawFailed={onDrawFailed} />
              )}
            />
          )}
        </div>
      )}
    </>
  );
}

function Figure({ label, value }: { label: string; value: number }) {
  return (
    <div className={styles.figure}>
      <dt>{label}</dt>
      <dd>{value.toLocaleString('en-US')}</dd>
    </div>
  );
}

interface ChartBlockProps {
  title: string;
  /** What the marks mean, when the chart has no legend of its own. */
  note?: string;
  columns: readonly string[];
  rows: readonly (readonly (string | number)[])[];
  /** The height of the chart in pixels, which its skeleton keeps while Plotly loads. */
  height: number;
  plot: (onDrawFailed: () => void) => ReactNode;
}

/**
 * A chart with its figures as a table: hidden from sight, for a screen reader, and shown with a
 * notice when the chart cannot load or draw.
 */
function ChartBlock({ title, note, columns, rows, height, plot }: ChartBlockProps) {
  const [drawFailed, setDrawFailed] = useState(false);
  const table = (visible: boolean) => (
    <ChartFigures title={title} columns={columns} rows={rows} visible={visible} />
  );
  return (
    <div className={styles.chart}>
      <h3 className={styles.chartTitle}>{title}</h3>
      {note && <p className={incidentStyles.muted}>{note}</p>}
      {drawFailed ? (
        table(true)
      ) : (
        <ChartLoadBoundary fallback={table(true)}>
          {table(false)}
          <Suspense
            fallback={
              <LoadingSkeleton what="the chart">
                <SkeletonLine height={`${height}px`} />
              </LoadingSkeleton>
            }
          >
            <div aria-hidden="true">{plot(() => setDrawFailed(true))}</div>
          </Suspense>
        </ChartLoadBoundary>
      )}
    </div>
  );
}

function ChartFigures({
  title,
  columns,
  rows,
  visible,
}: Pick<ChartBlockProps, 'title' | 'columns' | 'rows'> & { visible: boolean }) {
  return (
    <div className={visible ? undefined : incidentStyles.visuallyHidden}>
      {visible && <p className={incidentStyles.muted}>{CHART_UNAVAILABLE}</p>}
      <table className={styles.chartTable}>
        <caption className={incidentStyles.visuallyHidden}>{title}</caption>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, ...values], row) => (
            <tr key={row}>
              <th scope="row">{name}</th>
              {values.map((value, column) => (
                <td key={columns[column + 1]}>
                  {typeof value === 'number' ? value.toLocaleString('en-US') : value}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Without network the chart's file cannot be fetched: its figures show as a table instead. */
class ChartLoadBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** The shape of the figures and the three charts, as tall as they are. */
function OverviewSkeleton() {
  return (
    <LoadingSkeleton what="the charts">
      <div className={styles.figures}>
        {[0, 1, 2].map((figure) => (
          <SkeletonLine key={figure} width="6em" height="var(--font-size-heading)" />
        ))}
      </div>
      <div className={styles.charts}>
        {[0, 1, 2].map((chart) => (
          <SkeletonLine key={chart} height={`${DAYS_CHART_HEIGHT_PX}px`} />
        ))}
      </div>
    </LoadingSkeleton>
  );
}
