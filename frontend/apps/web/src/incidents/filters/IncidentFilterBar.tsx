import { INCIDENT_STATUSES } from '@urbanpulse/domain';
import { STATUS_LABELS } from '@urbanpulse/ui';
import type { UseQueryResult } from '@tanstack/react-query';
import { useRef, useState, type ReactNode, type RefObject } from 'react';

import { Button } from '../../components/Button';
import { useCategories, useDepartments, useDistricts } from '../incident-queries';
import { PRIORITY_LABELS } from '../labels';
import styles from './IncidentFilterBar.module.css';
import { cityDay } from '../../reports/report-period';
import { MultiChoiceField } from './MultiChoiceField';
import {
  hasFilters,
  idsFrom,
  isDay,
  isPriority,
  namesFrom,
  PRIORITIES,
  RANGE_SHORTCUTS,
  shortcutRange,
  statusesFrom,
  unknownNames,
  withoutEmpty,
  type IncidentFilters,
} from './incident-filters';

interface IncidentFilterBarProps {
  filters: IncidentFilters;
  /** Receives every filter, not only the one that changed; an empty object clears them all. */
  onChange: (filters: IncidentFilters) => void;
  /**
   * The first filter, for a screen with its own clear button that goes away when pressed (the
   * empty state of the inbox): focusing it keeps a keyboard user in the bar.
   */
  firstFilterRef?: RefObject<HTMLInputElement | null>;
  /**
   * What its Clear filters does, when that is more than handing over no filters: the map also drops
   * the text of its search then, which unticking the last box must not (#491). By default, `onChange({})`.
   */
  onClear?: () => void;
}

/**
 * The staff filters of an incident list (#58): status, category, priority, department, district
 * (#59) and the days it was reported. A change applies at once. The screen keeps the filters (the inbox keeps them in
 * its address), so the bar holds no state of its own.
 */
export function IncidentFilterBar({
  filters,
  onChange,
  firstFilterRef,
  onClear,
}: IncidentFilterBarProps) {
  const categories = useCategories();
  const departments = useDepartments();
  const districts = useDistricts();
  const ownFirstFilter = useRef<HTMLInputElement>(null);
  const firstFilter = firstFilterRef ?? ownFirstFilter;
  const statuses = filters.status ?? [];

  const set = (changed: IncidentFilters) => onChange(withoutEmpty({ ...filters, ...changed }));

  // Each day keeps the range valid: a first day after the last one moves the last one, and back.
  const setFirstDay = (day: string) => {
    const last = filters.reportedTo;
    set({ reportedFrom: day, reportedTo: day && last && day > last ? day : last });
  };
  const setLastDay = (day: string) => {
    const first = filters.reportedFrom;
    set({ reportedFrom: day && first && day < first ? day : first, reportedTo: day });
  };

  return (
    <form
      className={styles.bar}
      role="search"
      aria-label="Filter incidents"
      onSubmit={(event) => event.preventDefault()}
    >
      {/* Checkboxes, not a select, so several statuses can be chosen at once (#217). */}
      <fieldset className={styles.statuses}>
        <legend className={styles.label}>Status</legend>
        <div className={styles.choices}>
          {INCIDENT_STATUSES.map((status, index) => (
            <label key={status} className={styles.choice}>
              <input
                type="checkbox"
                ref={index === 0 ? firstFilter : undefined}
                checked={statuses.includes(status)}
                onChange={(event) =>
                  set({
                    status: statusesFrom(
                      event.target.checked
                        ? [...statuses, status]
                        : statuses.filter((chosen) => chosen !== status),
                    ),
                  })
                }
              />
              {STATUS_LABELS[status]}
            </label>
          ))}
        </div>
      </fieldset>

      <OptionsField
        label="Category"
        plural="categories"
        query={categories}
        ids={filters.categoryId ?? []}
        onChange={(categoryId) => set({ categoryId })}
      />

      <Field label="Priority">
        <select
          value={filters.priority ?? ''}
          onChange={(event) => {
            const priority = event.target.value;
            set({ priority: isPriority(priority) ? priority : undefined });
          }}
        >
          <option value="">All priorities</option>
          {PRIORITIES.map((priority) => (
            <option key={priority} value={priority}>
              {PRIORITY_LABELS[priority]}
            </option>
          ))}
        </select>
      </Field>

      <OptionsField
        label="Department"
        plural="departments"
        query={departments}
        ids={filters.departmentId ?? []}
        onChange={(departmentId) => set({ departmentId })}
      />

      <OptionsField
        label="District"
        plural="districts"
        query={districts}
        ids={filters.district ?? []}
        normalize={namesFrom}
        nameUnknown={(names) => [...names]}
        onChange={(district) => set({ district })}
      />

      <DayField
        label="Reported from"
        day={filters.reportedFrom}
        max={filters.reportedTo}
        onChange={setFirstDay}
      />

      <DayField
        label="Reported to"
        day={filters.reportedTo}
        min={filters.reportedFrom}
        onChange={setLastDay}
      />

      {/* The latest incidents in one click (#177): the days end today, in Málaga. */}
      <fieldset className={styles.shortcuts}>
        <legend className={styles.label}>Reported in</legend>
        <div className={styles.choices}>
          {RANGE_SHORTCUTS.map((shortcut) => {
            const range = shortcutRange(shortcut, cityDay(new Date()));
            const chosen =
              filters.reportedFrom === range.reportedFrom &&
              filters.reportedTo === range.reportedTo;
            return (
              <button
                key={shortcut.label}
                type="button"
                className={styles.shortcut}
                aria-pressed={chosen}
                // A toggle, as `aria-pressed` says: pressing the chosen range removes the days.
                onClick={() =>
                  set(chosen ? { reportedFrom: undefined, reportedTo: undefined } : range)
                }
              >
                {shortcut.label}
              </button>
            );
          })}
        </div>
      </fieldset>

      <Button
        variant="secondary"
        label="Clear filters"
        disabled={!hasFilters(filters)}
        onPress={() => {
          if (onClear) {
            onClear();
          } else {
            onChange({});
          }
          // With nothing left to clear, the next filter to set is the first one (#78, T1).
          firstFilter.current?.focus();
        }}
      />
    </form>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className={styles.field}>
      <span className={styles.label}>{label}</span>
      {children}
    </label>
  );
}

interface DayFieldProps {
  label: string;
  /** The day applied to the list, `YYYY-MM-DD`. */
  day: string | undefined;
  min?: string;
  max?: string;
  /** Receives a real day, or `''` when the field is emptied. */
  onChange: (day: string) => void;
}

/**
 * A day of the range. While a day is typed, the browser reports a complete date as soon as the year
 * has one digit (30/10/2 is `0002-10-30`), and the address drops it. So the field keeps what is
 * typed and applies it only once it is a real day, or empty (#78, T1).
 */
export function DayField({ label, day, min, max, onChange }: DayFieldProps) {
  const applied = day ?? '';
  const [typed, setTyped] = useState(applied);
  const [lastApplied, setLastApplied] = useState(applied);
  // A change from outside (clear, the other end of the range, the address) replaces what is typed.
  if (applied !== lastApplied) {
    setLastApplied(applied);
    setTyped(applied);
  }

  return (
    <Field label={label}>
      <input
        type="date"
        value={typed}
        min={min}
        max={max}
        onChange={(event) => {
          const value = event.target.value;
          setTyped(value);
          if (value !== applied && (value === '' || isDay(value))) {
            onChange(value);
          }
        }}
      />
    </Field>
  );
}

interface Option {
  id: string;
  name: string;
}

interface OptionsFieldProps {
  label: string;
  /** Lower-case plural of the label, for "All categories". */
  plural: string;
  query: UseQueryResult<Option[]>;
  ids: readonly string[];
  /** The chosen values as the address keeps them; the ids of the API by default. */
  normalize?: (ids: readonly string[]) => readonly string[] | undefined;
  /**
   * The labels of the chosen ids that are not among the options; *Unknown category* by default.
   * A district needs no list to be named: its id is its name, as in the map's summary.
   */
  nameUnknown?: (ids: readonly string[], noun: string) => string[];
  onChange: (ids: readonly string[] | undefined) => void;
}

function unknownLabelsOf(ids: readonly string[], noun: string): string[] {
  return unknownNames(ids.length, noun);
}

/**
 * A filter whose options come from the API, several of which can be chosen. Until they arrive, or
 * when they cannot be loaded, the choice is disabled and the rest of the bar keeps working. A
 * chosen id that is not among the options (an inactive category, an old link) stays chosen and
 * visible, so the list never filters by something the user cannot see. Choosing every option is
 * still a filter: the API then leaves out the incidents that have none.
 */
function OptionsField({
  label,
  plural,
  query,
  ids,
  normalize = idsFrom,
  nameUnknown = unknownLabelsOf,
  onChange,
}: OptionsFieldProps) {
  const options = query.data ?? [];
  const noun = label.toLowerCase();
  const unknown = ids.filter((id) => !options.some((option) => option.id === id));
  const unknownLabels = nameUnknown(unknown, noun);
  const choices = [
    ...options.map((option) => ({
      id: option.id,
      label: option.name,
      checked: ids.includes(option.id),
    })),
    ...unknown.map((id, index) => ({ id, label: unknownLabels[index]!, checked: true })),
  ];

  let summary = `All ${plural}`;
  if (ids.length > 1) {
    summary = `${ids.length} ${plural}`;
  } else if (ids.length === 1) {
    summary = query.isSuccess
      ? (choices.find((choice) => choice.checked)?.label ?? '')
      : `Chosen ${noun}`;
  } else if (query.isPending) {
    summary = `Loading ${plural}…`;
  } else if (query.isError) {
    summary = `The ${plural} could not be loaded`;
  }

  return (
    <MultiChoiceField
      label={label}
      summary={summary}
      choices={choices}
      disabled={!query.isSuccess}
      onToggle={(id, checked) =>
        onChange(normalize(checked ? [...ids, id] : ids.filter((chosen) => chosen !== id)))
      }
    />
  );
}
