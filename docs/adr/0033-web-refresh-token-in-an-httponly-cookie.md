# ADR-0033: Keep the refresh token of the web app in an HttpOnly cookie

- **Status:** Accepted
- **Decision Makers:** Project Team
- **Date:** 2026-12-01
- **Amends:** [ADR-0004](0004-authentication-strategy.md), only where the web app keeps its refresh
  token and how it sends it
- **Design document:** None

## Context

[ADR-0004](0004-authentication-strategy.md) gives every client the same token pair in the body of
the answer: a short-lived access token and a rotating refresh token. The web app keeps both in
memory only (`SessionContext`, [security guide](../security.md#-browser-storage)), because any
script of the page can read `localStorage` and `sessionStorage`. That has two costs (#310):

- **Reloading the page or opening a new tab signs the user out.** A staff member who works in the
  web app all day signs in again, with the password and a code of the second factor
  ([ADR-0021](0021-multi-factor-authentication.md)), many times a day. Ctrl+click on an incident of
  the inbox opens a tab that asks for sign-in again, and the demo script and the user guide warn
  against the browser's reload.
- **Memory protects the refresh token less than it seems.** A script running in the page (XSS) can
  wrap `fetch` and read the refresh token from the body of `POST /sessions/refresh`, then use it
  from another machine until the reuse detection of #125 fires.

The constraints:

- The mobile app keeps its tokens in `expo-secure-store` and must not change.
- The web app and the API share one origin: nginx in the deployment
  ([ADR-0017](0017-reverse-proxy.md)) and the Vite proxy in development. There is no CORS.
- The API disables Spring's CSRF protection because no credential travels in a cookie
  ([security guide](../security.md#-csrf)); a cookie that carries a credential reopens CSRF for
  the endpoints that read it.
- The whole deployment runs over plain HTTP until HTTPS is set up (ADR-0017,
  [deployment guide](../deployment.md)), the demo LAN included: a browser does not store a `Secure`
  cookie there, and does not run the page in a secure context either. Only development on
  `localhost` is a secure context today.
- The services of the target architecture (#327, ADR-0026 planned in #330) validate the users'
  access tokens. Whatever ADR-0026 decides is about the access token, which does not change here:
  the refresh token only reaches the session endpoints of `identity`, and this ADR follows ADR-0026
  once it is accepted.

How can the web app keep the session across reloads and tabs without exposing the refresh token to
the page?

## Decision

The **refresh token of the web app travels in an `HttpOnly` cookie** that only the session
endpoints read. The access token stays in memory and in `Authorization: Bearer`, so the rest of the
API, the mobile app and the services do not change. The rest of ADR-0004 holds: the token model,
rotation, revocation and the reuse detection.

- **The client asks for it.** `createSession` and `createMfaVerification` take an optional
  `refreshTokenTransport`: `BODY` (the default, the mobile app) or `COOKIE` (the web app). With
  `COOKIE`, the answer sets the cookie and **leaves `refreshToken` out of the body**; the rest of
  the body is the same. Only these two operations open a session, so they, `refreshSession` and
  `deleteCurrentSession` are the only four that set the cookie. Every web session of staff opens
  with `createMfaVerification` ([ADR-0021](0021-multi-factor-authentication.md)), at
  `/api/v1/mfa-verifications`.
- **The cookie:** `urbanpulse_refresh_token`, `HttpOnly; Secure; SameSite=Strict;
  Path=/api/v1/sessions`, with `Max-Age` equal to `REFRESH_TOKEN_TTL`. The browser sends it with
  every request under that path: `createSession` (`POST /api/v1/sessions`), the refresh and the
  sign-out; no other request carries it. Only the refresh and the sign-out read it: `createSession`
  ignores it. The cookie holds the same opaque token as the body would, and the database still
  keeps only its hash.
- **Refresh:** `refreshSession` takes the refresh token from the body (mobile) or from the cookie
  (web), never both. With the cookie it takes no body, and the answer rotates the cookie. A body
  token and a cookie together, or a cookie that is unknown, expired or revoked, get the same
  `401 INVALID_REFRESH_TOKEN` as today and clear the cookie. The body becomes optional in the
  contract: a request with no body and no cookie is `401 INVALID_REFRESH_TOKEN`, which is how the
  web app learns at start that there is no session. A request with a body keeps today's
  validation, so a body without `refreshToken` is still `422`, and the mobile app sees no change.

- **Sign-out:** `deleteCurrentSession` revokes the session of the access token, as today, and
  clears the cookie (`Max-Age=0`). No script can delete the cookie, so when the server does not
  confirm the sign-out (no network, `5xx`, or a `401` whose refresh could not reach the API) the web
  app leaves the `urbanpulse.sign-out-pending` mark in `localStorage`, and its next start revokes
  the session of the cookie and shows the sign-in screen instead of restoring it.
- **CSRF:** a request to `refreshSession` or `deleteCurrentSession` that carries the cookie is
  rejected with `403 FOREIGN_ORIGIN`, and rotates or revokes nothing, unless its `Origin` header is
  the API's own origin (the scheme, host and port the request reached, which nginx gives the
  backend in `X-Forwarded-*`). A missing `Origin` is rejected too: browsers send it on every `POST`
  and `DELETE` of `fetch`. This adds to `SameSite=Strict`, which already keeps the cookie off
  requests from other sites. Spring's CSRF tokens stay off: these are the only endpoints that read
  a cookie.
- **The web app at start:** with nothing in memory, it calls `refreshSession` with the cookie. An
  answer restores the session; `401` shows the sign-in screen; a network failure shows it too and
  keeps the cookie, so the next start tries again (#161).
- **Several tabs:** each tab has its own access token, but all of them share the cookie. Their
  refreshes are serialised with the Web Locks API (`navigator.locks`), so a tab only sends its
  refresh after the previous one has stored the new cookie, and two tabs never present the same
  token. Inside a tab, concurrent requests still share one refresh, as today. After a refresh with
  the cookie the tab compares the `sub` of the new access token with the one it replaces: when
  another tab signed in as someone else, this tab ends its own session instead of taking over the
  other user's.
- **Plain HTTP outside `localhost`:** the web app only asks for the cookie in a secure context
  (`window.isSecureContext`: HTTPS, or `localhost`). Elsewhere it asks for `BODY` and keeps the
  token in memory, so the deployment behaves as before this ADR until it gets HTTPS: a reload asks
  for sign-in again. The API never sets the cookie without `Secure`. HTTPS for the deployment is
  still ADR-0017's.

## Considered Options

- **Memory only (before this ADR):** no CSRF surface and nothing to build, but a reload or a new
  tab signs the user out, and an XSS can still read the refresh token from the answer of a
  refresh.
- **`localStorage` or `sessionStorage`:** a reload keeps the session, but any script of the page
  reads the refresh token. Rejected in the security guide.
- **A cookie only for the web app, read only by the session endpoints:** a reload and a new tab
  keep the session, and the refresh token never reaches JavaScript. It costs a CSRF surface on two
  endpoints, which `SameSite=Strict` and the `Origin` check close, and a lock between tabs.
  Selected.
- **A backend for frontend (BFF):** the browser only holds an opaque session cookie and never
  sees a token. The least exposure, but a new component to build, deploy and operate. Revisit it
  if a requirement asks to hide the access token from the page too.
- **A cookie on every request (server sessions):** changes the whole API and the mobile app, and
  against ADR-0004 it needs CSRF protection everywhere.

## Consequences

- **Positives:**
  - A reload or a new tab keeps the staff signed in, without the password or a code.
  - The refresh token of the web app never reaches JavaScript: an XSS can use the session while the
    page is open, but cannot take the refresh token to another machine.
  - The mobile app, the access token and every endpoint outside `/api/v1/sessions` and
    `createMfaVerification` are unchanged.
- **Negatives:**
  - Two endpoints read a credential the browser sends by itself, so they depend on the `Origin`
    check and `SameSite=Strict`. #310 changes `JwtAuthenticationIT`, which today checks that no
    answer sets a cookie, to check that no endpoint outside `/api/v1/sessions` and
    `createMfaVerification` sets one, and that only the refresh and the sign-out read one.

  - The answer of a refresh that is lost after the server rotated the token still leaves the
    browser with the spent cookie, and the next refresh is a reuse that revokes every session of
    the user. It is the same accepted case as before (security guide, *Sessions and passwords*),
    now for every tab of the browser at once.
  - A browser that blocks cookies keeps working in the open tab, and on reload it asks for sign-in
    again, as before.
  - On plain HTTP outside `localhost` the web app keeps the behaviour of memory only. That is the
    whole deployment today, so its users only get the cookie once it has HTTPS.
  - Static analysis still flags the disabled CSRF protection. Its row in the security guide says
    today that no credential travels in a cookie; #310 changes its reason to the `Origin` check
    and `SameSite=Strict`.


## How it will be evaluated

- **Metric:** sign-ins of a staff member in a working day of the web app, and refresh tokens that
  reach the page.
- **Threshold:** in a secure context (HTTPS, or `localhost` in development and the tests), one
  sign-in per `REFRESH_TOKEN_TTL` while the browser keeps the cookie, whatever the reloads and
  tabs, and 0 refresh tokens in any response body of the web app; anywhere, 0 refreshes with the
  cookie accepted from a foreign `Origin` (`SessionCookieIT`, `session.test.ts`). On plain HTTP the
  web app asks for the body on purpose, so the first two are measured in the deployment only once
  it has HTTPS.

- **Review:** when ADR-0026 (#330) is accepted, to check that the services follow it, and
  when the deployment gets HTTPS (ADR-0017).

## Links Related

- [ADR-0004: Authentication strategy](0004-authentication-strategy.md), amended by this ADR.
- [ADR-0017: Reverse proxy](0017-reverse-proxy.md): the shared origin and HTTPS.
- [ADR-0021: Require a TOTP second factor for staff accounts](0021-multi-factor-authentication.md):
  `createMfaVerification` opens the staff sessions, so it takes `refreshTokenTransport` too.
- [Security guide](../security.md): *Sessions and passwords*, *CSRF* and *Browser Storage*.
- #310 (this change), #125 (reuse detection), #161 (refresh without network), #237 (sign-out
  race), #330 (ADR-0026).
