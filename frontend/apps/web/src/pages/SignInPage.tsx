import type { MfaChallenge } from '@urbanpulse/api-client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Navigate, useLocation } from 'react-router';

import { Button } from '../components/Button';
import { FormMessage } from '../components/FormMessage';
import { messageWhileTyping } from '../components/field-message';
import { TextField } from '../components/TextField';
import { signInReturnPath } from '../routing/access';
import { type Credentials, useSession } from '../session/SessionContext';
import { AnnouncedMessage } from './AnnouncedMessage';
import { MfaStep } from './MfaStep';
import styles from './Page.module.css';
import { PasswordChangeForm } from './PasswordChangeForm';
import { QuickSignIn } from './QuickSignIn';
import {
  UNEXPECTED_SIGN_IN_ERROR,
  emailProblem,
  passwordProblem,
  signInMessage,
} from './sign-in-messages';
import { SignInStep } from './SignInStep';

const ERROR_ID = 'sign-in-error';

/** The credentials of an account that must change its password before it can sign in. */
interface PendingPasswordChange {
  email: string;
  currentPassword: string;
}

/** What the form found wrong with each field when it was sent; each goes with the next change. */
interface FieldErrors {
  email?: string;
  password?: string;
}

export function SignInPage() {
  const { user, expired, signIn } = useSession();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [passwordChange, setPasswordChange] = useState<PendingPasswordChange | null>(null);
  const [passwordChanged, setPasswordChanged] = useState(false);
  // In memory only, like the password: a reload starts again with the password.
  const [challenge, setChallenge] = useState<MfaChallenge | null>(null);
  // Only a failure of the form marks its fields invalid; a quick sign-in leaves them untouched.
  const [errorFromForm, setErrorFromForm] = useState(false);
  // The step the user came back from, whose form is gone with the focus.
  const [returnedFrom, setReturnedFrom] = useState<'mfa' | 'password-change' | null>(null);
  const emailField = useRef<HTMLInputElement>(null);
  const passwordField = useRef<HTMLInputElement>(null);

  // Back from a step, the focus goes to the field that comes next: the password, or the email when
  // a quick sign-in left it empty. Back from the code step, the password field describes itself with
  // the message, so a screen reader reads why the sign-in starts again.
  useEffect(() => {
    if (returnedFrom) {
      (emailField.current?.value === '' ? emailField : passwordField).current?.focus();
    }
  }, [returnedFrom]);

  if (user) {
    return <Navigate to={signInReturnPath(location.state, user.id)} replace />;
  }

  function leavePasswordChange(changed: boolean) {
    setPasswordChange(null);
    setPassword('');
    setPasswordChanged(changed);
    setReturnedFrom('password-change');
  }

  function leaveMfaStep(message: string | null) {
    setChallenge(null);
    setError(message);
    setErrorFromForm(false);
    setReturnedFrom('mfa');
  }

  if (challenge) {
    return <MfaStep challenge={challenge} onRestart={leaveMfaStep} />;
  }

  if (passwordChange) {
    return (
      <PasswordChangeForm
        email={passwordChange.email}
        currentPassword={passwordChange.currentPassword}
        onChanged={() => leavePasswordChange(true)}
        onCancel={() => leavePasswordChange(false)}
      />
    );
  }

  // The form and the quick sign-in share this path, so one guard stops any second request.
  async function signInWith(credentials: Credentials, source: 'form' | 'quick') {
    if (submitting) {
      return;
    }
    setSubmitting(true);
    setError(null);
    setPasswordChanged(false);
    setReturnedFrom(null);
    setErrorFromForm(source === 'form');
    try {
      const result = await signIn(credentials);
      if (result.ok) {
        // Signed in, the session changes and this page redirects. A staff account has a second
        // step first: the password is no longer needed, so it does not stay on the screen.
        if (result.data) {
          setPassword('');
          setChallenge(result.data);
        }
        return;
      }
      if (result.failure.kind === 'problem' && result.failure.code === 'PASSWORD_CHANGE_REQUIRED') {
        // The password was right, so it is the credential of the change (#165). It comes from the
        // attempt, not the form: a quick sign-in (#167) leaves the form empty.
        setPasswordChange({ email: credentials.email, currentPassword: credentials.password });
        return;
      }
      setError(signInMessage(result.failure));
    } catch (unexpected) {
      // A bug or a misconfigured server, not a user mistake: log it and let the user retry.
      console.error(unexpected);
      setError(UNEXPECTED_SIGN_IN_ERROR);
    } finally {
      setSubmitting(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // The checks of leaving each field, also for the fields the user never left.
    const problems: FieldErrors = {
      email: emailProblem(email),
      password: passwordProblem(password),
    };
    if (problems.email || problems.password) {
      // The answer of an earlier attempt no longer applies to what is in the form now.
      setError(null);
      setFieldErrors(problems);
      (problems.email ? emailField : passwordField).current?.focus();
      return;
    }
    void signInWith({ email: email.trim(), password }, 'form');
  }

  // The server does not say which field is wrong, so a refused form marks both and points them at
  // its one message.
  const refusedProps =
    error && errorFromForm ? { 'aria-invalid': true, 'aria-describedby': ERROR_ID } : {};
  // Back from the code step, the field that gets the focus reads why: the email when it is empty,
  // as after a quick sign-in, the password otherwise.
  const restarted = error && returnedFrom === 'mfa' ? { 'aria-describedby': ERROR_ID } : null;
  const emailProps = restarted && email === '' ? restarted : refusedProps;
  const passwordProps = restarted && email !== '' ? restarted : refusedProps;
  const notice = passwordChanged
    ? { message: 'Your password has changed. Sign in with the new one.', tone: 'success' as const }
    : expired
      ? { message: 'Your session has expired. Sign in again.', tone: 'info' as const }
      : null;

  return (
    <SignInStep
      title="Sign in"
      heading="Sign in to UrbanPulse"
      summary="For municipal staff. Citizens use the mobile app."
    >
      {notice && !error && (
        <div className={styles.notice}>
          <AnnouncedMessage message={notice.message} tone={notice.tone} />
        </div>
      )}
      <form className={styles.form} noValidate onSubmit={handleSubmit}>
        <TextField
          ref={emailField}
          label="Email"
          type="email"
          name="email"
          autoComplete="username"
          spellCheck={false}
          required
          value={email}
          error={fieldErrors.email}
          validate={emailProblem}
          // A message given on sending stays while it applies, as the field's own does.
          onChange={(event) => {
            const { value } = event.target;
            setEmail(value);
            setFieldErrors((current) => ({
              ...current,
              email: messageWhileTyping(current.email, emailProblem(value)),
            }));
          }}
          {...emailProps}
        />
        <TextField
          ref={passwordField}
          label="Password"
          type="password"
          name="password"
          autoComplete="current-password"
          required
          value={password}
          error={fieldErrors.password}
          validate={passwordProblem}
          onChange={(event) => {
            const { value } = event.target;
            setPassword(value);
            setFieldErrors((current) => ({
              ...current,
              password: messageWhileTyping(current.password, passwordProblem(value)),
            }));
          }}
          {...passwordProps}
        />
        {/* Always in the page, so screen readers announce the message when it appears. */}
        <div id={ERROR_ID}>
          <FormMessage message={error} tone="error" />
        </div>
        <Button type="submit" label="Sign in" loading={submitting} loadingLabel="Signing in…" />
      </form>
      <QuickSignIn
        onSignIn={(credentials) => void signInWith(credentials, 'quick')}
        disabled={submitting}
      />
    </SignInStep>
  );
}
