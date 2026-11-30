import type { TextFieldProps } from '@urbanpulse/ui';
import {
  useId,
  useState,
  type ChangeEvent,
  type FocusEvent,
  type InputHTMLAttributes,
  type Ref,
} from 'react';

import styles from './TextField.module.css';

type Props = TextFieldProps &
  Omit<InputHTMLAttributes<HTMLInputElement>, 'required'> & { ref?: Ref<HTMLInputElement> };

/** A text input with its label always visible, its hint and its error, which is announced. */
export function TextField({
  label,
  hint,
  error,
  required,
  validate,
  id,
  onBlur,
  onChange,
  ref,
  'aria-describedby': describedBy,
  'aria-invalid': invalid,
  ...input
}: Props) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const hintId = `${inputId}-hint`;
  const errorId = `${inputId}-error`;
  const [validationMessage, setValidationMessage] = useState<string>();
  const message = error ?? validationMessage;

  function handleBlur(event: FocusEvent<HTMLInputElement>) {
    setValidationMessage(validate?.(event.target.value));
    onBlur?.(event);
  }

  // A message that is showing goes away as soon as it no longer applies (the value is right, or wrong
  // in another way); a new one waits for the blur.
  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    if (validationMessage && validate?.(event.target.value) !== validationMessage) {
      setValidationMessage(undefined);
    }
    onChange?.(event);
  }

  const described = [message && errorId, hint && hintId, describedBy].filter(Boolean).join(' ');

  return (
    <div className={styles.field}>
      {/* The mark is beside the label, not in it, so the name of the field is only its label. */}
      <div className={styles.labelRow}>
        <label htmlFor={inputId} className={styles.label}>
          {label}
        </label>
        {required && (
          <span className={styles.mark} aria-hidden="true">
            *
          </span>
        )}
      </div>
      <input
        {...input}
        ref={ref}
        id={inputId}
        required={required}
        className={styles.input}
        // A form may mark the field invalid for a message it shows elsewhere, such as a refused sign-in.
        aria-invalid={message ? true : invalid}
        aria-describedby={described || undefined}
        onBlur={handleBlur}
        onChange={handleChange}
      />
      {/* Always in the page: a live region only reads text that is inserted into it. */}
      <p id={errorId} className={styles.error} aria-live="polite">
        {message}
      </p>
      {hint && (
        <p id={hintId} className={styles.hint}>
          {hint}
        </p>
      )}
    </div>
  );
}
