import { useId } from 'react';

import detail from './IncidentDetail.module.css';
import styles from './ReasonField.module.css';

/**
 * The length of a text as the API counts it, in code points, so an emoji is one character. A
 * `maxLength` on the textarea would count UTF-16 units and cut a pasted text without saying so.
 */
export function characterCount(text: string): number {
  return Array.from(text).length;
}

interface ReasonFieldProps {
  /** Always visible; never replaced by a placeholder. */
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** The most characters the API accepts. */
  maxLength: number;
  /** What to say once the text is longer than {@link maxLength}. */
  tooLong: string;
  /** What is wrong, from the form; it wins over {@link tooLong}. */
  error?: string;
  required?: boolean;
  rows?: number;
}

/**
 * A text area with its label, the count of its characters and its error. The shared components have
 * no text area, so this one follows the shared text field: the mark of a required field, and an
 * error line that is always in the page so that it is announced. The count is plain text, read with
 * the field and never announced on each key.
 */
export function ReasonField({
  label,
  value,
  onChange,
  maxLength,
  tooLong,
  error,
  required = false,
  rows = 4,
}: ReasonFieldProps) {
  const id = useId();
  const counterId = `${id}-counter`;
  const errorId = `${id}-error`;
  const count = characterCount(value);
  const over = count > maxLength;
  const message = error ?? (over ? tooLong : undefined);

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
      <textarea
        id={id}
        value={value}
        rows={rows}
        className={styles.input}
        onChange={(event) => onChange(event.target.value)}
        aria-required={required || undefined}
        aria-invalid={message ? true : undefined}
        aria-describedby={[message && errorId, counterId].filter(Boolean).join(' ')}
      />
      {/* The error and the count share the line under the field, so the count stays next to it. */}
      <div className={styles.below}>
        {/* Always in the page: a live region only reads text that is inserted into it. */}
        <p id={errorId} className={styles.error} aria-live="polite">
          {message}
        </p>
        <p id={counterId} className={`${styles.counter} ${over ? styles.over : ''}`}>
          <span aria-hidden="true">
            {count} / {maxLength}
          </span>
          {/* What a screen reader says instead of the slash. */}
          <span className={detail.visuallyHidden}>
            {count} of {maxLength} characters
          </span>
        </p>
      </div>
    </div>
  );
}
