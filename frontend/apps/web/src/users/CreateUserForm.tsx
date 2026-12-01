import type { components } from '@urbanpulse/api-client';
import type { Role } from '@urbanpulse/domain';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';

import { Button } from '../components/Button';
import { TextField } from '../components/TextField';
import { ROLE_LABELS } from '../layout/role-labels';
import { FormField } from './FormField';
import { EMAIL_MAX_LENGTH, NAME_MAX_LENGTH, passwordTooLong, STAFF_ROLES } from './user-changes';
import {
  canRetry,
  fieldErrorOf,
  isEmailTaken,
  OutcomeMessage,
  outcomeOf,
  withoutFieldError,
  type Outcome,
} from './user-outcome';
import { useCreateUser } from './user-queries';
import styles from './Users.module.css';

type CreateUserRequest = components['schemas']['CreateUserRequest'];

/** Shortest initial password the API accepts, as in `createRegistration`. */
export const PASSWORD_MIN_LENGTH = 8;

interface CreateUserFormProps {
  onClose: () => void;
  /** Closes the form and shows in the list the accounts with this email. */
  onShowInList: (email: string) => void;
}

/**
 * Creates a staff account (#191). The form keeps what was typed whatever the answer: after a
 * network failure or a `5xx` the administrator sends it again. It says "created" only once the API
 * answered, and a second click while sending creates nothing more (#63, T18 and T19).
 *
 * A failure without an answer may come after the API created the account, so a retry with the same
 * email that the API refuses because the email has an account says that the account may be the
 * one just created, and leads to the list, instead of marking the email as taken (#283 D).
 */
export function CreateUserForm({ onClose, onShowInList }: CreateUserFormProps) {
  const titleId = useId();
  const create = useCreateUser();
  const sending = useRef(false);
  const firstField = useRef<HTMLInputElement>(null);
  const emailField = useRef<HTMLInputElement>(null);
  const passwordField = useRef<HTMLInputElement>(null);
  const roleField = useRef<HTMLSelectElement>(null);
  // `Button` takes no ref, so the focus is found through the element that holds the message.
  const outcomeRegion = useRef<HTMLDivElement>(null);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role | ''>('');
  // A field shows its error on blur only after it was typed in, or after a submit: otherwise leaving
  // an untouched field, for instance to press Close, shows a line that moves the button under the click.
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // The email of the last request whose answer did not arrive, which may have created the account.
  const unansweredEmail = useRef<string | null>(null);
  // The email a retry found taken after such a request.
  const [maybeCreated, setMaybeCreated] = useState<string | null>(null);

  // The form appears on a click, so the keyboard user starts typing in it.
  useEffect(() => {
    firstField.current?.focus();
  }, []);

  async function send() {
    if (sending.current) {
      return;
    }
    const mistakes = mistakesIn(name, email, password, role);
    setTouched(new Set(['name', 'email', 'password']));
    if (mistakes.length > 0) {
      setOutcome({ kind: 'invalid', fieldErrors: mistakes });
      // The keyboard user lands on the first field to fix, as the messages are read in that order.
      focusField(mistakes[0]!.field);
      return;
    }
    const body: CreateUserRequest = {
      name: name.trim(),
      email: email.trim(),
      password,
      role: role as Role,
    };
    sending.current = true;
    setSubmitting(true);
    // A failure stays on screen while it is tried again: its button keeps the focus until the answer.
    const retried = canRetry(outcome);
    if (!retried) {
      setOutcome(null);
    }
    setMaybeCreated(null);
    try {
      const answer = await create.mutateAsync(body);
      if (isEmailTaken(answer) && sameEmail(unansweredEmail.current, body.email)) {
        setOutcome(null);
        setMaybeCreated(body.email);
        // *Try again* goes away with this answer: the focus moves to the action that replaces it.
        requestAnimationFrame(() => outcomeRegion.current?.querySelector('button')?.focus());
        return;
      }
      const result = outcomeOf(answer);
      unansweredEmail.current = canRetry(result) ? body.email : null;
      setOutcome(result);
      if (result.kind === 'saved') {
        setName('');
        setEmail('');
        setPassword('');
        setRole('');
        setTouched(new Set());
        firstField.current?.focus();
      } else if (retried && !canRetry(result)) {
        // The button that had the focus is gone: the keyboard user lands on what to fix.
        focusField(result.kind === 'invalid' ? result.fieldErrors[0]?.field : undefined);
      }
    } catch {
      unansweredEmail.current = body.email;
      setOutcome({ kind: 'failed' });
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  }

  function focusField(field: string | undefined) {
    const fields: Record<string, { current: HTMLElement | null }> = {
      name: firstField,
      email: emailField,
      password: passwordField,
      role: roleField,
    };
    (field === undefined ? firstField : (fields[field] ?? firstField)).current?.focus();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send();
  }

  const error = (field: string) => fieldErrorOf(outcome, field);
  // A message of the last submit goes away as soon as its field is edited.
  const clearError = (field: string) => {
    setTouched((current) => (current.has(field) ? current : new Set(current).add(field)));
    setOutcome((current) => withoutFieldError(current, field));
  };

  return (
    <form
      className={`${styles.form} ${styles.panel}`}
      aria-labelledby={titleId}
      onSubmit={handleSubmit}
      noValidate
    >
      <h2 id={titleId} className={styles.formTitle}>
        New staff account
      </h2>
      <p className={styles.note}>
        The person must choose their own password the first time they sign in.
      </p>
      <div className={styles.fields}>
        <TextField
          ref={firstField}
          label="Name"
          required
          type="text"
          value={name}
          maxLength={NAME_MAX_LENGTH}
          readOnly={submitting}
          autoComplete="off"
          error={error('name')}
          validate={touched.has('name') ? nameMistake : undefined}
          onChange={(event) => {
            setName(event.target.value);
            clearError('name');
          }}
        />
        <TextField
          ref={emailField}
          label="Email"
          required
          type="email"
          value={email}
          maxLength={EMAIL_MAX_LENGTH}
          readOnly={submitting}
          autoComplete="off"
          error={error('email')}
          validate={touched.has('email') ? emailMistake : undefined}
          onChange={(event) => {
            setEmail(event.target.value);
            clearError('email');
          }}
        />
        <TextField
          ref={passwordField}
          label="Initial password"
          required
          hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}
          type="password"
          value={password}
          readOnly={submitting}
          autoComplete="new-password"
          error={error('password')}
          validate={touched.has('password') ? passwordMistake : undefined}
          onChange={(event) => {
            setPassword(event.target.value);
            clearError('password');
          }}
        />
        <FormField id={`${titleId}-role`} label="Role" required error={error('role')}>
          {(control) => (
            <select
              {...control}
              ref={roleField}
              value={role}
              disabled={submitting}
              onChange={(event) => {
                setRole(event.target.value as Role | '');
                clearError('role');
              }}
            >
              <option value="">Choose a role</option>
              {STAFF_ROLES.map((value) => (
                <option key={value} value={value}>
                  {ROLE_LABELS[value]}
                </option>
              ))}
            </select>
          )}
        </FormField>
      </div>
      <div ref={outcomeRegion}>
        <OutcomeMessage
          outcome={outcome}
          saved="Account created. Share the initial password with the person in a safe way."
          failed="The account could not be created."
          onRetry={() => void send()}
          retrying={submitting}
          notice={maybeCreated === null ? undefined : MAYBE_CREATED}
          noticeTone="error"
          noticeAction={
            maybeCreated === null ? undefined : (
              <Button
                variant="secondary"
                label="Show it in the list"
                onPress={() => onShowInList(maybeCreated)}
              />
            )
          }
        />
      </div>
      <div className={styles.buttons}>
        <Button
          type="submit"
          label="Create account"
          loading={submitting}
          loadingLabel="Creating…"
        />
        <Button variant="secondary" label="Close" onPress={onClose} />
      </div>
    </form>
  );
}

const MAYBE_CREATED =
  'This email already has an account, which your earlier attempt may have created before its answer was lost. Check it in the list before creating another account.';

/** Whether two emails are the same address; the case of the letters does not tell them apart. */
function sameEmail(first: string | null, second: string): boolean {
  return first !== null && first.toLowerCase() === second.toLowerCase();
}

// What is wrong with each field before sending, so an empty field does not cost a request. The
// fields check it when they lose the focus, and the submit checks all of them again.
const nameMistake = (name: string) => (name.trim() === '' ? 'Enter the name.' : undefined);

const emailMistake = (email: string) => (email.trim() === '' ? 'Enter the email.' : undefined);

// An empty field says what to do, as Name and Email do: the rule is already in the hint below it.
function passwordMistake(password: string): string | undefined {
  if (password === '') {
    return 'Enter the initial password.';
  }
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `The password needs at least ${PASSWORD_MIN_LENGTH} characters.`;
  }
  return passwordTooLong(password) ? 'The password is too long. Use a shorter one.' : undefined;
}

const roleMistake = (role: Role | '') => (role === '' ? 'Choose a role.' : undefined);

function mistakesIn(name: string, email: string, password: string, role: Role | '') {
  const checks = [
    { field: 'name', message: nameMistake(name) },
    { field: 'email', message: emailMistake(email) },
    { field: 'password', message: passwordMistake(password) },
    { field: 'role', message: roleMistake(role) },
  ];
  return checks.flatMap(({ field, message }) => (message ? [{ field, message }] : []));
}
