import type { ApiResult, FieldError, FormResult } from '@urbanpulse/api-client';
import type { ReactNode } from 'react';

import { Button } from '../components/Button';
import { FormMessage } from '../components/FormMessage';
import styles from './Users.module.css';

/** What a form of this screen shows after its request, as the classification panel does. */
export type Outcome =
  | { kind: 'saved' }
  | { kind: 'invalid'; fieldErrors: FieldError[] }
  | { kind: 'missing' }
  | { kind: 'forbidden' }
  | { kind: 'unreachable' }
  | { kind: 'failed' };

/** Whether the same request may work if it is sent again: the form offers *Try again* only then. */
export function canRetry(outcome: Outcome | null): boolean {
  return outcome?.kind === 'unreachable' || outcome?.kind === 'failed';
}

export const EMAIL_TAKEN = 'An account with this email already exists.';

/** Whether the API refused the request because another account has the email. */
export function isEmailTaken(result: FormResult<unknown> | ApiResult<unknown>): boolean {
  return (
    !result.ok &&
    result.failure.kind === 'problem' &&
    result.failure.status === 409 &&
    result.failure.code === 'EMAIL_ALREADY_EXISTS'
  );
}

/** `fieldErrors` only come with a `FormResult`; an `ApiResult` has none, such as a reset. */
export function outcomeOf(result: FormResult<unknown> | ApiResult<unknown>): Outcome {
  if (result.ok) {
    return { kind: 'saved' };
  }
  const { failure } = result;
  if (failure.kind === 'network') {
    return { kind: 'unreachable' };
  }
  const fieldErrors = 'fieldErrors' in result ? result.fieldErrors : [];
  if (isEmailTaken(result)) {
    return { kind: 'invalid', fieldErrors: [{ field: 'email', message: EMAIL_TAKEN }] };
  }
  if (failure.status === 403) {
    return { kind: 'forbidden' };
  }
  if (failure.status === 404) {
    return { kind: 'missing' };
  }
  if (failure.status === 422 && fieldErrors.length > 0) {
    return { kind: 'invalid', fieldErrors };
  }
  return { kind: 'failed' };
}

/** The message of the first error of `field`, if the outcome has one. */
export function fieldErrorOf(outcome: Outcome | null, field: string): string | undefined {
  return outcome?.kind === 'invalid'
    ? outcome.fieldErrors.find((error) => error.field === field)?.message
    : undefined;
}

/**
 * The outcome without the error of `field`, once the administrator edits it: the message goes away
 * as soon as the value changes, and the field checks it again when it loses the focus. An outcome
 * left without field errors is dropped, so its "check the fields above" does not outlive them.
 */
export function withoutFieldError(outcome: Outcome | null, field: string): Outcome | null {
  if (outcome?.kind !== 'invalid' || !outcome.fieldErrors.some((error) => error.field === field)) {
    return outcome;
  }
  const fieldErrors = outcome.fieldErrors.filter((error) => error.field !== field);
  return fieldErrors.length > 0 ? { kind: 'invalid', fieldErrors } : null;
}

/** The error of a field. It stays in the page while empty: a live region reads what is inserted. */
export function FieldMessage({ id, message }: { id: string; message: string | undefined }) {
  return (
    <p id={id} className={styles.fieldError} aria-live="polite">
      {message}
    </p>
  );
}

interface OutcomeMessageProps {
  outcome: Outcome | null;
  /** Said once the API answered a success, as in "Account created." */
  saved: string;
  /** Said when the API failed, as in "The account could not be created." */
  failed: string;
  /** Said for a `422`; by default it points at the fields marked above the message. */
  invalid?: string;
  /** Sends the same request again; the form keeps what was typed. */
  onRetry: () => void;
  /** The request sent by *Try again* is on its way: the alert stays until its answer arrives. */
  retrying?: boolean;
  /** Shown, as a note, while there is no outcome: one message region, so no extra gap in the form. */
  notice?: string;
  /** How the notice reads: `info` by default; `error` for a warning the administrator must act on. */
  noticeTone?: 'info' | 'error';
  /** The action of the notice, in the place of *Try again*, which belongs to a failure. */
  noticeAction?: ReactNode;
}

export function OutcomeMessage({
  outcome,
  saved,
  failed,
  invalid,
  onRetry,
  retrying = false,
  notice,
  noticeTone = 'info',
  noticeAction,
}: OutcomeMessageProps) {
  const retryable = canRetry(outcome);
  return (
    <div className={styles.outcome}>
      {/* The message is always in the page, even when empty, so its announcement is read. */}
      <FormMessage
        message={outcome === null ? (notice ?? '') : messageOf(outcome, saved, failed, invalid)}
        tone={outcome === null ? noticeTone : outcome.kind === 'saved' ? 'success' : 'error'}
      />
      {outcome === null && noticeAction}
      {retryable && (
        <Button
          variant="secondary"
          label="Try again"
          loading={retrying}
          loadingLabel="Trying again…"
          onPress={onRetry}
        />
      )}
    </div>
  );
}

function messageOf(
  outcome: Outcome,
  saved: string,
  failed: string,
  invalid: string | undefined,
): string {
  switch (outcome.kind) {
    case 'saved':
      return saved;
    case 'invalid':
      return invalid ?? 'Check the fields marked above.';
    case 'missing':
      return 'This account no longer exists. Close this panel and check the list.';
    case 'forbidden':
      return 'You are no longer allowed to manage users. Sign in again to refresh your access.';
    case 'unreachable':
      return 'The server cannot be reached. Check your connection and try again.';
    case 'failed':
      return `${failed} Try again in a moment.`;
  }
}
