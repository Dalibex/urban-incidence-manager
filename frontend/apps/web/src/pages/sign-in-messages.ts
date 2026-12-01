import type { ApiFailure } from '@urbanpulse/api-client';

export const UNEXPECTED_SIGN_IN_ERROR = 'Sign-in failed. Try again in a moment.';

// As loose as the browser's own check: the API has the last word, so no real address is refused.
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+$/;

/** What is wrong with the email of the sign-in form, if anything; checked on leaving and on sending. */
export function emailProblem(value: string): string | undefined {
  const email = value.trim();
  if (email === '') {
    return 'Enter your email.';
  }
  return EMAIL_SHAPE.test(email) ? undefined : 'Enter an email such as name@example.com.';
}

/** What is wrong with the password of the sign-in form, if anything. */
export function passwordProblem(value: string): string | undefined {
  return value === '' ? 'Enter your password.' : undefined;
}

/** Message for a failed sign-in, chosen from the problem `code` and status, never its text. */
export function signInMessage(failure: ApiFailure): string {
  if (failure.kind === 'network') {
    return 'UrbanPulse cannot be reached. Check your connection and try again.';
  }
  switch (failure.code) {
    case 'INVALID_CREDENTIALS':
      return 'The email or the password is not correct. Check them and try again.';
    case 'ACCOUNT_DISABLED':
      return 'This account is disabled. Ask an administrator to enable it.';
  }
  switch (failure.status) {
    case 400:
    case 422:
      return 'Enter a valid email and your password.';
    case 429:
      return 'Too many attempts. Wait a few minutes and try again.';
    default:
      return UNEXPECTED_SIGN_IN_ERROR;
  }
}
