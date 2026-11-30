import incidentStyles from '../incidents/Incidents.module.css';
import { CategoryIconGlyph } from './CategoryIconGlyph';
import { formatCount, GROUP_HEADINGS, type DashboardChart } from './dashboard-data';
import styles from './Map.module.css';

/** What a chart says when it cannot load or draw: its figures stay, as a table. */
export const CHART_UNAVAILABLE = 'The chart is not available. These are its figures.';

interface ChartTableProps {
  chart: DashboardChart;
  /**
   * Shows the table, with the notice that the chart is not available. By default it is only for a
   * screen reader, which cannot read the bars: hidden from sight, with every count in full.
   */
  visible?: boolean;
}

/** The figures of a chart as a table: the version of it for a screen reader, and the fallback. */
export function ChartTable({ chart, visible = false }: ChartTableProps) {
  return (
    <div className={visible ? undefined : incidentStyles.visuallyHidden}>
      {visible && <p className={incidentStyles.muted}>{CHART_UNAVAILABLE}</p>}
      <table className={styles.chartTable}>
        <caption className={incidentStyles.visuallyHidden}>
          Incidents {chart.title.toLowerCase()}
        </caption>
        <thead>
          <tr>
            <th scope="col">{GROUP_HEADINGS[chart.id]}</th>
            <th scope="col">Incidents</th>
          </tr>
        </thead>
        <tbody>
          {chart.bars.map((bar) => (
            <tr key={bar.label}>
              <th scope="row">
                <span className={styles.chartTableName}>
                  {bar.icon && <CategoryIconGlyph icon={bar.icon} className={styles.legendIcon} />}
                  {bar.label}
                </span>
              </th>
              <td>{formatCount(bar.count).full}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
