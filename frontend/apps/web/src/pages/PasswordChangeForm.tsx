import { changePassword } from '@urbanpulse/api-client';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { Button } from '../components/Button';
import { FormMessage } from '../components/FormMessage';
import { messageWhileTyping } from '../components/field-message';
import { TextField } from '../components/TextField';
import { useSession } from '../session/SessionContext';
import styles from './Page.module.css';
import {
  NEW_PASSWORD_MIN_LENGTH,
  UNEXPECTED_PASSWORD_CHANGE_ERROR,
  newPasswordProblem,
  passwordChangeMessage,
  REPEAT_THE_PASSWORD,
  repeatedPasswordProblem,
} from './password-change-messages';
import { SignInStep } from './SignInStep';

const ERROR_ID = 'password-change-error';

/** What the form found wrong with each field when it was sent; each goes once its value is right. */
interface FieldErrors {
  newPassword?: string;
  repeated?: string;
}

interface PasswordChangeFormProps {
  email: string;
  /** The password the user just signed in with: it is the credential of the change (#165). */
  currentPassword: string;
  /** The password changed; the user signs in again with the new one. */
  onChanged: () => void;
  onCancel: () => void;
}

/**
 * The step of the sign-in page for an account that must change its password before its first
 * session. It keeps the passwords in memory only, never in the URL or the browser storage.
 */
export function PasswordChangeForm({
  email,
  currentPassword,
  onChanged,
  onCancel,
}: PasswordChangeFormProps) {
  const { api } = useSession();
  const [newPassword, setNewPassword] = useState('');
  const [repeated, setRepeated] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // What the server answered, in the message of the form; what the form finds is under each field.
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const firstField = useRef<HTMLInputElement>(null);
  const repeatField = useRef<HTMLInputElement>(null);

  // The form replaces the sign-in form, so the focus would be lost on a removed field.
  useEffect(() => {
    firstField.current?.focus();
  }, []);

  function fail(message: string) {
    // An attempt the server refused never leaves a password on the screen.
    setNewPassword('');
    setRepeated('');
    setError(message);
    firstField.current?.focus();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) {
      return;
    }
    // The checks of leaving each field, also for the fields the user never left. Nothing was sent,
    // so the passwords stay for the user to fix.
    const problems: FieldErrors = {
      newPassword: newPasswordProblem(currentPassword, newPassword),
      repeated: repeatedPasswordProblem(newPassword, repeated),
    };
    if (problems.newPassword || problems.repeated) {
      setError(null);
      setFieldErrors(problems);
      (problems.newPassword ? firstField : repeatField).current?.focus();
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const result = await changePassword(api, { email, currentPassword, newPassword });
      if (result.ok) {
        onChanged();
        return;
      }
      fail(passwordChangeMessage(result.failure));
    } catch (unexpected) {
      console.error(unexpected);
      fail(UNEXPECTED_PASSWORD_CHANGE_ERROR);
    } finally {
      setSubmitting(false);
    }
  }

  const fieldErrorProps = error ? { 'aria-invalid': true, 'aria-describedby': ERROR_ID } : {};

  return (
    <SignInStep
      title="Choose your password"
      heading="Choose your password"
      summary={
        <>
          This is your first sign-in as <span className={styles.email}>{email}</span>. Choose a
          password only you know: the one you were given stops working.
        </>
      }
    >
      <form className={styles.form} noValidate onSubmit={(event) => void handleSubmit(event)}>
        {/* Lets password managers save the new password under the right account. */}
        <input type="email" name="email" autoComplete="username" value={email} hidden readOnly />
        <TextField
          ref={firstField}
          label="New password"
          hint={`At least ${NEW_PASSWORD_MIN_LENGTH} characters.`}
          type="password"
          name="new-password"
          autoComplete="new-password"
          required
          minLength={NEW_PASSWORD_MIN_LENGTH}
          value={newPassword}
          error={fieldErrors.newPassword}
          validate={(value) => newPasswordProblem(currentPassword, value)}
          // A message given on sending stays while it applies, as the field's own does.
          onChange={(event) => {
            const { value } = event.target;
            setNewPassword(value);
            setFieldErrors((current) => ({
              newPassword: messageWhileTyping(
                current.newPassword,
                newPasswordProblem(currentPassword, value),
              ),
              // Fixing the first password may also fix the mismatch shown under the second.
              repeated: messageWhileTyping(
                current.repeated,
                repeatedPasswordProblem(value, repeated),
              ),
            }));
          }}
          {...fieldErrorProps}
        />
        <TextField
          ref={repeatField}
          label="Repeat the new password"
          type="password"
          name="repeat-new-password"
          autoComplete="new-password"
          required
          value={repeated}
          error={fieldErrors.repeated}
          // The form keeps this message, not the field: it depends on the other password too. Leaving
          // it empty says nothing yet: the user may be going back, or to a password manager.
          onBlur={(event) => {
            const { value } = event.target;
            setFieldErrors((current) => ({
              ...current,
              repeated:
                value === '' ? current.repeated : repeatedPasswordProblem(newPassword, value),
            }));
          }}
          onChange={(event) => {
            const { value } = event.target;
            setRepeated(value);
            // Asked to repeat it, the user is now doing so: the first key answers that message, and a
            // mismatch waits for leaving the field or sending. One already showing stays while it applies.
            setFieldErrors((current) => ({
              ...current,
              repeated:
                current.repeated === REPEAT_THE_PASSWORD
                  ? undefined
                  : messageWhileTyping(
                      current.repeated,
                      repeatedPasswordProblem(newPassword, value),
                    ),
            }));
          }}
          {...fieldErrorProps}
        />
        {/* Always in the page, so screen readers announce the message when it appears. */}
        <div id={ERROR_ID}>
          <FormMessage message={error} tone="error" />
        </div>
        <Button
          type="submit"
          label="Change the password"
          loading={submitting}
          loadingLabel="Changing the password…"
        />
        <Button label="Back to sign in" variant="link" disabled={submitting} onPress={onCancel} />
      </form>
    </SignInStep>
  );
}
