import type { components } from '@urbanpulse/api-client';
import { formatInstant } from '@urbanpulse/ui';
import { useId, useRef } from 'react';
import { Link, useSearchParams } from 'react-router';

import { EmptyState } from '../components/EmptyState';
import { LoadFailure, RefreshFailure } from '../components/LoadFailure';
import { useCategories } from '../incidents/incident-queries';
import styles from '../incidents/Incidents.module.css';
import { apiPageOf, pageCountText, pageFrom, Pagination } from '../lists/Pagination';
import { listCountOf, ResultCount } from '../lists/ResultCount';
import { useResultsFocus } from '../lists/results-focus';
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
import { cityDay, DEFAULT_PERIOD_DAYS } from '../reports/report-period';
import { INCIDENT_DETAIL_ROLES, incidentPath } from '../routing/access';
import { useSession } from '../session/SessionContext';
import {
  filtersFrom,
  hasFilters,
  withDefaultPeriod,
  withFilters,
  type AuditFilters,
} from './audit-filters';
import {
  ACTION_LABELS,
  CATEGORY_FIELD,
  fieldChanges,
  fieldLabel,
  formatFieldValue,
  type FieldChange,
  type NamedCategory,
} from './audit-labels';
import { AUDIT_PAGE_SIZE, useAuditEntryPage } from './audit-queries';
import { AuditFilterBar } from './AuditFilterBar';
import { AuditOverview } from './AuditOverview';
import auditStyles from './AuditLog.module.css';

type AuditEntry = components['schemas']['AuditEntryResponse'];

const PAGE_PARAM = 'page';

/** The columns of the table, in the order of the lead, shared by the skeleton. */
const COLUMNS: readonly Column[] = [
  { label: 'Actor', width: '16%', narrowWidth: '17%' },
  // A closed list, never cut: the longest, *Second factor locked*, is about 15 ch wide. In a narrow
  // box (a 1024 px window with the side panel open) the record, free text, gives up room for it.
  { label: 'Action', width: fitWidth(15) },
  { label: 'Record', width: '20%', narrowWidth: '13%' },
  { label: 'Changes' },
  { label: 'When', width: DATE_COLUMN_WIDTH, numeric: true },
];

const NOUN = ['entry', 'entries'] as const;

const LAST_DAYS = `the last ${DEFAULT_PERIOD_DAYS} days`;

/**
 * The audit log of the administrator and the auditor (#41, #355, RF18): who did what and when,
 * newest first, one page at a time. It only reads: the trail cannot be changed. The filters and the
 * page are in the address, so reloading or going back keeps them.
 */
export function AuditLogPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useSession();
  const addressFilters = filtersFrom(searchParams);
  const today = cityDay(new Date());
  const filters = withDefaultPeriod(addressFilters, today);
  const addressHasDays = addressFilters.from !== undefined || addressFilters.to !== undefined;
  // An incident shows its whole history, so only the other filters get the default period.
  const defaultPeriodApplies = !addressHasDays && addressFilters.incidentId === undefined;
  const page = pageFrom(searchParams.get(PAGE_PARAM));
  const entries = useAuditEntryPage(apiPageOf(page, AUDIT_PAGE_SIZE), filters);
  // The empty states describe the rows on screen, which are those of the address before while the
  // next page loads.
  const shownParams = useShownParams(searchParams, entries.isPlaceholderData);
  // The empty state of the default period says the same as the note, so the note gives way to it.
  const emptyDefaultPeriod =
    entries.data?.page.totalElements === 0 && !hasFilters(filtersFrom(shownParams));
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
  const changeFilters = (next: AuditFilters) => {
    const params = withFilters(searchParams, next);
    params.delete(PAGE_PARAM);
    setSearchParams(params);
  };

  // The button of an empty state goes away when pressed: the first filter keeps a keyboard user
  // in the bar.
  const focusFirstFilter = () => firstFilter.current?.focus();

  // The address keeps only the actor's id; the rows filtered by them carry their name.
  const actorName = entries.data?.content.find((entry) => entry.actor.id === filters.actorId)?.actor
    .name;
  const incidentLabel = entries.data?.content.find(
    (entry) => entry.target?.id === filters.incidentId,
  )?.target?.label;

  return (
    <section className={styles.page} aria-labelledby="page-title">
      <header className={styles.header}>
        <h1 id="page-title" className={styles.pageTitle}>
          Audit log
        </h1>
        <p className={styles.lead}>
          Who did what and when, newest first. Entries cannot be changed or deleted.
        </p>
        {defaultPeriodApplies && !emptyDefaultPeriod && (
          <p className={styles.lead}>
            Showing the last {DEFAULT_PERIOD_DAYS} days. Move <strong>From</strong> back to see
            older entries.
          </p>
        )}
      </header>

      <AuditFilterBar
        filters={addressFilters}
        days={filters}
        onChange={changeFilters}
        actorName={actorName}
        incidentLabel={incidentLabel ?? undefined}
        clearable={hasFilters(addressFilters)}
        firstFilterRef={firstFilter}
      />

      <AuditOverview filters={filters} />

      <ResultCount count={listCountOf(entries)} noun={NOUN} />

      {entries.isPending ? (
        <TableSkeleton what="the audit log" columns={COLUMNS} rows={AUDIT_PAGE_SIZE} rowLines={2} />
      ) : (
        <div className={tableStyles.results} {...resultsFocus}>
          {/* A failed reload keeps the entries on screen and says so (#276). */}
          {entries.isRefetchError && (
            <RefreshFailure
              what="The audit log"
              error={entries.error}
              shownSince={entries.dataUpdatedAt}
              retrying={entries.isFetching}
              onRetry={() => void entries.refetch()}
            />
          )}
          {entries.isLoadingError ? (
            <LoadFailure
              what="The audit log"
              error={entries.error}
              retrying={entries.isFetching}
              onRetry={() => void entries.refetch()}
            />
          ) : entries.data.page.totalElements === 0 && hasFilters(filtersFrom(shownParams)) ? (
            <EmptyState
              title="No entries match these filters"
              description={`Change the filters, or clear them to go back to ${LAST_DAYS}.`}
              action={{
                label: 'Clear filters',
                onPress: () => {
                  focusFirstFilter();
                  changeFilters({});
                },
              }}
            />
          ) : entries.data.page.totalElements === 0 ? (
            <EmptyState
              title={`No entries in ${LAST_DAYS}`}
              description="Move From back to see older entries."
            />
          ) : entries.data.content.length === 0 ? (
            <EmptyState
              title={`Page ${pageFrom(shownParams.get(PAGE_PARAM))} has no entries`}
              description={pageCountText(entries.data.page.totalPages)}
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
              <AuditTable
                rows={entries.data.content}
                loading={entries.isPlaceholderData}
                canOpenIncident={user !== null && INCIDENT_DETAIL_ROLES.includes(user.role)}
                onActor={(actorId) => changeFilters({ ...addressFilters, actorId })}
                onIncident={(incidentId) => changeFilters({ ...addressFilters, incidentId })}
              />
              <Pagination
                label="Pages of the audit log"
                page={page}
                totalPages={entries.data.page.totalPages}
                onGoTo={goTo}
              />
            </>
          )}
        </div>
      )}
    </section>
  );
}

interface AuditTableProps {
  rows: AuditEntry[];
  loading: boolean;
  /** The auditor reads the audit log only: an incident is a label for them, not a link. */
  canOpenIncident: boolean;
  onActor: (actorId: string) => void;
  onIncident: (incidentId: string) => void;
}

/** One line per entry, but the changes, one line per field. No detail of an entry opens. */
function AuditTable({ rows, loading, canOpenIncident, onActor, onIncident }: AuditTableProps) {
  const captionId = useId();
  return (
    <div className={tableStyles.tableBox}>
      <TableScroller labelledBy={captionId}>
        <table className={`${tableStyles.table} ${tableStyles.twoLineRows}`} aria-busy={loading}>
          <caption id={captionId} className={styles.visuallyHidden}>
            Audit entries, newest first
          </caption>
          <TableColumns columns={COLUMNS} />
          <tbody>
            {rows.map((entry) => {
              const action = ACTION_LABELS[entry.action];
              return (
                <tr key={entry.id}>
                  <td title={entry.actor.name}>
                    <button
                      type="button"
                      className={`${tableStyles.control} ${auditStyles.actor}`}
                      onClick={() => onActor(entry.actor.id)}
                      aria-label={`Show only the entries of ${entry.actor.name}`}
                    >
                      {entry.actor.name}
                    </button>
                  </td>
                  <td title={action}>{action}</td>
                  <AuditTargetCell
                    target={entry.target}
                    canOpenIncident={canOpenIncident}
                    onIncident={onIncident}
                  />
                  <AuditChangesCell details={entry.details} />
                  <td className={tableStyles.numeric}>
                    <time dateTime={entry.instant}>{formatInstant(entry.instant)}</time>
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

const TARGET_KINDS: Record<components['schemas']['AuditTargetType'], string> = {
  USER: 'User',
  INCIDENT: 'Incident',
};

/** The kind of record and its label on one line, the label linking to an incident that exists. */
function AuditTargetCell({
  target,
  canOpenIncident,
  onIncident,
}: {
  target: AuditEntry['target'];
  canOpenIncident: boolean;
  onIncident: (incidentId: string) => void;
}) {
  if (target === null) {
    return (
      <td>
        <span className={tableStyles.muted}>None</span>
      </td>
    );
  }
  const kind = TARGET_KINDS[target.type];
  // A record that no longer exists has no label: say so instead of leaving the cell blank.
  const incidentName = target.label ?? 'an incident that no longer exists';
  const label = target.label ?? <span className={tableStyles.muted}>No longer exists</span>;
  return (
    <td className={auditStyles.target} title={`${kind} ${target.label ?? 'No longer exists'}`}>
      <span className={auditStyles.targetLine}>
        <span className={auditStyles.kind}>{kind}</span>{' '}
        {target.type === 'INCIDENT' && target.label !== null && canOpenIncident ? (
          <Link to={incidentPath(target.id)}>{label}</Link>
        ) : (
          label
        )}
      </span>
      {target.type === 'INCIDENT' && (
        <button
          type="button"
          className={`${tableStyles.control} ${auditStyles.actor}`}
          onClick={() => onIncident(target.id)}
          aria-label={`Show only this incident: ${incidentName}`}
        >
          Show only this incident
        </button>
      )}
    </td>
  );
}

function AuditChangesCell({ details }: { details: AuditEntry['details'] }) {
  const changes = details ? fieldChanges(details) : [];
  if (changes.length === 0) {
    return (
      <td>
        <span className={tableStyles.muted}>No details</span>
      </td>
    );
  }
  // The categories are read only for an entry that names one.
  return changes.some(({ field }) => field === CATEGORY_FIELD) ? (
    <ChangesWithCategories changes={changes} />
  ) : (
    <ChangesCell changes={changes} />
  );
}

function ChangesWithCategories({ changes }: { changes: FieldChange[] }) {
  const categories = useCategories();
  return <ChangesCell changes={changes} categories={categories.data} />;
}

interface ChangesCellProps {
  changes: FieldChange[];
  /** The categories that name a category id; `undefined` until they load, or when they fail. */
  categories?: readonly NamedCategory[];
}

/** One line per changed field: its name, the value it had and the one it got. */
function ChangesCell({ changes, categories }: ChangesCellProps) {
  const lines = changes.map(({ field, before, after }) => ({
    field,
    label: fieldLabel(field),
    before: before === undefined ? undefined : formatFieldValue(field, before, categories),
    after: after === undefined ? undefined : formatFieldValue(field, after, categories),
  }));
  const title = lines
    .map(({ label, before, after }) =>
      [
        `${label}:`,
        ...(before === undefined ? [] : [before, 'changed to']),
        after ?? 'removed',
      ].join(' '),
    )
    .join('\n');
  return (
    <td className={auditStyles.changes} title={title}>
      <ul className={auditStyles.changeList}>
        {lines.map(({ field, label, before, after }) => (
          <li key={field}>
            <span className={auditStyles.field}>{label}:</span>{' '}
            {before !== undefined && (
              <>
                {before} <span aria-hidden="true">→</span>
                <span className={styles.visuallyHidden}> changed to</span>{' '}
              </>
            )}
            {after ?? <span className={tableStyles.muted}>removed</span>}
          </li>
        ))}
      </ul>
    </td>
  );
}
