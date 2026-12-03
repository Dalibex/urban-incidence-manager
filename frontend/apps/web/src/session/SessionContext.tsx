import {
  createApiClient,
  getCurrentUser,
  markSession as markStoreSession,
  restoreSession,
  signIn as signInOnApi,
  signOut as signOutOnApi,
  verifyMfa as verifyMfaOnApi,
  type ApiClient,
  type ApiFailure,
  type ApiResult,
  type MfaChallenge,
  type RefreshLock,
  type RefreshTokenTransport,
  type SessionMark,
  type SessionTokens,
  type TokenStore,
} from '@urbanpulse/api-client';
import { useQueryClient } from '@tanstack/react-query';
import type { Role } from '@urbanpulse/domain';
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { LoadingSkeleton, SkeletonText } from '../components/LoadingSkeleton';

/** The signed-in user, with the fields of `UserResponse` that the shell shows. */
export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: Role;
}

/**
 * The answer to a code. `codeAccepted` marks the one failure after the API accepted it: the
 * challenge is spent and the new session was revoked, so only the password can start again.
 */
export type MfaVerification =
  ApiResult<void> | { ok: false; failure: ApiFailure; codeAccepted: true };

export interface Credentials {
  email: string;
  password: string;
}

interface SessionValue {
  user: SessionUser | null;
  /** True after the API rejected the refresh token, until the next sign-in. */
  expired: boolean;
  api: ApiClient;
  /** `data` is the second-factor challenge of a staff account, or `null` once signed in. */
  signIn: (credentials: Credentials) => Promise<ApiResult<MfaChallenge | null>>;
  /** Answers the challenge of `signIn` with the code of the authenticator app. */
  verifyMfa: (challengeToken: string, code: string) => Promise<MfaVerification>;
  signOut: () => Promise<void>;
  /**
   * Shows a change the API accepted on an account, such as a new name, when that account is the
   * signed-in one: the shell shows the user as they are now, without signing in again.
   */
  showChangedUser: (changed: SessionUser) => void;
  /**
   * Marks the session signed in now, so an answer that arrives later can tell whether that session
   * has ended meanwhile (`hasSessionEnded`) and must not reach the cache of the next one (#287).
   */
  markSession: () => SessionMark;
}

const SessionContext = createContext<SessionValue | null>(null);

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '/api/v1';

/**
 * Keeps the access token in memory only, never in `localStorage` or `sessionStorage`, where any
 * script of the page could read it. In a secure context the refresh token is not here at all: it
 * lives in an `HttpOnly` cookie that no script reads, so a reload or a new tab restores the session
 * from it (ADR-0033). Elsewhere (plain HTTP outside `localhost`) the browser would not store that
 * cookie, so both tokens stay here and a reload asks for sign-in again.
 */
function createMemoryTokenStore(): TokenStore {
  let tokens: SessionTokens | null = null;
  return {
    load: async () => tokens,
    save: async (next) => {
      tokens = next;
    },
    clear: async () => {
      tokens = null;
    },
  };
}

/**
 * Runs one refresh at a time across the tabs of the browser, which share the cookie (ADR-0033), so
 * two tabs never present the same refresh token. A browser without the Web Locks API runs it at
 * once, as a single tab does.
 */
const lockRefreshAcrossTabs: RefreshLock = (refresh) => {
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request('urbanpulse-session-refresh', refresh) : refresh();
};

/**
 * Set when a sign-out with the cookie could not reach the API or it failed (ADR-0033): no script can
 * delete the `HttpOnly` cookie, so it still opens the session. The next start then finishes the
 * sign-out instead of restoring the session: it revokes it with the cookie, which also clears it,
 * and shows the sign-in screen. A sign-in removes it. It holds no personal data, only `true`.
 */
const PENDING_SIGN_OUT_KEY = 'urbanpulse.sign-out-pending';

function isSignOutPending(): boolean {
  try {
    return globalThis.localStorage?.getItem(PENDING_SIGN_OUT_KEY) === 'true';
  } catch {
    return false;
  }
}

function markSignOutPending(pending: boolean): void {
  try {
    if (pending) {
      globalThis.localStorage?.setItem(PENDING_SIGN_OUT_KEY, 'true');
    } else {
      globalThis.localStorage?.removeItem(PENDING_SIGN_OUT_KEY);
    }
  } catch {
    // A browser that refuses its storage cannot remember it: the cookie may open the session at
    // the next start, as before this change (security guide, Browser Storage).
  }
}

/**
 * Finishes a sign-out the API did not confirm: takes the session of the cookie and revokes it. The
 * mark stays while the API cannot be reached, so the next start tries again.
 */
async function finishPendingSignOut(api: ApiClient, tokenStore: TokenStore): Promise<void> {
  const restored = await restoreSession(api, tokenStore, lockRefreshAcrossTabs);
  if (
    restored === 'signed-out' ||
    (restored === 'restored' && (await signOutOnApi(api, tokenStore)))
  ) {
    markSignOutPending(false);
  }
}

/** Whether the page runs over HTTPS or on `localhost`, where the browser keeps a `Secure` cookie. */
function isSecureContext(): boolean {
  return globalThis.isSecureContext === true;
}

interface SessionProviderProps {
  /** Starts the session signed in; tests use it to render a role's screens directly. */
  initialUser?: SessionUser | null;
  /** Replaces the global `fetch`, for tests. */
  fetch?: (request: Request) => Promise<Response>;
  /**
   * Whether the refresh token goes in the cookie of ADR-0033: by default, in a secure context.
   * With the cookie, the provider restores the session of the cookie when it starts signed out.
   */
  refreshTokenInCookie?: boolean;
  children: ReactNode;
}

export function SessionProvider({
  initialUser = null,
  fetch,
  refreshTokenInCookie = isSecureContext(),
  children,
}: SessionProviderProps) {
  // The cached incidents belong to the user who read them: they go away with the session.
  const queryClient = useQueryClient();
  const [user, setUser] = useState<SessionUser | null>(initialUser);
  const [expired, setExpired] = useState(false);
  // A start with nothing in memory first asks the API for the session of the cookie, so a reload
  // or a new tab does not show the sign-in screen, nor leave the address it opened (#310).
  const [restoring, setRestoring] = useState(refreshTokenInCookie && initialUser === null);
  // Asked only for the cookie: without it the API answers as it always did, with the body.
  const transport: RefreshTokenTransport | undefined = refreshTokenInCookie ? 'COOKIE' : undefined;
  const [{ api, tokenStore }] = useState(() => {
    const store = createMemoryTokenStore();
    const client = createApiClient(API_BASE_URL, {
      tokenStore: store,
      fetch,
      onSessionExpired: () => {
        queryClient.clear();
        setUser(null);
        setExpired(true);
      },
      lockRefresh: lockRefreshAcrossTabs,
    });
    return { api: client, tokenStore: store };
  });

  // Once per provider: React's strict mode runs an effect twice in development, and a second
  // restore would only rotate the cookie again.
  const restoreStarted = useRef(false);
  useEffect(() => {
    if (!restoring || restoreStarted.current) {
      return;
    }
    restoreStarted.current = true;
    void (async () => {
      try {
        if (isSignOutPending()) {
          await finishPendingSignOut(api, tokenStore);
          return;
        }
        // A 401 means there is no session to restore; without the network the cookie is kept for
        // the next start (#161). Either way the sign-in screen shows.
        if ((await restoreSession(api, tokenStore, lockRefreshAcrossTabs)) === 'restored') {
          // A server that fails or cannot be reached keeps the cookie too, for the next start.
          await openSession(api, tokenStore, setUser, setExpired, { keepWhenUnavailable: true });
        }
      } finally {
        setRestoring(false);
      }
    })();
  }, [restoring, api, tokenStore]);

  const value = useMemo<SessionValue>(() => {
    return {
      user,
      expired,
      api,
      signIn: async (credentials) => {
        const session = await signInOnApi(api, tokenStore, {
          ...credentials,
          ...(transport && { refreshTokenTransport: transport }),
        });
        if (!session.ok || session.data) {
          return session;
        }
        const opened = await openSession(api, tokenStore, setUser, setExpired);
        return opened.ok ? { ok: true, data: null } : opened;
      },
      verifyMfa: async (challengeToken, code) => {
        const session = await verifyMfaOnApi(api, tokenStore, challengeToken, code, transport);
        if (!session.ok) {
          return session;
        }
        const opened = await openSession(api, tokenStore, setUser, setExpired);
        return opened.ok ? opened : { ...opened, codeAccepted: true };
      },
      signOut: async () => {
        try {
          const ended = await signOutOnApi(api, tokenStore);
          if (refreshTokenInCookie && !ended) {
            markSignOutPending(true);
          }
        } finally {
          // The tokens are gone either way. A refresh rejected while signing out is not an expiry.
          queryClient.clear();
          setUser(null);
          setExpired(false);
        }
      },
      showChangedUser: ({ id, name, email, role }) => {
        // Only the fields the shell shows, never the rest of the account the API answered.
        setUser((current) => (current?.id === id ? { id, name, email, role } : current));
      },
      markSession: () => markStoreSession(tokenStore),
    };
  }, [user, expired, api, tokenStore, queryClient, transport, refreshTokenInCookie]);
  return (
    <SessionContext.Provider value={value}>
      {restoring ? (
        <main>
          <LoadingSkeleton what="your session">
            <SkeletonText widths={['40%', '70%', '55%']} />
          </LoadingSkeleton>
        </main>
      ) : (
        children
      )}
    </SessionContext.Provider>
  );
}

/**
 * Reads the user of the tokens just stored and shows them signed in. If the user cannot be read,
 * the new session is revoked on the server too, not only on this device; except, with
 * `keepWhenUnavailable`, when the API could not be reached or failed: a start then keeps the session
 * of the cookie for the next one (ADR-0033, #161) and only forgets the tokens of this tab.
 */
async function openSession(
  api: ApiClient,
  tokenStore: TokenStore,
  setUser: (user: SessionUser) => void,
  setExpired: (expired: boolean) => void,
  { keepWhenUnavailable = false } = {},
): Promise<ApiResult<void>> {
  // The role comes from the API, never from decoding the token.
  const me = await getCurrentUser(api);
  if (!me.ok) {
    const unavailable =
      me.failure.kind === 'network' || (me.failure.kind === 'problem' && me.failure.status >= 500);
    if (keepWhenUnavailable && unavailable) {
      await tokenStore.clear();
    } else {
      await signOutOnApi(api, tokenStore);
    }
    return me;
  }
  // A new session: a sign-out that was still to finish was of the one before.
  markSignOutPending(false);
  setExpired(false);
  setUser(me.data);
  return { ok: true, data: undefined };
}

export function useSession(): SessionValue {
  const session = useContext(SessionContext);
  if (!session) {
    throw new Error('useSession must be called inside a SessionProvider');
  }
  return session;
}
