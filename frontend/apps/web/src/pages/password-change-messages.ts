import type { ApiFailure } from '@urbanpulse/api-client';

export const UNEXPECTED_PASSWORD_CHANGE_ERROR =
  'The password could not be changed. Try again in a moment.';

/** The rules of `CreatePasswordChangeRequest.newPassword`, checked before sending. */
export const NEW_PASSWORD_MIN_LENGTH = 8;
const NEW_PASSWORD_MAX_BYTES = 72;

/**
 * Why the new password cannot be sent, if anything, shown under its field. The API checks the same
 * rules; this only saves a request and says which rule failed.
 */
export function newPasswordProblem(
  currentPassword: string,
  newPassword: string,
): string | undefined {
  if (newPassword.length < NEW_PASSWORD_MIN_LENGTH) {
    return `The new password must have at least ${NEW_PASSWORD_MIN_LENGTH} characters.`;
  }
  // bcrypt reads 72 bytes, and a letter such as "ñ" takes two of them.
  if (new TextEncoder().encode(newPassword).length > NEW_PASSWORD_MAX_BYTES) {
    return 'The new password is too long. Use a shorter one.';
  }
  if (newPassword === currentPassword) {
    return 'The new password must be different from the one you were given.';
  }
  return undefined;
}

/** What the repeated password says when it is sent empty. */
export const REPEAT_THE_PASSWORD = 'Repeat the new password.';

/** Why the repeated password cannot be sent, if anything, shown under its field. */
export function repeatedPasswordProblem(newPassword: string, repeated: string): string | undefined {
  if (repeated === '') {
    return REPEAT_THE_PASSWORD;
  }
  return newPassword === repeated
    ? undefined
    : 'The two new passwords do not match. Type the same one in both fields.';
}

/** Message for a failed change, chosen from the problem `code` and status, never its text. */
export function passwordChangeMessage(failure: ApiFailure): string {
  if (failure.kind === 'network') {
    return 'UrbanPulse cannot be reached. Check your connection and try again.';
  }
  switch (failure.code) {
    case 'INVALID_CREDENTIALS':
      return 'The password you signed in with is no longer valid. Go back and sign in again.';
    case 'ACCOUNT_DISABLED':
      return 'This account is disabled. Ask an administrator to enable it.';
  }
  switch (failure.status) {
    case 422:
      return `Choose another password: at least ${NEW_PASSWORD_MIN_LENGTH} characters, different from the one you were given.`;
    case 429:
      return 'Too many attempts. Wait a few minutes and try again.';
    default:
      return UNEXPECTED_PASSWORD_CHANGE_ERROR;
  }
}
