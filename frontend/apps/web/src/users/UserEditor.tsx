import type { components } from '@urbanpulse/api-client';
import type { Role } from '@urbanpulse/domain';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';

import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { TextField } from '../components/TextField';
import { ROLE_LABELS } from '../layout/role-labels';
import { FormField } from './FormField';
import { MfaResetPanel } from './MfaResetPanel';
import { changesOf, NAME_MAX_LENGTH, STAFF_ROLES } from './user-changes';
import {
  canRetry,
  fieldErrorOf,
  OutcomeMessage,
  outcomeOf,
  withoutFieldError,
  type Outcome,
} from './user-outcome';
import { useUpdateUser } from './user-queries';
import styles from './Users.module.css';

type User = components['schemas']['UserResponse'];

interface UserEditorProps {
  user: User;
  /** The row is the account of the signed-in administrator. */
  own: boolean;
  /** *Save changes* is the primary action of the view; it is not while another form is open. */
  savePrimary: boolean;
  /** The API answered a change: the list behind this panel is out of date until it reloads. */
  onSaved: () => void;
  onClose: () => void;
}

/**
 * Renames an account, changes its role and deactivates or reactivates it (#191). Changing a role and
 * deactivating ask for a confirmation first (#385); renaming and reactivating do not. Each request
 * carries only what the administrator changed compared with the account as this panel last knew it
 * (as loaded, then as the API answered), so it cannot undo a change another administrator made
 * meanwhile. The panel offers only what the API accepts: the own role and account, and the role of a
 * citizen, are shown but disabled; the API checks them again.
 */
export function UserEditor({ user, own, savePrimary, onSaved, onClose }: UserEditorProps) {
  const titleId = useId();
  const update = useUpdateUser(user.id);
  const sending = useRef(false);
  const firstField = useRef<HTMLInputElement>(null);

  const [known, setKnown] = useState(user);
  const [name, setName] = useState(user.name);
  const [role, setRole] = useState<Role>(user.role);
  const [detailsOutcome, setDetailsOutcome] = useState<Outcome | null>(null);
  const [statusOutcome, setStatusOutcome] = useState<Outcome | null>(null);
  const [confirmingRole, setConfirmingRole] = useState(false);
  const [confirmingDeactivation, setConfirmingDeactivation] = useState(false);
  // The name shows its error on blur only after it was typed in, or after a save was tried: leaving
  // it untouched, for instance to press Close, must not show a line that moves the button.
  const [nameTouched, setNameTouched] = useState(false);
  const [nothingToSave, setNothingToSave] = useState(false);
  // While one request runs, the buttons of the other are unavailable and say why (DESIGN.md): the line
  // appears and goes with the request.
  const [pending, setPending] = useState<'details' | 'status' | null>(null);
  // `Button` takes no ref, so the focus is found through the element that holds it.
  const statusAction = useRef<HTMLDivElement>(null);
  // The role the administrator last confirmed: a retry of that request does not ask again.
  const confirmedRole = useRef<Role | null>(null);

  useEffect(() => {
    firstField.current?.focus();
  }, []);

  const body = changesOf(known, name, role);
  const citizen = known.role === 'CITIZEN';

  /** Sends `request` once at a time and returns the API's answer, or `null` if one is in flight. */
  async function send(
    request: Parameters<typeof update.mutateAsync>[0],
    kind: 'details' | 'status',
  ) {
    if (sending.current) {
      return null;
    }
    sending.current = true;
    setPending(kind);
    try {
      const result = await update.mutateAsync(request);
      if (result.ok) {
        adopt(result.data);
        onSaved();
      }
      return outcomeOf(result);
    } catch {
      return { kind: 'failed' } satisfies Outcome;
    } finally {
      sending.current = false;
      setPending(null);
    }
  }

  /**
   * Takes the API's answer as the account as it is now. What the administrator left untouched
   * follows the answer, so a change another administrator made meanwhile is not taken for one of
   * theirs and sent back; what they are typing stays.
   */
  function adopt(fresh: User) {
    setName((current) => (current.trim() === known.name ? fresh.name : current));
    setRole((current) => (current === known.role ? fresh.role : current));
    setKnown(fresh);
  }

  /** Asks before a role change, the only change of the form that needs it; the rest saves at once. */
  function requestSave() {
    if (sending.current) {
      return;
    }
    if (body === null) {
      setNothingToSave(true);
      setDetailsOutcome(null);
      return;
    }
    if (body.name === '') {
      setNameTouched(true);
      setDetailsOutcome({
        kind: 'invalid',
        fieldErrors: [{ field: 'name', message: 'Enter the name.' }],
      });
      firstField.current?.focus();
      return;
    }
    if (body.role !== undefined) {
      setConfirmingRole(true);
      return;
    }
    void saveDetails();
  }

  /** *Try again* sends what was confirmed; a role the administrator changed since is asked again. */
  function retrySave() {
    if (body?.role !== undefined && body.role !== confirmedRole.current) {
      requestSave();
    } else {
      void saveDetails();
    }
  }

  async function saveDetails() {
    if (body === null) {
      return;
    }
    // A failure stays on screen while it is tried again: its button keeps the focus until the answer.
    const retried = canRetry(detailsOutcome);
    if (!retried) {
      setDetailsOutcome(null);
    }
    setNothingToSave(false);
    setStatusOutcome(null);
    const outcome = await send(body, 'details');
    if (outcome) {
      setDetailsOutcome(outcome);
      // The retry button that had the focus is gone when the answer offers no *Try again*.
      if (retried && !canRetry(outcome)) {
        firstField.current?.focus();
      }
    }
  }

  async function changeStatus(enabled: boolean) {
    if (sending.current) {
      return;
    }
    if (!canRetry(statusOutcome)) {
      setStatusOutcome(null);
    }
    setDetailsOutcome(null);
    const outcome = await send({ enabled }, 'status');
    if (outcome) {
      setStatusOutcome(outcome);
      // The button that was pressed changed into its opposite: keep the focus on the one in its place.
      requestAnimationFrame(() => statusAction.current?.querySelector('button')?.focus());
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    requestSave();
  }

  const error = (field: string) => fieldErrorOf(detailsOutcome, field);
  // A message of the last save goes away as soon as its field is edited.
  const clearError = (field: string) =>
    setDetailsOutcome((current) => withoutFieldError(current, field));
  const roleLocked = own || citizen;
  const nothingToSaveMessage = roleLocked
    ? 'Nothing to save. Change the name first.'
    : 'Nothing to save. Change the name or the role first.';
  const roleNote = own
    ? 'You cannot change your own role.'
    : citizen
      ? 'A citizen account keeps its role.'
      : undefined;

  return (
    <div className={styles.editor}>
      <form onSubmit={handleSubmit} aria-labelledby={titleId} noValidate className={styles.form}>
        <h2 id={titleId} className={styles.formTitle}>
          Edit {known.name}
        </h2>
        <div className={styles.fields}>
          <TextField
            ref={firstField}
            label="Name"
            required
            type="text"
            value={name}
            maxLength={NAME_MAX_LENGTH}
            autoComplete="off"
            error={error('name')}
            validate={
              nameTouched
                ? (value) => (value.trim() === '' ? 'Enter the name.' : undefined)
                : undefined
            }
            onChange={(event) => {
              setName(event.target.value);
              setNothingToSave(false);
              setNameTouched(true);
              clearError('name');
            }}
          />
          <FormField id={`${titleId}-role`} label="Role" note={roleNote} error={error('role')}>
            {(control) => (
              <select
                {...control}
                value={role}
                disabled={roleLocked}
                onChange={(event) => {
                  setRole(event.target.value as Role);
                  setNothingToSave(false);
                  clearError('role');
                }}
              >
                {(citizen ? [known.role] : STAFF_ROLES).map((value) => (
                  <option key={value} value={value}>
                    {ROLE_LABELS[value]}
                  </option>
                ))}
              </select>
            )}
          </FormField>
        </div>
        <OutcomeMessage
          outcome={detailsOutcome}
          saved="Changes saved."
          failed="The changes could not be saved."
          onRetry={retrySave}
          retrying={pending === 'details'}
          notice={nothingToSave ? nothingToSaveMessage : undefined}
        />
        <div className={styles.buttons}>
          <Button
            type="submit"
            variant={savePrimary ? 'primary' : 'secondary'}
            label="Save changes"
            loading={pending === 'details'}
            loadingLabel="Saving…"
            disabled={pending === 'status'}
            disabledReason={
              known.enabled
                ? 'Wait until the account is deactivated.'
                : 'Wait until the account is reactivated.'
            }
          />
          <Button variant="secondary" label="Close" onPress={onClose} />
        </div>
      </form>

      <section
        className={`${styles.form} ${styles.section}`}
        aria-label={`Access of ${known.name}`}
      >
        <h3 className={styles.sectionTitle}>Access</h3>
        {!known.enabled && (
          <p className={styles.note}>This account is deactivated and cannot sign in.</p>
        )}
        <div ref={statusAction}>
          {known.enabled ? (
            <Button
              variant="secondary"
              label="Deactivate account"
              loading={pending === 'status'}
              loadingLabel="Deactivating…"
              disabled={own || pending === 'details'}
              disabledReason={
                own
                  ? 'You cannot deactivate your own account.'
                  : 'Wait until the changes are saved.'
              }
              onPress={() => setConfirmingDeactivation(true)}
            />
          ) : (
            <Button
              variant="secondary"
              label="Reactivate account"
              loading={pending === 'status'}
              loadingLabel="Reactivating…"
              disabled={pending === 'details'}
              disabledReason="Wait until the changes are saved."
              onPress={() => void changeStatus(true)}
            />
          )}
        </div>
        <OutcomeMessage
          outcome={statusOutcome}
          saved={known.enabled ? 'Account reactivated.' : 'Account deactivated.'}
          failed="The account could not be changed."
          invalid={
            statusOutcome?.kind === 'invalid'
              ? (statusOutcome.fieldErrors[0]?.message ?? undefined)
              : undefined
          }
          onRetry={() => void changeStatus(!known.enabled)}
          retrying={pending === 'status'}
        />
      </section>

      {!citizen && <MfaResetPanel user={known} own={own} />}

      <ConfirmDialog
        open={confirmingRole}
        title={`Change the role of ${known.name}?`}
        message={`${known.name} becomes ${ROLE_LABELS[role]} and stops being ${ROLE_LABELS[known.role]}. The new access reaches them within about 15 minutes, when their session refreshes. You can change it back at any time.${body?.name === undefined ? '' : ' The new name is saved too.'}`}
        confirmLabel="Change role"
        onConfirm={() => {
          confirmedRole.current = role;
          setConfirmingRole(false);
          void saveDetails();
        }}
        onCancel={() => setConfirmingRole(false)}
      />
      <ConfirmDialog
        open={confirmingDeactivation}
        destructive
        title={`Deactivate ${known.name}?`}
        message="They cannot sign in until you reactivate the account, and their open sessions end within about 15 minutes. Their incidents and the audit log keep their name."
        confirmLabel="Deactivate account"
        cancelLabel="Keep it active"
        onConfirm={() => {
          setConfirmingDeactivation(false);
          void changeStatus(false);
        }}
        onCancel={() => setConfirmingDeactivation(false)}
      />
    </div>
  );
}
