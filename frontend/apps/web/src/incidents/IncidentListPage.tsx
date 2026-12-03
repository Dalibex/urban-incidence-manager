import type { components } from '@urbanpulse/api-client';
import { addressText, formatInstant } from '@urbanpulse/ui';
import { useId, useRef } from 'react';
import { Link, useSearchParams } from 'react-router';

import { EmptyState } from '../components/EmptyState';
import { LoadFailure, RefreshFailure } from '../components/LoadFailure';
import { StatusBadge } from '../components/StatusBadge';
import { apiPageOf, pageCountText, pageFrom, Pagination } from '../lists/Pagination';
import { listCountOf, ResultCount } from '../lists/ResultCount';
import { useResultsFocus } from '../lists/results-focus';
import { followRowPrimary, ROW_PRIMARY } from '../lists/row-click';
import { useShownParams } from '../lists/shown-params';
import {
  DATE_COLUMN_WIDTH,
  fitWidth,
  TableColumns,
  TableScroller,
  TableSkeleton,
  type Column,
} from '../lists/Table';
import tableStyles from '../lists/Table.module.css';
import { incidentPath, type DetailReturn } from '../routing/access';
import { IncidentFilterBar } from './filters/IncidentFilterBar';
import {
  filtersFrom,
  hasFilters,
  withFilters,
  type IncidentFilters,
} from './filters/incident-filters';
import { useRememberFilters, type FilterList } from './filters/remembered-filters';
import { INBOX_PAGE_SIZE, useIncidentPage } from './incident-queries';
import styles from './Incidents.module.css';
import { PRIORITY_LABELS } from './labels';

type IncidentSummary = components['schemas']['IncidentSummaryResponse'];

const PAGE_PARAM = 'page';

/** The columns of the table, shared by the skeleton so it has the same shape. */
const COLUMNS: readonly Column[] = [
  { label: 'Title' },
  { label: 'Address', width: '20%', narrowWidth: '16%' },
  { label: 'Category', width: '13%', narrowWidth: '11%' },
  // The longest status, *In progress* with its mark, and the longest priority, *Not set*.
  { label: 'Status', width: fitWidth(10) },
  { label: 'Priority', width: fitWidth(7) },
  { label: 'Reported', width: DATE_COLUMN_WIDTH, numeric: true },
];

const NOUN = ['incident', 'incidents'] as const;

interface IncidentListPageProps {
  /** Which list this is, so the menu reopens it with the filters last used on it (#263). */
  list: Extract<FilterList, 'inbox' | 'workQueue'>;
  title: string;
  lead: string;
  /** What the screen says when the user has no incidents at all, and what brings them. */
  noIncidents: { message: string; hint: string };
  /** The router state of the link to the detail of each row, so the detail leads back here. */
  detailReturn: DetailReturn;
}

/**
 * A staff screen of incidents: those the user may see that match the filters, newest first, one
 * page at a time (#46, #183). The API decides which ones the user may see, by role, so the inbox
 * and the work queue are this same screen. The filters and the page number are in the address
 * (`?status=REPORTED&page=2`, the page starting at 1 for people), so reloading, going back or
 * sharing the link keeps them.
 */
export function IncidentListPage({
  list,
  title,
  lead,
  noIncidents,
  detailReturn,
}: IncidentListPageProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = filtersFrom(searchParams);
  useRememberFilters(list, filters);
  const page = pageFrom(searchParams.get(PAGE_PARAM));
  const incidents = useIncidentPage(apiPageOf(page, INBOX_PAGE_SIZE), filters);
  // The empty states describe the rows on screen, which are those of the address before while the
  // next page loads.
  const shownParams = useShownParams(searchParams, incidents.isPlaceholderData);
  const firstFilter = useRef<HTMLInputElement>(null);
  const resultsFocus = useResultsFocus();

  const goTo = (target: number) => {
    const next = new URLSearchParams(searchParams);
    if (target === 1) {
      next.delete(PAGE_PARAM);
    } else {
      next.set(PAGE_PARAM, String(target));
    }
    setSearchParams(next);
  };

  // Other filters give other pages, so a change starts again on the first one.
  const changeFilters = (next: IncidentFilters) => {
    const params = withFilters(searchParams, next);
    params.delete(PAGE_PARAM);
    // At once, not as a transition, as on the map: two boxes ticked quickly keep both.
    setSearchParams(params, { flushSync: true });
  };

  // The button of an empty state goes away when pressed: the first filter keeps a keyboard user
  // in the bar.
  const focusFirstFilter = () => firstFilter.current?.focus();

  return (
    <section className={styles.page} aria-labelledby="page-title">
      <header className={styles.header}>
        <h1 id="page-title" className={styles.pageTitle}>
          {title}
        </h1>
        <p className={styles.lead}>{lead}</p>
      </header>

      <IncidentFilterBar filters={filters} onChange={changeFilters} firstFilterRef={firstFilter} />

      <ResultCount count={listCountOf(incidents)} noun={NOUN} />

      {incidents.isPending ? (
        <TableSkeleton what="incidents" columns={COLUMNS} rows={INBOX_PAGE_SIZE} />
      ) : (
        <div className={tableStyles.results} {...resultsFocus}>
          {/* A failed reload keeps the rows on screen and says so (#276). */}
          {incidents.isRefetchError && (
            <RefreshFailure
              what="The incidents"
              error={incidents.error}
              shownSince={incidents.dataUpdatedAt}
              retrying={incidents.isFetching}
              onRetry={() => void incidents.refetch()}
            />
          )}
          {incidents.isLoadingError ? (
            <LoadFailure
              what="The incidents"
              error={incidents.error}
              retrying={incidents.isFetching}
              onRetry={() => void incidents.refetch()}
            />
          ) : incidents.data.page.totalElements === 0 && hasFilters(filtersFrom(shownParams)) ? (
            <EmptyState
              title="No incidents match these filters"
              description="Change the filters, or clear them to see every incident."
              action={{
                label: 'Clear filters',
                onPress: () => {
                  focusFirstFilter();
                  changeFilters({});
                },
              }}
            />
          ) : incidents.data.page.totalElements === 0 ? (
            <EmptyState title={noIncidents.message} description={noIncidents.hint} />
          ) : incidents.data.content.length === 0 ? (
            <EmptyState
              title={`Page ${pageFrom(shownParams.get(PAGE_PARAM))} has no incidents`}
              description={pageCountText(incidents.data.page.totalPages)}
              action={{
                label: 'Go to the first page',
                onPress: () => {
                  focusFirstFilter();
                  goTo(1);
                },
              }}
            />
          ) : (
            <>
              <IncidentTable
                rows={incidents.data.content}
                loading={incidents.isPlaceholderData}
                detailReturn={detailReturn}
              />
              <AddressCredit rows={incidents.data.content} />
              <Pagination
                label={`Pages of the ${title.toLowerCase()}`}
                page={page}
                totalPages={incidents.data.page.totalPages}
                onGoTo={goTo}
              />
            </>
          )}
        </div>
      )}
    </section>
  );
}

interface IncidentTableProps {
  rows: IncidentSummary[];
  loading: boolean;
  detailReturn: DetailReturn;
}

/**
 * One line per incident. The title is the link to the detail, for the keyboard and screen readers;
 * a click anywhere else on the row follows it too.
 */
function IncidentTable({ rows, loading, detailReturn }: IncidentTableProps) {
  const captionId = useId();
  return (
    <div className={tableStyles.tableBox}>
      <TableScroller labelledBy={captionId}>
        <table className={tableStyles.table} aria-busy={loading}>
          <caption id={captionId} className={styles.visuallyHidden}>
            Incidents, newest first
          </caption>
          <TableColumns columns={COLUMNS} />
          <tbody>
            {rows.map((incident) => {
              const category = incident.category?.name;
              return (
                <tr key={incident.id} className={tableStyles.clickable} onClick={followRowPrimary}>
                  <td title={incident.title}>
                    <Link
                      {...ROW_PRIMARY}
                      className={tableStyles.primary}
                      to={incidentPath(incident.id)}
                      state={detailReturn}
                    >
                      {incident.title}
                    </Link>
                  </td>
                  <AddressCell incident={incident} />
                  <td title={category}>
                    {category ?? <span className={tableStyles.muted}>Not classified</span>}
                  </td>
                  <td>
                    <StatusBadge status={incident.status} />
                  </td>
                  <td>
                    {incident.priority ? (
                      PRIORITY_LABELS[incident.priority]
                    ) : (
                      <span className={tableStyles.muted}>Not set</span>
                    )}
                  </td>
                  <td className={tableStyles.numeric}>
                    <time dateTime={incident.reportedAt}>{formatInstant(incident.reportedAt)}</time>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableScroller>
    </div>
  );
}

/**
 * The street and number, so a technician finds the incident without reading the map (#375), or why
 * there is none. The listing is staff-only, so the address is always in the summary; an older API
 * without it shows as not available.
 */
function AddressCell({ incident }: { incident: IncidentSummary }) {
  const { text, missing } = addressText(
    incident.address ?? null,
    incident.addressStatus ?? 'UNAVAILABLE',
  );
  return <td title={text}>{missing ? <span className={tableStyles.muted}>{text}</span> : text}</td>;
}

/**
 * The attribution the licence of OpenStreetMap asks for (#491), once under the table and only when
 * a row shows an address. The summary of the API has no `addressSource`, so the text is a constant;
 * it mirrors `ContextSource.OPENSTREETMAP` of the backend, which the addresses come from.
 */
function AddressCredit({ rows }: { rows: IncidentSummary[] }) {
  if (!rows.some((row) => row.addressStatus === 'AVAILABLE' && row.address)) {
    return null;
  }
  return (
    <p className={tableStyles.source}>
      Addresses:{' '}
      <a
        className={tableStyles.sourceLink}
        href="https://www.openstreetmap.org/copyright"
        target="_blank"
        rel="noreferrer"
      >
        © OpenStreetMap contributors
        <span className={styles.visuallyHidden}> (opens in a new tab)</span>
      </a>
    </p>
  );
}
