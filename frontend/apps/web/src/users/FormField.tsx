import type { ReactNode } from 'react';

import { FieldMessage } from './user-outcome';
import styles from './Users.module.css';

/** What a control needs to point at its label's note and error, and to say it is invalid. */
interface ControlProps {
  id: string;
  /** The look of the shared `TextField` control. */
  className: string | undefined;
  'aria-invalid'?: true;
  'aria-required'?: true;
  'aria-describedby'?: string;
}

interface FormFieldProps {
  /** Prefix of the ids of the control and of its messages; unique in the page. */
  id: string;
  label: string;
  /** The field has to be filled: the label shows the mark of the shared `TextField`. */
  required?: boolean;
  /** Help that is always shown, such as the note of why a role cannot change. */
  note?: string;
  /** The message of the field's error, shown under the control. */
  error: string | undefined;
  children: (control: ControlProps) => ReactNode;
}

/**
 * A labelled `<select>` or `<textarea>` that looks like the shared `TextField`, which only renders
 * an `<input>`: the same label, mark, border and messages, with its error and note read by screen
 * readers with the control.
 */
export function FormField({ id, label, required = false, note, error, children }: FormFieldProps) {
  const describedBy =
    [error ? `${id}-error` : undefined, note ? `${id}-note` : undefined]
      .filter(Boolean)
      .join(' ') || undefined;
  return (
    <div className={styles.field}>
      {/* As in TextField, the mark is beside the label, not in it: the name of the field is its label. */}
      <div className={styles.labelRow}>
        <label htmlFor={`${id}-field`} className={styles.label}>
          {label}
        </label>
        {required && (
          <span className={styles.mark} aria-hidden="true">
            *
          </span>
        )}
      </div>
      {children({
        id: `${id}-field`,
        className: styles.control,
        ...(error && { 'aria-invalid': true as const }),
        ...(required && { 'aria-required': true as const }),
        'aria-describedby': describedBy,
      })}
      <FieldMessage id={`${id}-error`} message={error} />
      {note && (
        <p id={`${id}-note`} className={styles.note}>
          {note}
        </p>
      )}
    </div>
  );
}
