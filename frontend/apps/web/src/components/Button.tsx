import type { ButtonProps } from '@urbanpulse/ui';
import { useId } from 'react';

import styles from './Button.module.css';

/**
 * The button of the web app. Never the native `disabled`: a browser moves the focus of a disabled
 * button to the page, so a button that is busy or unavailable says so with `aria-disabled` and
 * ignores the press. The accessible name stays the label in every state.
 */
export function Button({
  label,
  onPress,
  variant = 'primary',
  loading = false,
  loadingLabel,
  disabled = false,
  disabledReason,
  type = 'button',
}: ButtonProps & { type?: 'button' | 'submit' }) {
  const reasonId = useId();
  const inactive = loading || disabled;
  const reason = disabled && disabledReason ? disabledReason : undefined;
  const showsLoadingLabel = loading && loadingLabel !== undefined;

  return (
    <span className={styles.wrapper}>
      <button
        type={type}
        className={`${styles.button} ${styles[variant]} ${disabled ? styles.unavailable : ''}`}
        aria-label={showsLoadingLabel ? label : undefined}
        aria-busy={loading || undefined}
        aria-disabled={inactive || undefined}
        aria-describedby={reason === undefined ? undefined : reasonId}
        onClick={(event) => {
          if (inactive) {
            // A submit button would otherwise still submit its form.
            event.preventDefault();
            return;
          }
          onPress?.();
        }}
      >
        {loadingLabel === undefined ? (
          label
        ) : (
          // Both labels share one grid cell, so the button keeps the size of the longer one.
          <>
            <span
              className={showsLoadingLabel ? styles.sizer : styles.shown}
              aria-hidden={showsLoadingLabel || undefined}
            >
              {label}
            </span>
            <span
              className={showsLoadingLabel ? styles.shown : styles.sizer}
              aria-hidden={!showsLoadingLabel || undefined}
            >
              {loadingLabel}
            </span>
          </>
        )}
      </button>
      {reason !== undefined && (
        <small id={reasonId} className={styles.reason}>
          {reason}
        </small>
      )}
    </span>
  );
}
