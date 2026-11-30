import { Component, lazy, Suspense, type ReactNode } from 'react';

import { LoadingSkeleton, SkeletonLine } from '../components/LoadingSkeleton';
import { ChartTable } from './ChartTable';
import { BAR_BAND_PX, chartHeight, type DashboardChart } from './dashboard-data';
import styles from './Map.module.css';

// Plotly travels in its own file, fetched the first time the dashboard has counts, so signing in
// and the other screens do not wait for it (#173).
const StatisticsChart = lazy(() =>
  import('./StatisticsChart').then((module) => ({ default: module.StatisticsChart })),
);

// Bars of different lengths, as a ranked chart has them.
const SKELETON_WIDTHS = ['85%', '60%', '40%', '25%'];

/** A chart of the dashboard, with the room it takes while Plotly loads. */
export function LazyStatisticsChart({ chart }: { chart: DashboardChart }) {
  return (
    <ChartLoadBoundary chart={chart}>
      <Suspense
        fallback={
          <div
            className={styles.chartLoading}
            style={{ minHeight: chartHeight(chart.bars.length) }}
          >
            <LoadingSkeleton what="the chart">
              {chart.bars.map((bar, index) => (
                // A line takes the band of a bar (its margins are 0.6em), so the chart that
                // replaces it does not move what follows.
                <SkeletonLine
                  key={bar.label}
                  width={SKELETON_WIDTHS[index % SKELETON_WIDTHS.length]}
                  height={`calc(${BAR_BAND_PX}px - 0.6em)`}
                />
              ))}
            </LoadingSkeleton>
          </div>
        }
      >
        <StatisticsChart chart={chart} />
      </Suspense>
    </ChartLoadBoundary>
  );
}

interface BoundaryProps {
  chart: DashboardChart;
  children: ReactNode;
}

/**
 * Without network the chart's file cannot be fetched. The chart then shows its figures as a table,
 * instead of the dashboard or the map breaking. A reload fetches the file again.
 */
class ChartLoadBoundary extends Component<BoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? (
      <ChartTable chart={this.props.chart} visible />
    ) : (
      this.props.children
    );
  }
}
