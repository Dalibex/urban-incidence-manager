import type { components, FieldError, FormResult } from '@urbanpulse/api-client';
import { useId, useRef, useState, type FormEvent } from 'react';

import { Button } from '../components/Button';
import { FormMessage } from '../components/FormMessage';
import { FORBIDDEN_MESSAGE, TOO_MANY_MESSAGE } from './ActionForm';
import { useAddComment, useReloadIncident } from './incident-queries';
import styles from './IncidentDetail.module.css';
import { characterCount, ReasonField } from './ReasonField';

type Comment = components['schemas']['CommentResponse'];

/**
 * Longest comment the API accepts, in characters (`Comment.MAX_TEXT_LENGTH`). Counted in code
 * points before sending, like the API (see `ReasonField`).
 */
const COMMENT_MAX_LENGTH = 2000;

const MISSING_TEXT = 'Write the comment.';
const TEXT_TOO_LONG = `The comment can have at most ${COMMENT_MAX_LENGTH} characters.`;

type Outcome =
  | { kind: 'added' }
  | { kind: 'notFound' }
  | { kind: 'forbidden' }
  | { kind: 'tooMany' }
  | { kind: 'invalid'; fieldErrors: FieldError[] }
  | { kind: 'unreachable' }
  | { kind: 'failed' };

/**
 * An internal comment for the other staff of the incident (#50), in every status: the API allows
 * it while the user may see the incident. It ignores a second click while sending and keeps the
 * text whatever the answer, so a failed comment can be sent again; only a saved one clears it.
 */
export function CommentPanel({ incidentId }: { incidentId: string }) {
  const titleId = useId();
  const addComment = useAddComment(incidentId);
  const reload = useReloadIncident(incidentId);
  const inFlight = useRef(false);
  const [text, setText] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const textError =
    outcome?.kind === 'invalid'
      ? outcome.fieldErrors.find((error) => error.field === 'text')?.message
      : undefined;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) {
      return;
    }
    if (text.trim() === '') {
      setOutcome({ kind: 'invalid', fieldErrors: [{ field: 'text', message: MISSING_TEXT }] });
      return;
    }
    if (characterCount(text) > COMMENT_MAX_LENGTH) {
      setOutcome({ kind: 'invalid', fieldErrors: [{ field: 'text', message: TEXT_TOO_LONG }] });
      return;
    }
    inFlight.current = true;
    setOutcome(null);
    try {
      const result = await addComment.mutateAsync(text);
      if (result.ok) {
        setText('');
        setOutcome({ kind: 'added' });
      } else {
        setOutcome(outcomeOf(result));
      }
    } catch {
      setOutcome({ kind: 'failed' });
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <form
      className={styles.form}
      aria-labelledby={titleId}
      onSubmit={(event) => void handleSubmit(event)}
      noValidate
    >
      <h3 id={titleId} className={styles.formTitle}>
        Comment
      </h3>
      <p className={styles.fieldNote}>For the staff of this incident. The citizen never sees it.</p>
      <ReasonField
        label="Comment text"
        value={text}
        onChange={(value) => {
          setText(value);
          setOutcome((current) => (current?.kind === 'invalid' ? null : current));
        }}
        maxLength={COMMENT_MAX_LENGTH}
        tooLong={TEXT_TOO_LONG}
        error={textError}
        required
        rows={3}
      />
      <OutcomeMessage outcome={outcome} onReload={() => void reload()} />
      <Button
        type="submit"
        variant="secondary"
        label="Add comment"
        loading={addComment.isPending}
        loadingLabel="Adding…"
      />
    </form>
  );
}

function outcomeOf(result: Extract<FormResult<Comment>, { ok: false }>): Outcome {
  const { failure } = result;
  if (failure.kind === 'network') {
    return { kind: 'unreachable' };
  }
  // A technician gets 404 once the incident is no longer assigned to them (docs/security.md).
  if (failure.status === 404) {
    return { kind: 'notFound' };
  }
  if (failure.status === 403) {
    return { kind: 'forbidden' };
  }
  if (failure.status === 429) {
    return { kind: 'tooMany' };
  }
  if (failure.status === 422 && result.fieldErrors.length > 0) {
    return { kind: 'invalid', fieldErrors: result.fieldErrors };
  }
  return { kind: 'failed' };
}

/** What an outcome says; the invalid text shows its own message above. */
function messageOf(outcome: Outcome): string {
  switch (outcome.kind) {
    case 'added':
      return 'Comment added.';
    case 'notFound':
      return 'You can no longer see this incident. Reload it to check.';
    case 'forbidden':
      return FORBIDDEN_MESSAGE;
    case 'tooMany':
      return TOO_MANY_MESSAGE;
    case 'invalid':
      return 'Check the comment above.';
    case 'unreachable':
      return 'The server cannot be reached. Check your connection and try again.';
    case 'failed':
      return 'The comment could not be saved. Try again in a moment.';
  }
}

/** Kept in the page while empty, so screen readers announce the message when it appears. */
function OutcomeMessage({ outcome, onReload }: { outcome: Outcome | null; onReload: () => void }) {
  return (
    <div className={styles.formMessage}>
      <FormMessage
        message={outcome === null ? null : messageOf(outcome)}
        tone={outcome?.kind === 'added' ? 'success' : 'error'}
      />
      {outcome?.kind === 'notFound' && (
        <Button variant="secondary" label="Reload the incident" onPress={onReload} />
      )}
    </div>
  );
}
