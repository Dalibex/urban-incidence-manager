import { formatInstant } from '@urbanpulse/ui';
import { useState } from 'react';
import { Link } from 'react-router';

import { EmptyState } from '../components/EmptyState';
import { LoadFailure } from '../components/LoadFailure';
import { LoadingSkeleton, SkeletonText } from '../components/LoadingSkeleton';
import { Pagination } from '../lists/Pagination';
import { incidentPath } from '../routing/access';
import { useIncidentReports } from './incident-queries';
import styles from './IncidentDetail.module.css';

const COORDINATE = new Intl.NumberFormat('en-GB', {
  minimumFractionDigits: 5,
  maximumFractionDigits: 5,
});

/**
 * The reports of the incident, oldest first (ADR-0029, #338): the one that opened it, and those of
 * the incidents merged into it, each with what its citizen sent and never who sent it. A report
 * that opened another incident links to it, whose history tells why it was merged.
 */
export function IncidentReports({ incidentId }: { incidentId: string }) {
  // Starting at 1, as people count; the API counts from 0.
  const [page, setPage] = useState(1);
  const reports = useIncidentReports(incidentId, page - 1);

  return (
    <section className={styles.panel} aria-labelledby="reports-title">
      <h2 id="reports-title" className={styles.panelTitle}>
        Reports
      </h2>
      {reports.isPending ? (
        <LoadingSkeleton what="the reports">
          <SkeletonText widths={['70%', '100%', '50%']} />
        </LoadingSkeleton>
      ) : reports.isError ? (
        <LoadFailure
          what="The reports"
          error={reports.error}
          retrying={reports.isFetching}
          onRetry={() => void reports.refetch()}
        />
      ) : reports.data.page.totalElements === 0 ? (
        <EmptyState
          title="No reports in this incident."
          description="Its reports moved to the incident it was merged into."
        />
      ) : reports.data.content.length === 0 ? (
        <EmptyState
          title="No reports on this page."
          description="Go back to the first page to see the reports of this incident."
        />
      ) : (
        <>
          <p className={styles.fieldNote}>
            {reports.data.page.totalElements === 1
              ? 'One citizen reported it.'
              : `${reports.data.page.totalElements} reports, from this incident and the ones merged into it.`}
          </p>
          <ol className={styles.reportList}>
            {reports.data.content.map((report) => (
              <li key={report.id} className={styles.reportEntry}>
                <p className={styles.suggestionTitle}>{report.title}</p>
                <p className={styles.reportDescription}>{report.description}</p>
                <p className={styles.reportFacts}>
                  <span>
                    Reported{' '}
                    <time dateTime={report.reportedAt}>{formatInstant(report.reportedAt)}</time>
                  </span>
                  <span>{report.category?.name ?? 'No category chosen'}</span>
                  <span>
                    {COORDINATE.format(report.location.latitude)},{' '}
                    {COORDINATE.format(report.location.longitude)}
                  </span>
                  {report.originIncidentId !== incidentId && (
                    <Link className={styles.link} to={incidentPath(report.originIncidentId)}>
                      From a merged incident
                    </Link>
                  )}
                </p>
              </li>
            ))}
          </ol>
          <Pagination
            label="Pages of the reports"
            page={page}
            totalPages={reports.data.page.totalPages}
            onGoTo={setPage}
          />
        </>
      )}
    </section>
  );
}
