import type { components } from '@urbanpulse/api-client';
import { isIncidentStatus } from '@urbanpulse/domain';
import { NOT_AVAILABLE, STATUS_LABELS } from '@urbanpulse/ui';
import { useId, useRef, useState, type FormEvent } from 'react';

import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { FormMessage } from '../components/FormMessage';
import { LoadFailure } from '../components/LoadFailure';
import { LoadingSkeleton, SkeletonLine } from '../components/LoadingSkeleton';
import { TextField } from '../components/TextField';
import { isPriority } from '../incidents/filters/incident-filters';
import styles from '../incidents/Incidents.module.css';
import { PRIORITY_LABELS } from '../incidents/labels';
import { ApiCallError } from '../query-client';
import {
  defaultRequest,
  formatDay,
  GROUPING_LABELS,
  periodErrors,
  type PeriodErrors,
  REPORT_GROUPINGS,
  type ReportGrouping,
  type ReportRequest,
} from './report-period';
import { useIncidentReport, useReportDownload, type DownloadState } from './report-queries';
import reportStyles from './Reports.module.css';

type ReportRow = components['schemas']['IncidentReportRow'];
type ContextSource = components['schemas']['ContextSource'];

const HOURS = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 });

/**
 * The operational report (RF19, #42): the incidents reported in a period, grouped, with their
 * resolution time, and its CSV. The table and the download always use the request that was shown,
 * not what the form holds while it is being edited, so the file has the rows of the screen.
 */
export function ReportsPage() {
  const [draft, setDraft] = useState<ReportRequest>(() => defaultRequest(new Date()));
  const [shown, setShown] = useState<ReportRequest>(draft);
  // As in TextField: the period is checked when a day is left after an edit, or on submit; a message
  // that is showing goes away as soon as its day is right, says the current reason while it is still
  // wrong, and a new one waits for the next check.
  const [periodMessages, setPeriodMessages] = useState<PeriodErrors>({});
  const [periodEdited, setPeriodEdited] = useState(false);
  const report = useIncidentReport(shown);
  const { state: download, download: startDownload, reset: resetDownload } = useReportDownload();
  const groupById = useId();
  const fromField = useRef<HTMLInputElement>(null);
  const toField = useRef<HTMLInputElement>(null);

  const show = (event: FormEvent) => {
    event.preventDefault();
    const errors = periodErrors(draft);
    setPeriodMessages(errors);
    if (errors.from !== undefined || errors.to !== undefined) {
      // The keyboard user lands on the first field with a message, in visual order, as in the other forms.
      (errors.from !== undefined ? fromField : toField).current?.focus();
      return;
    }
    resetDownload();
    if (sameRequest(draft, shown)) {
      // The same query key would serve the cached rows: asking again means "bring them up to date".
      void report.refetch();
    } else {
      setShown(draft);
    }
  };

  // The screen checks the period first, so the API refusing it is unexpected, but it still shows
  // next to the field rather than as a failure to load.
  const refusedPeriod =
    report.isError && report.error instanceof ApiCallError && isStatus(report.error, 422);
  const toError =
    periodMessages.to ?? (refusedPeriod ? 'The period is not valid. Check both days.' : undefined);

  const changeDay = (change: Partial<ReportRequest>) => {
    const next = { ...draft, ...change };
    setDraft(next);
    setPeriodEdited(true);
    // A day that is showing a message keeps showing one: none once it is right, the current reason
    // while it is still wrong. A day with no message shows none until the next check.
    const errors = periodErrors(next);
    setPeriodMessages((messages) => ({
      from: messages.from === undefined ? undefined : errors.from,
      to: messages.to === undefined ? undefined : errors.to,
    }));
  };
  const checkDays = () => {
    if (periodEdited) {
      setPeriodMessages(periodErrors(draft));
    }
  };

  return (
    <section className={styles.page} aria-labelledby="page-title">
      <header className={styles.header}>
        <h1 id="page-title" className={styles.pageTitle}>
          Reports
        </h1>
        <p className={styles.lead}>
          Incidents reported in a period, with their current status. Download the same rows as a CSV
          file.
        </p>
      </header>

      <form className={reportStyles.period} aria-label="Report period" onSubmit={show} noValidate>
        <div className={reportStyles.periodFields}>
          <TextField
            ref={fromField}
            label="From"
            type="date"
            value={draft.fromDay}
            onChange={(event) => changeDay({ fromDay: event.target.value })}
            onBlur={checkDays}
            error={periodMessages.from}
            required
          />
          <TextField
            ref={toField}
            label="To (included)"
            type="date"
            value={draft.toDay}
            onChange={(event) => changeDay({ toDay: event.target.value })}
            onBlur={checkDays}
            error={toError}
            required
          />
          <div className={reportStyles.selectField}>
            <label htmlFor={groupById} className={reportStyles.selectLabel}>
              Group by
            </label>
            <select
              id={groupById}
              className={reportStyles.select}
              value={draft.groupBy}
              onChange={(event) =>
                setDraft({ ...draft, groupBy: event.target.value as ReportGrouping })
              }
            >
              {REPORT_GROUPINGS.map((grouping) => (
                <option key={grouping} value={grouping}>
                  {GROUPING_LABELS[grouping]}
                </option>
              ))}
            </select>
          </div>
          <div className={reportStyles.submit}>
            <Button type="submit" label="Show report" />
          </div>
        </div>
      </form>

      {report.isPending ? (
        <LoadingSkeleton what="the report">
          <ReportSkeleton />
        </LoadingSkeleton>
      ) : refusedPeriod ? null : report.isError ? (
        <LoadFailure
          what="The report"
          error={report.error}
          retrying={report.isFetching}
          onRetry={() => void report.refetch()}
        />
      ) : report.data.rows.length === 0 ? (
        <EmptyState
          title="No incidents were reported in this period."
          description="Choose other days to see their report."
        />
      ) : (
        <>
          <div className={reportStyles.toolbar}>
            <p className={styles.muted}>
              {GROUPING_LABELS[shown.groupBy]}, from {formatDay(shown.fromDay)} to{' '}
              {formatDay(shown.toDay)}. Resolution time counts only the closed incidents.
            </p>
            <Button
              variant="secondary"
              label="Download CSV"
              loading={download.kind === 'downloading'}
              loadingLabel="Downloading…"
              onPress={() => void startDownload(shown)}
            />
          </div>
          {/* Its line is kept while empty, so the table does not move when a download fails. */}
          <div className={reportStyles.downloadMessage}>
            <FormMessage tone="error" message={downloadError(download) ?? null} />
          </div>
          <ReportTable
            groupBy={shown.groupBy}
            rows={report.data.rows}
            loading={report.isFetching}
          />
          <SourceCredits rows={report.data.rows} />
        </>
      )}
    </section>
  );
}

const SKELETON_ROWS = 5;

/** The shape of the table: a header line and a few rows of the height of a table row. */
function ReportSkeleton() {
  return (
    <div className={reportStyles.tableBox}>
      {Array.from({ length: SKELETON_ROWS + 1 }, (_, row) => (
        <div key={row} className={reportStyles.skeletonRow}>
          <SkeletonLine />
        </div>
      ))}
    </div>
  );
}

function ReportTable({
  groupBy,
  rows,
  loading,
}: {
  groupBy: ReportGrouping;
  rows: ReportRow[];
  loading: boolean;
}) {
  const captionId = useId();
  return (
    // Focusable so the keyboard can scroll it sideways when the seven columns do not fit (WCAG 2.1.1).
    <div className={reportStyles.tableBox} role="region" aria-labelledby={captionId} tabIndex={0}>
      <table className={reportStyles.table} aria-busy={loading}>
        <caption id={captionId} className={styles.visuallyHidden}>
          Incidents by {GROUPING_LABELS[groupBy].toLowerCase()}
        </caption>
        <thead>
          <tr>
            <th scope="col">{GROUPING_LABELS[groupBy]}</th>
            <th scope="col" className={reportStyles.number}>
              Total
            </th>
            <th scope="col" className={reportStyles.number}>
              Open
            </th>
            <th scope="col" className={reportStyles.number}>
              Closed
            </th>
            <th scope="col" className={reportStyles.number}>
              Rejected
            </th>
            <th scope="col" className={reportStyles.number}>
              Merged
            </th>
            <th scope="col" className={reportStyles.number}>
              Median hours to close
            </th>
            <th scope="col" className={reportStyles.number}>
              95th percentile hours
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const label = groupLabel(groupBy, row.group);
            return (
              <tr key={row.group ?? NOT_AVAILABLE}>
                <th scope="row" className={reportStyles.group}>
                  {row.group === null ? <span className={styles.muted}>{label}</span> : label}
                </th>
                <td className={reportStyles.number}>{row.total}</td>
                <td className={reportStyles.number}>{row.open}</td>
                <td className={reportStyles.number}>{row.closed}</td>
                <td className={reportStyles.number}>{row.rejected}</td>
                <td className={reportStyles.number}>{row.merged}</td>
                <td className={reportStyles.number}>{hours(row.resolutionHoursP50)}</td>
                <td className={reportStyles.number}>{hours(row.resolutionHoursP95)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The attribution the licence of the groups asks for, once under the table and linked to its
 * source: the districts of the Málaga open data portal (#59). The CSV carries it on each row.
 * Nothing when no row has a source.
 */
function SourceCredits({ rows }: { rows: ReportRow[] }) {
  const sources = new Map<string, ContextSource>();
  for (const { source } of rows) {
    if (source) {
      sources.set(source.url, source);
    }
  }
  if (sources.size === 0) {
    return null;
  }
  return (
    <p className={reportStyles.source}>
      Source:{' '}
      {[...sources.values()].map((source, index) => (
        <span key={source.url}>
          {index > 0 && '; '}
          <a className={reportStyles.sourceLink} href={source.url} target="_blank" rel="noreferrer">
            {source.attribution}
            <span className={styles.visuallyHidden}> (opens in a new tab)</span>
          </a>
        </span>
      ))}
    </p>
  );
}

/** The group as the screens name it; the CSV keeps the values of the API. */
function groupLabel(groupBy: ReportGrouping, group: string | null): string {
  if (group === null) {
    return NOT_AVAILABLE;
  }
  if (groupBy === 'status' && isIncidentStatus(group)) {
    return STATUS_LABELS[group];
  }
  if (groupBy === 'priority' && isPriority(group)) {
    return PRIORITY_LABELS[group];
  }
  return group;
}

// A group with no closed incident has no resolution time: a dash, never 0.
function hours(value: number | null): string {
  return value === null ? '—' : HOURS.format(value);
}

function downloadError(download: DownloadState): string | undefined {
  if (download.kind !== 'failed') {
    return undefined;
  }
  // From a 768 px window both fit on the one line kept for them above the table.
  return download.error.failure.kind === 'network'
    ? 'The file was not downloaded: the server cannot be reached.'
    : 'The file could not be downloaded. Try again in a moment.';
}

function sameRequest(a: ReportRequest, b: ReportRequest): boolean {
  return a.fromDay === b.fromDay && a.toDay === b.toDay && a.groupBy === b.groupBy;
}

function isStatus(error: ApiCallError, status: number): boolean {
  return error.failure.kind === 'problem' && error.failure.status === status;
}
