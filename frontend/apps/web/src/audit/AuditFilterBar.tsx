import type { RefObject } from 'react';

import { Button } from '../components/Button';
import { DayField } from '../incidents/filters/IncidentFilterBar';
import barStyles from '../incidents/filters/IncidentFilterBar.module.css';
import { actionsFrom, withoutEmpty, type AuditFilters } from './audit-filters';
import { ACTION_LABELS, AUDIT_ACTIONS } from './audit-labels';
import styles from './AuditLog.module.css';

interface AuditFilterBarProps {
  /** The filters of the address: a change builds on these, so a day the user did not set stays out. */
  filters: AuditFilters;
  /** The days the screen applies, which are the default period while the address sets none. */
  days: Pick<AuditFilters, 'from' | 'to'>;
  /** Receives every filter, not only the one that changed; an empty object clears them all. */
  onChange: (filters: AuditFilters) => void;
  /** Name of the actor filtered by, or `undefined` when no row on screen tells it. */
  actorName: string | undefined;
  /** Label of the incident filtered by, or `undefined` when no row on screen tells it. */
  incidentLabel: string | undefined;
  /** Whether the address holds filters; with none, the screen shows its default period. */
  clearable: boolean;
  /** The first filter, so a clear button that goes away can keep a keyboard user in the bar. */
  firstFilterRef: RefObject<HTMLInputElement | null>;
}

/**
 * The filters of the audit log (#41): actions and days, and the actor and the incident chosen from a
 * row. A change applies at once; the screen keeps the filters in its address.
 */
export function AuditFilterBar({
  filters,
  days,
  onChange,
  actorName,
  incidentLabel,
  clearable,
  firstFilterRef,
}: AuditFilterBarProps) {
  const actions = filters.action ?? [];
  const set = (changed: AuditFilters) => onChange(withoutEmpty({ ...filters, ...changed }));

  // Each day keeps the range valid: a first day after the last one moves the last one, and back.
  const setFrom = (day: string) => {
    // Setting a day with no last day in the address keeps the one the bar shows.
    const last = day ? (filters.to ?? days.to) : filters.to;
    set({ from: day, to: day && last && day > last ? day : last });
  };
  const setTo = (day: string) => {
    const first = day ? (filters.from ?? days.from) : filters.from;
    set({ from: day && first && day < first ? day : first, to: day });
  };

  return (
    <form
      className={barStyles.bar}
      role="search"
      aria-label="Filter the audit log"
      onSubmit={(event) => event.preventDefault()}
    >
      <fieldset className={barStyles.statuses}>
        <legend className={barStyles.label}>Action</legend>
        <div className={barStyles.choices}>
          {AUDIT_ACTIONS.map((action, index) => (
            <label key={action} className={barStyles.choice}>
              <input
                type="checkbox"
                ref={index === 0 ? firstFilterRef : undefined}
                checked={actions.includes(action)}
                onChange={(event) =>
                  set({
                    action: actionsFrom(
                      event.target.checked
                        ? [...actions, action]
                        : actions.filter((chosen) => chosen !== action),
                    ),
                  })
                }
              />
              {ACTION_LABELS[action]}
            </label>
          ))}
        </div>
      </fieldset>

      {filters.actorId && (
        <div className={barStyles.field}>
          <span className={barStyles.label}>Actor</span>
          <button
            type="button"
            className={styles.chip}
            onClick={() => {
              set({ actorId: undefined });
              firstFilterRef.current?.focus();
            }}
            aria-label={`Remove the actor filter: ${actorName ?? 'the chosen user'}`}
          >
            <span className={styles.chipText}>{actorName ?? 'The chosen user'}</span>
            <span aria-hidden="true">✕</span>
          </button>
        </div>
      )}

      {filters.incidentId && (
        <div className={barStyles.field}>
          <span className={barStyles.label}>Incident</span>
          <button
            type="button"
            className={styles.chip}
            onClick={() => {
              set({ incidentId: undefined });
              firstFilterRef.current?.focus();
            }}
            aria-label={`Remove the incident filter: ${incidentLabel ?? 'the chosen incident'}`}
          >
            <span className={styles.chipText}>{incidentLabel ?? 'The chosen incident'}</span>
            <span aria-hidden="true">✕</span>
          </button>
        </div>
      )}

      <DayField label="From" day={days.from} max={days.to} onChange={setFrom} />
      <DayField label="To" day={days.to} min={days.from} onChange={setTo} />

      <Button
        variant="secondary"
        label="Clear filters"
        disabled={!clearable}
        onPress={() => {
          onChange({});
          // With nothing left to clear, the next filter to set is the first one.
          firstFilterRef.current?.focus();
        }}
      />
    </form>
  );
}
