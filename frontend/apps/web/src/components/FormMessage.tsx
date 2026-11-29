import type { FormMessageProps } from '@urbanpulse/ui';

import styles from './FormMessage.module.css';

const TONE_PREFIX = { error: 'Error', info: 'Note', success: 'Done' } as const;

/**
 * The result of an action or what stops a form. The tone is a word first and a color second. The
 * polite region is always in the page: one that mounts already filled is often not announced.
 */
export function FormMessage({ message, tone = 'error' }: FormMessageProps) {
  return (
    <p role="status" className={`${styles.message} ${message ? styles[tone] : ''}`}>
      {message && (
        <>
          <strong className={styles.prefix}>{TONE_PREFIX[tone]}:</strong> {message}
        </>
      )}
    </p>
  );
}
