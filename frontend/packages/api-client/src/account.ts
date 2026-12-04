import type { ApiClient } from './index';
import type { components } from './schema';
import {
  finishSignOut,
  hasSessionEnded,
  markSession,
  startSignOut,
  type RefreshLock,
  type SessionTokens,
  type TokenStore,
} from './session';

type Problem = components['schemas']['Problem'];

/**
 * Where the app gets its refresh token (ADR-0033): `BODY` (the default, the mobile app) or `COOKIE`
 * (the web app in a secure context, which never sees it).
 */
export type RefreshTokenTransport = components['schemas']['RefreshTokenTransport'];

/**
 * Why a call failed. Clients choose their message from `status` and `code` (for example
 * `INVALID_CREDENTIALS`), never from the text of the problem.
 */
export type ApiFailure =
  { kind: 'network' } | { kind: 'problem'; status: number; code: string | undefined };

export type ApiResult<T> = { ok: true; data: T } | { ok: false; failure: ApiFailure };

interface FetchResult<T> {
  data?: T;
  error?: unknown;
  response: Response;
}

/** Runs a client call and turns its outcome into an `ApiResult`. */
export async function callApi<T>(call: () => Promise<FetchResult<T>>): Promise<ApiResult<T>> {
  let result: FetchResult<T>;
  try {
    result = await call();
  } catch (error) {
    if (isNetworkFailure(error)) {
      return { ok: false, failure: { kind: 'network' } };
    }
    throw error;
  }
  if (result.response.ok) {
    // A 204 has no body: openapi-fetch gives `undefined`, which is the typed `data` of that call.
    return { ok: true, data: result.data as T };
  }
  const code = isProblem(result.error) ? result.error.code : undefined;
  return { ok: false, failure: { kind: 'problem', status: result.response.status, code } };
}

/** Expo's `FetchError` (`expo/build/winter/fetch/FetchErrors.js`) starts every message with it. */
const EXPO_FETCH_FAILED = 'fetch failed: ';

/**
 * Whether `fetch` rejected because the request did not reach the API; anything else is a bug.
 * The browser and Node reject with a `TypeError`. Expo replaces the global `fetch` on the phone and
 * rejects with its own `FetchError`, which extends `Error` and keeps the name `Error`; `expo/fetch`
 * does not export the class, so only its message tells it apart (#244).
 */
export function isNetworkFailure(error: unknown): boolean {
  return (
    error instanceof TypeError ||
    (error instanceof Error && error.message.startsWith(EXPO_FETCH_FAILED))
  );
}

export function isProblem(value: unknown): value is Problem {
  return typeof value === 'object' && value !== null && 'status' in value;
}

/**
 * The first step of a sign-in that needs the second factor (ADR-0021). The client keeps it in
 * memory only, never in storage, and gives it to `enrollMfa` and `verifyMfa`.
 */
export type MfaChallenge = components['schemas']['MfaChallengeResponse'];

/**
 * Starts a session and stores its tokens. A staff account answers `202` instead: nothing is stored,
 * and `data` is the challenge the screen answers with `verifyMfa`. `data` is `null` when the user
 * is signed in.
 */
export async function signIn(
  client: ApiClient,
  tokenStore: TokenStore,
  credentials: components['schemas']['CreateSessionRequest'],
): Promise<ApiResult<MfaChallenge | null>> {
  const result = await callApi(() => client.POST('/sessions', { body: credentials }));
  if (!result.ok) {
    return result;
  }
  if (!('accessToken' in result.data)) {
    return { ok: true, data: result.data };
  }
  await tokenStore.save(result.data);
  return { ok: true, data: null };
}

/**
 * Starts the enrolment of the second factor for a challenge with `enrollmentRequired`: the secret
 * and the `otpauth` URI to show as a QR code. Calling it again replaces the secret; `409` with
 * `MFA_ALREADY_ENROLLED` when the account has one, `401` with `INVALID_MFA_CHALLENGE` when the
 * challenge is unknown, expired or used.
 */
export function enrollMfa(
  client: ApiClient,
  challengeToken: string,
): Promise<ApiResult<components['schemas']['MfaEnrollmentResponse']>> {
  return callApi(() => client.POST('/mfa-enrollments', { body: { challengeToken } }));
}

/**
 * Answers a challenge with the code of the authenticator app and stores the tokens. `401` with
 * `INVALID_MFA_CODE` means the user types another code; `401` with `INVALID_MFA_CHALLENGE`, that
 * the sign-in starts again with the password, and so does `403` with `ACCOUNT_DISABLED` or
 * `MFA_LOCKED` (too many consecutive wrong codes: an administrator resets the second factor). `429`
 * with `TOO_MANY_ATTEMPTS` does not spend the challenge: the user waits and tries again.
 */
export async function verifyMfa(
  client: ApiClient,
  tokenStore: TokenStore,
  challengeToken: string,
  code: string,
  refreshTokenTransport?: RefreshTokenTransport,
): Promise<ApiResult<void>> {
  const result = await callApi(() =>
    client.POST('/mfa-verifications', {
      body: { challengeToken, code, ...(refreshTokenTransport && { refreshTokenTransport }) },
    }),
  );
  if (!result.ok) {
    return result;
  }
  await tokenStore.save(result.data);
  return { ok: true, data: undefined };
}

/** How a start of the web app with the cookie of ADR-0033 ended. */
export type RestoredSession = 'restored' | 'signed-out' | 'unavailable';

/**
 * Restores the session of the refresh token cookie (ADR-0033) when the web app starts with nothing
 * in memory: a reload or a new tab. `restored` stores the new tokens; `signed-out` means there is
 * no valid cookie (`401`), so the app shows the sign-in screen; `unavailable` means the API could
 * not answer (#161), so the app shows the sign-in screen too but the cookie is kept for the next
 * start. Runs under the same lock as every refresh, so two tabs that start together never present
 * the same token.
 */
export function restoreSession(
  client: ApiClient,
  tokenStore: TokenStore,
  lockRefresh: RefreshLock = (refresh) => refresh(),
): Promise<RestoredSession> {
  return lockRefresh(async () => {
    const result = await callApi(() => client.POST('/sessions/refresh', {}));
    if (result.ok) {
      await tokenStore.save(result.data);
      return 'restored';
    }
    return result.failure.kind === 'problem' && result.failure.status === 401
      ? 'signed-out'
      : 'unavailable';
  });
}

/** Creates a citizen account. It does not sign in: the contract asks for `signIn` afterwards. */
export function signUp(
  client: ApiClient,
  registration: components['schemas']['CreateRegistrationRequest'],
): Promise<ApiResult<components['schemas']['UserResponse']>> {
  return callApi(() => client.POST('/registrations', { body: registration }));
}

/**
 * Replaces the password with the current one as the credential. It does not sign in: the contract
 * asks for `signIn` with the new password afterwards.
 */
export function changePassword(
  client: ApiClient,
  change: components['schemas']['CreatePasswordChangeRequest'],
): Promise<ApiResult<void>> {
  return callApi(() => client.POST('/password-changes', { body: change }));
}

export function getCurrentUser(
  client: ApiClient,
): Promise<ApiResult<components['schemas']['UserResponse']>> {
  return callApi(() => client.GET('/users/me'));
}

/**
 * Revokes the session on the server and always discards the tokens, even when the server cannot
 * be reached: the user asked to sign out, and the device must not keep a usable session. Resolves
 * to whether the server ended it: `true` once it answers `204`, or `401` when there was no token
 * to send or the refresh made for that `401` was refused too, so the session had already ended;
 * `false` when it could not be reached or failed, so a web app that keeps its refresh token in the
 * cookie of ADR-0033, which no script can delete, knows it must finish the sign-out at its next
 * start. A `401` whose refresh could not reach the API or failed only rejected an expired access
 * token, not the session, so it is `false` too. A refresh still in flight when the tokens are
 * discarded does not bring them back (#237); one that answers
 * before, while `DELETE` waits for it, gives the fresh token that revokes the session. A refresh
 * that sign-out could not use to revoke the session (it answers later, or the `DELETE` itself
 * fails) leaves that session alive on the server until its refresh token expires.
 *
 * `onSignedOut` receives the tokens left after the `DELETE` (a refresh may have replaced the ones
 * the caller read first), just before they are discarded. Keep it cheap; what it throws or
 * rejects with never stops the sign-out.
 */
export async function signOut(
  client: ApiClient,
  tokenStore: TokenStore,
  onSignedOut?: (tokens: SessionTokens | null) => unknown,
): Promise<boolean> {
  startSignOut(tokenStore);
  const session = markSession(tokenStore);
  try {
    // Without an access token the 401 starts no refresh: there was no session left to end.
    const hadTokens = (await tokenStore.load()) !== null;
    const { response } = await client.DELETE('/sessions/current');
    // With one, the session fetch ends the session only when the refresh itself answers 401.
    return response.ok || (response.status === 401 && (!hadTokens || hasSessionEnded(session)));
  } catch (error) {
    if (!isNetworkFailure(error)) {
      throw error;
    }
    return false;
  } finally {
    if (onSignedOut) {
      try {
        await onSignedOut(await tokenStore.load());
      } catch {
        // The tokens are discarded below whatever the callback does.
      }
    }
    // Before clearing, with no await in between, so no late refresh calls `save` after `clear`.
    finishSignOut(tokenStore);
    await tokenStore.clear();
  }
}
