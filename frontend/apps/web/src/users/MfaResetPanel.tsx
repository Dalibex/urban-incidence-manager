import type { components } from '@urbanpulse/api-client';
import { useId, useRef, useState } from 'react';

import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { FormField } from './FormField';
import {
  canRetry,
  fieldErrorOf,
  OutcomeMessage,
  outcomeOf,
  withoutFieldError,
  type Outcome,
} from './user-outcome';
import { useResetUserMfa } from './user-queries';
import styles from './Users.module.css';

type User = components['schemas']['UserResponse'];

/**
 * Longest reason the API accepts, in characters (`CreateUserMfaResetRequest`). Counted in code
 * points before sending, like the API; the textarea has no `maxLength`, which would cut a pasted
 * reason without saying so.
 */
const REASON_MAX_LENGTH = 500;

interface MfaResetPanelProps {
  user: User;
  /** The row is the account of the signed-in administrator. */
  own: boolean;
}

/** The message of a reason the API would refuse, or `undefined` when it is acceptable. */
function reasonProblem(reason: string): string | undefined {
  if (reason.trim() === '') {
    return 'Enter the reason, for the audit log.';
  }
  if (Array.from(reason).length > REASON_MAX_LENGTH) {
    return `The reason can have at most ${REASON_MAX_LENGTH} characters.`;
  }
  return undefined;
}

/**
 * Removes the second factor of an account whose owner lost the phone (#57, ADR-0021). The reason is
 * required: the audit entry keeps it. The account enrols again at its next sign-in, and its sessions
 * end, so the action asks for a confirmation first.
 */
export function MfaResetPanel({ user, own }: MfaResetPanelProps) {
  const titleId = useId();
  const reset = useResetUserMfa(user.id);
  const sending = useRef(false);
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | undefined>();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [pending, setPending] = useState(false);
  const reasonField = useRef<HTMLTextAreaElement>(null);

  /** Checks the reason, then asks for the confirmation: nothing is sent before it. */
  function requestReset() {
    if (sending.current) {
      return;
    }
    const problem = reasonProblem(reason);
    setReasonError(problem);
    if (problem) {
      reasonField.current?.focus();
      return;
    }
    setOutcome(null);
    setConfirming(true);
  }

  async function send() {
    if (sending.current) {
      return;
    }
    const problem = reasonProblem(reason);
    if (problem) {
      setReasonError(problem);
      reasonField.current?.focus();
      return;
    }
    sending.current = true;
    setPending(true);
    // A failure stays on screen while it is tried again, like the other forms of this screen.
    const retried = canRetry(outcome);
    if (!retried) {
      setOutcome(null);
    }
    try {
      const result = await reset.mutateAsync(reason.trim());
      const answer = outcomeOf(result);
      setOutcome(answer);
      // The *Try again* that had the focus is gone when the answer offers none.
      if (answer.kind === 'invalid' || (retried && !canRetry(answer))) {
        reasonField.current?.focus();
      }
      if (answer.kind === 'saved') {
        setReason('');
      }
    } catch {
      setOutcome({ kind: 'failed' });
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  return (
    <section className={`${styles.form} ${styles.section}`} aria-labelledby={titleId}>
      <h3 id={titleId} className={styles.sectionTitle}>
        Second factor
      </h3>
      <p className={styles.note}>
        For an account whose owner lost the authenticator app, or whose code step is locked after
        too many wrong codes.
      </p>
      <FormField
        id={`${titleId}-reason`}
        label="Reason"
        required
        error={reasonError ?? fieldErrorOf(outcome, 'reason')}
      >
        {(control) => (
          <textarea
            {...control}
            ref={reasonField}
            value={reason}
            rows={3}
            onChange={(event) => {
              const value = event.target.value;
              setReason(value);
              // A message that is showing goes away as soon as the value is fixed; a new one waits
              // for the next press, as in `TextField`. The API's message goes on any edit.
              if (reasonError && !reasonProblem(value)) {
                setReasonError(undefined);
              }
              setOutcome((current) => withoutFieldError(current, 'reason'));
            }}
          />
        )}
      </FormField>
      <div>
        <Button
          variant="destructive"
          label="Reset second factor"
          loading={pending}
          loadingLabel="Resetting…"
          onPress={requestReset}
        />
      </div>
      <OutcomeMessage
        outcome={outcome}
        saved={`Second factor reset. ${user.name} sets it up again at the next sign-in.`}
        failed="The second factor could not be reset."
        onRetry={() => void send()}
        retrying={pending}
      />
      <ConfirmDialog
        open={confirming}
        destructive
        title={`Reset the second factor of ${user.name}?`}
        message={`Their sessions end, and at their next sign-in they set it up again with a new QR code.${own ? ' This is your own account: you will have to sign in again too.' : ''}`}
        confirmLabel="Reset second factor"
        onConfirm={() => {
          setConfirming(false);
          void send();
        }}
        onCancel={() => setConfirming(false)}
      />
    </section>
  );
}
