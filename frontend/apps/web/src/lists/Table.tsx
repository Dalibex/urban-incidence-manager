import type { CSSProperties, ReactNode } from 'react';

import { LoadingSkeleton, SkeletonLine } from '../components/LoadingSkeleton';
import styles from './Table.module.css';

/** A column of a staff list. */
export interface Column {
  label: string;
  /**
   * Its share of the width of the table, such as `'30%'`, or {@link fitWidth} for values that are
   * never cut: the table lays out fixed. A column without one takes what the others leave.
   */
  width?: string;
  /**
   * Its share in a narrower box (44rem to 50rem: a 1024 px window with the side panel open), where
   * the columns that are never cut leave less room. Without one it keeps {@link width}.
   */
  narrowWidth?: string;
  /** Dates and counts: right-aligned, with tabular figures. */
  numeric?: boolean;
}

/**
 * A column wide enough for its longest value, `characters` digit widths (`ch`) of the app's font,
 * plus the padding of the cell on both sides. For short values that are compared down a column
 * or come from a closed list, such as dates, statuses and priorities, which are never cut.
 */
export function fitWidth(characters: number): string {
  return `calc(${characters}ch + 2 * var(--space-md))`;
}

/** *30 Sept 2026, 00:00* (the British month), with its tabular figures, is under 15 digit widths. */
export const DATE_COLUMN_WIDTH = fitWidth(15);

/**
 * The widths of a column as variables, which `Table.module.css` reads: an inline `width` would win
 * over the stylesheet, which changes them by the width of the box. No width leaves the column `auto`.
 */
function columnWidths({ width, narrowWidth = width }: Column): CSSProperties {
  return { '--column-width': width, '--column-width-narrow': narrowWidth } as CSSProperties;
}

/**
 * The box a list table scrolls sideways in when the window is narrow (#491). A box that scrolls has
 * to take the focus, or a keyboard cannot move it; it is named by the caption of the table, whose
 * id is `labelledBy`.
 */
export function TableScroller({
  labelledBy,
  children,
}: {
  labelledBy: string;
  children: ReactNode;
}) {
  return (
    <div className={styles.scroller} tabIndex={0} role="region" aria-labelledby={labelledBy}>
      {children}
    </div>
  );
}

/** The widths and the header of a list table, the same for its rows and for its skeleton. */
export function TableColumns({ columns }: { columns: readonly Column[] }) {
  return (
    <>
      <colgroup>
        {columns.map((column) => (
          <col key={column.label} style={columnWidths(column)} />
        ))}
      </colgroup>
      <thead>
        <tr>
          {columns.map((column) => (
            <th
              key={column.label}
              scope="col"
              className={column.numeric ? styles.numeric : undefined}
            >
              {column.label}
            </th>
          ))}
        </tr>
      </thead>
    </>
  );
}

interface TableSkeletonProps {
  /** What is loading, as in *incidents*: screen readers hear "Loading incidents…". */
  what: string;
  columns: readonly Column[];
  /** The rows of a page, so the table does not move when they arrive. */
  rows: number;
  /** The lines of each row: 2 for a table whose rows use `styles.twoLineRows`. */
  rowLines?: 1 | 2;
}

/**
 * A list table while its first page loads: the same columns, a page of rows of the same height,
 * and the line of the pagination, so nothing moves when the data arrives.
 */
export function TableSkeleton({ what, columns, rows, rowLines = 1 }: TableSkeletonProps) {
  const lines = rowLines === 2 ? ` ${styles.twoLineRows}` : '';
  return (
    <LoadingSkeleton what={what}>
      <div className={styles.tableBox}>
        <div className={styles.scroller}>
          <table className={`${styles.table} ${styles.skeleton}${lines}`}>
            <TableColumns columns={columns} />
            <tbody>
              {Array.from({ length: rows }, (_, row) => (
                <tr key={row}>
                  {columns.map((column, index) => (
                    <td key={column.label} className={column.numeric ? styles.numeric : undefined}>
                      <SkeletonLine width={index === 0 ? '80%' : '60%'} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className={styles.pagination} />
    </LoadingSkeleton>
  );
}
