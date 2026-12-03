import type { components, FieldError, FormResult } from '@urbanpulse/api-client';
import type { ButtonVariant } from '@urbanpulse/ui';
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';

import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { FormMessage } from '../components/FormMessage';
import { useReloadIncident } from './incident-queries';
import styles from './IncidentDetail.module.css';
import { characterCount, ReasonField } from './ReasonField';

type Incident = components['schemas']['IncidentResponse'];

/**
 * Longest reason the API accepts, in characters (`IncidentReasonRequest`). Counted in code points
 * before sending, like the API (see `ReasonField`).
 */
const NOTES_MAX_LENGTH = 2000;
const NOTES_TOO_LONG = `The reason can have at most ${NOTES_MAX_LENGTH} characters.`;

/** What a `403` and a `429` say in every panel of the detail that sends a change. */
export const FORBIDDEN_MESSAGE = 'You cannot make this change on this incident.';
export const TOO_MANY_MESSAGE = 'Too many changes in a short time. Wait a minute and try again.';

/** An action the API accepted: the message to announce, and the status the incident left. */
export interface ActionDone {
  message: string;
  from: Incident['status'];
}

/** How a panel tells the parent about its action, which outlives the panel's form. */
export interface ActionCallbacks {
  /** Called when the action is sent, so the message of an earlier one goes away. */
  onSending: () => void;
  /** Called once the API accepted the change. */
  onDone: (done: ActionDone) => void;
}

/**
 * A field of a form whose incident was read again after a `409`: what the operator changed from
 * the incident the form started from stays, and a field they left as it was shows the incident as
 * it is now, so the next save never sends back a value someone else changed meanwhile.
 */
export function keepChanged<T>(value: T, before: T, now: T): T {
  return value === before ? now : value;
}

/** What every lifecycle panel receives: the incident, to send its `version` back. */
export interface PanelProps extends ActionCallbacks {
  incident: Incident;
}

/** What the API answered to a lifecycle action, as the form shows it. */
export type Outcome =
  | { kind: 'changed' }
  | { kind: 'notAllowed' }
  | { kind: 'notFound' }
  | { kind: 'forbidden' }
  | { kind: 'tooMany' }
  | { kind: 'invalid'; fieldErrors: FieldError[] }
  | { kind: 'unreachable' }
  | { kind: 'failed' };

/** The question an action that cannot be undone, or is hard to, asks before it is sent. */
export interface ActionConfirmation {
  title: string;
  message: string;
  /** The same verb as the submit button. */
  confirmLabel: string;
  destructive: boolean;
}

interface ActionFormProps extends ActionCallbacks {
  incident: Incident;
  title: string;
  lead: string;
  submitLabel: string;
  /** What the submit button says while the action is sent, as in *Rejecting…*. */
  sendingLabel: string;
  /** `primary` is the action that moves the status forward, `destructive` the one that rejects, `secondary` the rest. */
  variant: Extract<ButtonVariant, 'primary' | 'secondary' | 'destructive'>;
  done: string;
  /** What a `404` means for this role, followed by the reload button. */
  notFound: string;
  /**
   * Fields of the action other than the notes, shown before them, such as the incident a merge
   * joins. `errorOf` gives what the API said of one of them after a `422`.
   */
  fields?: (errorOf: (field: string) => string | undefined) => ReactNode;
  /** Required notes, sent as `reason`; without it the action sends only the `version`. */
  notes?: { label: string; missing: string };
  /**
   * Asks first, in a dialog: submitting checks the fields and opens it, *Confirm* sends the
   * action, and cancelling sends nothing and leaves the form, and the notice it shows, as it was.
   */
  confirm?: ActionConfirmation;
  /**
   * Why the action cannot be sent yet; while set, it is shown, describes the button and marks it
   * unavailable.
   */
  blocked?: string;
  sending: boolean;
  send: (version: number, notes: string) => Promise<FormResult<Incident>>;
}

/**
 * One lifecycle action, of the technician or of the operator. It sends the `version` of the
 * incident it shows and ignores a second click while sending. The notes stay after a failure and
 * are emptied after a success. Most successes change the status, so this form gives way to the next
 * one and the parent announces `done` and moves the focus; an information request keeps the
 * status, so its empty form stays for the next one.
 */
export function ActionForm({
  incident,
  title,
  lead,
  submitLabel,
  sendingLabel,
  variant,
  done,
  notFound,
  fields,
  notes,
  confirm,
  blocked,
  sending,
  send,
  onSending,
  onDone,
}: ActionFormProps) {
  const titleId = useId();
  const reload = useReloadIncident(incident.id);
  const inFlight = useRef(false);
  const [text, setText] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [asking, setAsking] = useState(false);
  const errorOf = (field: string) =>
    outcome?.kind === 'invalid'
      ? outcome.fieldErrors.find((error) => error.field === field)?.message
      : undefined;
  const notesError = errorOf('reason');

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || blocked !== undefined) {
      return;
    }
    if (notes && text.trim() === '') {
      setOutcome({ kind: 'invalid', fieldErrors: [{ field: 'reason', message: notes.missing }] });
      return;
    }
    if (notes && characterCount(text) > NOTES_MAX_LENGTH) {
      setOutcome({ kind: 'invalid', fieldErrors: [{ field: 'reason', message: NOTES_TOO_LONG }] });
      return;
    }
    if (confirm) {
      // The notice of an earlier answer stays until the action is really sent.
      setAsking(true);
      return;
    }
    void run();
  }

  async function run() {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    setOutcome(null);
    onSending();
    try {
      const result = await send(incident.version ?? 0, text);
      if (result.ok) {
        // An action that keeps the status, such as an information request, leaves this form on
        // the page: empty it for the next one.
        setText('');
        onDone({ message: done, from: incident.status });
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
    <form className={styles.form} aria-labelledby={titleId} onSubmit={handleSubmit} noValidate>
      <h3 id={titleId} className={styles.formTitle}>
        {title}
      </h3>
      <p className={styles.fieldNote}>{lead}</p>
      {fields?.(errorOf)}
      {notes && (
        <ReasonField
          label={notes.label}
          value={text}
          onChange={(value) => {
            setText(value);
            // What the form said was wrong goes away as soon as the text changes.
            setOutcome((current) => (current?.kind === 'invalid' ? null : current));
          }}
          maxLength={NOTES_MAX_LENGTH}
          tooLong={NOTES_TOO_LONG}
          error={notesError}
          required
        />
      )}
      <OutcomeMessage outcome={outcome} notFound={notFound} onReload={() => void reload()} />
      {/* A blocked action stays reachable with Tab and says why, which `disabled` would hide. */}
      <Button
        type="submit"
        variant={variant}
        label={submitLabel}
        loading={sending}
        loadingLabel={sendingLabel}
        disabled={blocked !== undefined}
        disabledReason={blocked}
      />
      {confirm && (
        <ConfirmDialog
          open={asking}
          title={confirm.title}
          message={confirm.message}
          confirmLabel={confirm.confirmLabel}
          destructive={confirm.destructive}
          onConfirm={() => {
            setAsking(false);
            void run();
          }}
          onCancel={() => setAsking(false)}
        />
      )}
    </form>
  );
}

/** The outcome of an answer the API did not accept. */
export function outcomeOf(result: Extract<FormResult<Incident>, { ok: false }>): Outcome {
  const { failure } = result;
  if (failure.kind === 'network') {
    return { kind: 'unreachable' };
  }
  if (failure.code === 'CONCURRENT_MODIFICATION') {
    return { kind: 'changed' };
  }
  if (failure.code === 'INVALID_TRANSITION') {
    return { kind: 'notAllowed' };
  }
  // What a 404 means depends on the role, so the panel gives its message (`notFound`).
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

const RELOAD_MESSAGES = {
  changed: 'The incident changed since you opened it. Reload it and check it before trying again.',
  notAllowed: 'This incident no longer allows this action. Reload it to see its status.',
} as const;

export interface OutcomeMessageProps {
  outcome: Outcome | null;
  notFound: string;
  onReload: () => void;
}

/** What an outcome says. The form shows the invalid fields itself, so it only points to them. */
function messageOf(outcome: Outcome, notFound: string): string {
  switch (outcome.kind) {
    case 'changed':
    case 'notAllowed':
      return RELOAD_MESSAGES[outcome.kind];
    case 'notFound':
      return notFound;
    case 'forbidden':
      return FORBIDDEN_MESSAGE;
    case 'tooMany':
      return TOO_MANY_MESSAGE;
    case 'invalid':
      return 'Check the fields marked above.';
    case 'unreachable':
      return 'The server cannot be reached. Check your connection and try again.';
    case 'failed':
      return 'The change could not be saved. Try again in a moment.';
  }
}

/**
 * The answer of an action next to its button: a reload after a `409` or a `404`, and an error with
 * the form kept for a retry otherwise. It stays in the page while empty, so the message is
 * announced when it appears. The assignment form shows it too.
 */
export function OutcomeMessage({ outcome, notFound, onReload }: OutcomeMessageProps) {
  const needsReload =
    outcome?.kind === 'changed' || outcome?.kind === 'notAllowed' || outcome?.kind === 'notFound';
  return (
    <div className={styles.formMessage}>
      <FormMessage message={outcome === null ? null : messageOf(outcome, notFound)} />
      {needsReload && <Button variant="secondary" label="Reload the incident" onPress={onReload} />}
    </div>
  );
}
