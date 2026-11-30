import { useId, type ReactNode } from 'react';

import styles from './IncidentDetail.module.css';

interface SelectFieldProps {
  /** Always visible. */
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** What is wrong, shown under the field and announced. */
  error?: string;
  /** Said under the field, after the error: why a list is empty or could not be loaded. */
  note?: string;
  required?: boolean;
  /** The `<option>` elements. */
  children: ReactNode;
}

/**
 * A native `<select>` laid out like the shared text field: the label, the mark of a required field
 * and an error line that is always in the page, so it is announced. The shared components have no
 * select, and a native one keeps the keyboard and the lists of every browser.
 */
export function SelectField({
  label,
  value,
  onChange,
  error,
  note,
  required = false,
  children,
}: SelectFieldProps) {
  const id = useId();
  const errorId = `${id}-error`;
  const noteId = `${id}-note`;
  const described = [error && errorId, note && noteId].filter(Boolean).join(' ');

  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {label}
        {required && (
          <span className={styles.mark} aria-hidden="true">
            *
          </span>
        )}
      </label>
      <select
        id={id}
        value={value}
        className={styles.select}
        onChange={(event) => onChange(event.target.value)}
        aria-required={required || undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={described || undefined}
      >
        {children}
      </select>
      {/* Always in the page: a live region only reads text that is inserted into it. */}
      <p id={errorId} className={styles.fieldError} aria-live="polite">
        {error}
      </p>
      {note && (
        <p id={noteId} className={styles.fieldNote}>
          {note}
        </p>
      )}
    </div>
  );
}
