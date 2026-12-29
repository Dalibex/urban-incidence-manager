# 🔐 Security Guide

How the API authenticates requests and checks permissions
([ADR-0004](adr/0004-authentication-strategy.md)), and the security limits the team knows about.

> [!IMPORTANT]
> Every feature that adds or changes an endpoint updates the
> [permission matrix](#-permission-matrix) in the same pull request, and every security alert gets
> its row in [Security Findings](#-security-findings).

## 📑 Contents

- **[Access Tokens](#-access-tokens)**: the JWT, its claims, its lifetime and its configuration.
- **[Sessions and Passwords](#-sessions-and-passwords)**: refresh tokens, rotation and reuse, sign-out, password changes and rate limits.
- **[Second Factor](#-second-factor)**: the TOTP code that staff sign-ins need, its enrolment and its reset.
- **[First Administrator](#-first-administrator)**: the rules of the one-off process that creates it.
- **[Audit Trail](#-audit-trail)**: what is recorded, who reads it and the rules for writing it.
- **[Errors](#-errors)**: the `401`, `403` and `404` answers of security.
- **[CSRF](#-csrf)**: why the protection is off, and when it must not be.
- **[Browser Storage](#-browser-storage)**: what the web app keeps in the browser.
- **[Data Sent Outside](#-data-sent-outside)**: what the external services receive, and how to turn each one off.
- **[Evidence Storage](#-evidence-storage)**: where the photos live, how they stay private and who holds the secret of the provider.
- **[Permission Matrix](#-permission-matrix)**: who may call each operation.
- **[Protecting a New Endpoint](#-protecting-a-new-endpoint)**: the steps and the tests.
- **[Security Findings](#-security-findings)**: every alert, and what was done about it.

## 🎫 Access Tokens

Every request, except the public operations below, carries a JWT access token:

```http
Authorization: Bearer <access token>
```

| Item | Value |
| --- | --- |
| Signature | HS256 with `JWT_SECRET` (at least 32 bytes). Any other algorithm, including `none`, is rejected. |
| Type (`typ` header) | `at+jwt` ([RFC 9068](https://www.rfc-editor.org/rfc/rfc9068)). A JWT signed for another purpose is not accepted as an access token. |
| Issuer (`iss`) | `urbanpulse` |
| Claims | `sub` user id (UUID), `role`, `sid` id of the refresh token issued with it, `iat`, `exp`. `exp` and `sid` are required. |
| Lifetime | `JWT_ACCESS_TOKEN_TTL`, 15 minutes by default (ISO-8601 duration, `PT15M`) |
| Clock skew | 60 seconds of tolerance on `exp` |

The token is signed, not encrypted: anyone who holds it can read it, so it carries no personal data
(no name, no email). The role in the token is trusted until the token expires: a role change or a
disabled account takes effect, at the latest, when the current access token expires. Disabling an
account revokes its refresh tokens, so no new access token is issued. A role change revokes nothing:
the next refresh issues an access token with the new role.

### Configuration

`JWT_SECRET`, `JWT_ACCESS_TOKEN_TTL`, `REFRESH_TOKEN_TTL` and `REFRESH_TOKEN_RETENTION`, with their
defaults, are in *Configuration* in the [deployment guide](deployment.md). The
backend does not start without `JWT_SECRET` or with one under 32 bytes. Never commit a real secret,
never log it, and use a different one in every environment: whoever knows it can sign a token for
any user and role.

## 🔒 Sessions and Passwords

- **Passwords** are hashed with bcrypt (cost 10) behind a prefix (`{bcrypt}$2a$10$...`), so a
  stronger algorithm can become the default later without resetting anyone's password. They are 8
  characters to 72 bytes of UTF-8: bcrypt ignores anything after 72 bytes. The minimum counts
  characters (code points), as the contract does, so a password of 4 emoji is too short even though
  it is 8 UTF-16 units (#285).
- **A session is a refresh token.** The token is 256 random bits; the database only keeps its SHA-256
  hash, so a copy of the database does not give working tokens. The access token carries the id of
  its refresh token (`sid`), which is what sign-out revokes.
- **Where the client keeps it** ([ADR-0033](adr/0033-web-refresh-token-in-an-httponly-cookie.md),
  #310). The mobile app gets the refresh token in the body and keeps it in `expo-secure-store`. The
  web app, in a secure context (HTTPS, or `localhost`), asks for `refreshTokenTransport: COOKIE` and
  gets it in the `urbanpulse_refresh_token` cookie: `HttpOnly; Secure; SameSite=Strict;
  Path=/api/v1/sessions`, with `Max-Age` equal to `REFRESH_TOKEN_TTL`. No script of the page can
  read it, and the browser only sends it to the session endpoints; only the refresh and the
  sign-out read it (see [CSRF](#-csrf)). The refresh rotates the cookie, and the sign-out, or a
  cookie the refresh refuses, clears it. On plain HTTP outside `localhost` the browser would not
  store a `Secure` cookie, so the web app asks for the body there and keeps the token in memory.
  - **A sign-out the API does not confirm** (it cannot be reached, or it fails) leaves the cookie,
    which no script can delete, so the web app marks it in `localStorage`
    (`urbanpulse.sign-out-pending`, see [Browser Storage](#-browser-storage)). Its next start then
    does not restore the session: it takes the session of the cookie, revokes it, which also clears
    the cookie, and shows the sign-in screen. The mark stays while the API cannot be reached, and a
    sign-in removes it. A browser that refuses its storage cannot keep the mark, and there a reload
    after a failed sign-out still opens the session.
  - **A start that cannot read the user** after restoring the session (the API cannot be reached, or
    answers `5xx`) keeps the session of the cookie for the next start and shows the sign-in screen,
    as a refresh without network does (#161). Any other failure revokes it.
  - **Another user in another tab.** The tabs of a browser share the cookie, so after one tab signs
    out and in as someone else, the refresh of another tab answers that user's session. The client
    compares the subject of the new access token with the one it replaces and, when they differ,
    ends the session of that tab instead of taking the other one: it never repeats a request as
    another user. The subject is only compared; the role always comes from the API.
- **Rotation:** each refresh revokes the token used and issues a new pair. The refresh locks the row
  of the user and then the one of the token (`SELECT ... FOR UPDATE`), so the refreshes of one user
  run one after another: two requests with the same token cannot both succeed, and revoking every
  session never misses the one that a refresh with another token is opening at that moment.
- **Reuse of a revoked refresh token revokes every session of its user.**
  - **Why:** a token that is presented again after a refresh or a sign-out revoked it, and before it
    expires, means that two parties hold it: if a thief refreshed first, the thief has the live
    session and the user holds the spent token. The server cannot tell which one is the user, so it
    revokes every active session of that user and logs a warning with the session and user ids
    (never the token).
  - **The answer** is the same `401 INVALID_REFRESH_TOKEN` as for an unknown or expired token, so it
    does not tell the client what happened. An expired token is only rejected, even if it had been
    revoked.
  - **Only a refresh or a sign-out** leaves a revoked token that counts as reused. Revoking every
    session at once (a password change, a disabled account, or a reuse itself) also makes every
    token of the user that has not expired expire at that instant, including those a refresh had
    already revoked (`RefreshTokenRepository.endAll`). Presenting one of them later is only
    rejected, so it never closes the sessions opened afterwards, such as the one opened with the
    new password (#275).
  - **The price** is a false alarm when the answer of a refresh is lost (the network drops after the
    server rotated the token, or the app is closed before it saves the new pair): the client still
    holds the spent token, and the user is signed out of every device at its next refresh. With the
    cookie of the web app the browser keeps the spent cookie in the same case, and every tab of that
    browser is signed out at once (ADR-0033). The tabs never cause it themselves: their refreshes
    run one at a time with the Web Locks API, each with the cookie the previous one stored.
    `api-client` makes that case possible on purpose: when a refresh fails without an answer, or
    with any error other than `401`, it keeps the tokens, because the session may still be valid,
    and sends the same refresh token at the next `401`. Otherwise it never sends a token twice: it
    shares one refresh among concurrent requests and discards the tokens on sign-out.
  - **A refresh still in flight at sign-out** does not bring the tokens back: if it answers while
    sign-out waits for it, its fresh token revokes the session; if it answers later, its tokens are
    dropped. In neither case is a rejection reported as an expired session, and a refresh is not
    sent if sign-out cleared the store while it was being read. A refresh that sign-out could not
    use to revoke the session (it answers later, or the `DELETE` itself fails) leaves a session
    alive on the server until its refresh token expires (#237).
  - **A request is only repeated with the session it was sent with.** Once that session has ended,
    because the user signed out or because its refresh was rejected, a request of that session that
    gets `401` is neither refreshed nor repeated, so it never runs as the user who signs in next,
    nor with the token the sign-out refreshed. A request sent while the sign-out waits for the
    server belongs to the session being signed out; only the sign-out's own `DELETE` is still
    repeated with a fresh token, to revoke the session. The photo upload follows the same rule, and
    so do the automatic retries of an upload on the mobile app (#259).
- **Clean-up:** a job inside the backend deletes, every day at 03:00 UTC, the refresh tokens that
  expired longer ago than `REFRESH_TOKEN_RETENTION` (`RefreshTokenCleanup`). It deletes by expiry,
  not by revocation: a revoked token is kept while it would still work, because deleting it would
  turn its reuse into an unknown token and the reuse would go unnoticed. The job assumes a single
  backend replica (ADR-0011); with more, each one would run it, which only deletes the same rows.
- **Sign-out** revokes only that session; other devices stay signed in. A disabled account loses
  every session at its next refresh, and `SessionService.revokeAllSessions` revokes every refresh
  token at once and makes it expire. In both cases the access tokens already issued keep working
  until they expire (about 15 minutes): that is the price of not checking the database on every
  request (ADR-0004).
- **Sign-in with an unknown email** still compares the password against a hash, so it takes as long
  as a wrong password and the response time does not reveal which emails have an account.
- **Forced change at the first sign-in (#165).** An account with `password_change_required` gets
  `403 PASSWORD_CHANGE_REQUIRED` and no tokens from sign-in, so the password an administrator typed
  for it never opens a session. Sign-in only says so when the password is right, after the check
  of a disabled account, so a wrong password does not reveal it. Every account an
  administrator creates has it (`POST /users`, #191), and so does the dev user `dev.newstaff`.
- **Password change** (`POST /password-changes`) is public: an account that must change its
  password has no tokens yet, so the current password is the credential.
  - **Checked like sign-in:** the same `401` for an unknown email, in a comparable time, and the
    same rate limit.
  - **All or nothing:** the new hash, the end of the obligation, the revocation of every refresh
    token of the user and the `CHANGE_PASSWORD` entry are one transaction, so a failure in any of
    them leaves the old password.
  - **Two changes at once:** bcrypt runs before the transaction, which locks the user row and checks
    that the hash is still the one checked, so of two changes with the same current password the
    second gets `401`.
  - **What it does not stop:** the access tokens already issued keep working until they expire, as
    when an account is disabled.
  - **A sign-in at the same moment (#490):** sign-in also runs bcrypt first and then locks the user
    row to open the session or the challenge. If the hash is no longer the one it checked, it gets
    `401` as a wrong password, and if the account was disabled meanwhile, the same `403
    ACCOUNT_DISABLED` as a sign-in that starts after it was disabled. A sign-in that commits first
    has its session ended and its challenge spent by the change.

### Rate limits

| Operation | Limit | Key |
| --- | --- | --- |
| `POST /sessions` and `POST /password-changes` | 5 failed attempts per 15 minutes, counted together | Email and client address |
| `POST /registrations` | 10 attempts per hour | Client address |
| `POST /mfa-verifications` | 10 wrong codes per 15 minutes, separate from the password limit; 5 wrong codes spend a challenge; and 100 consecutive wrong codes lock the code step until an administrator resets it (*Second factor*) | Account only (not the client address) |
| `GET /places` | 10 searches a minute (`urbanpulse.places.searches-per-user`), even those answered from the cache; and one call a second to Nominatim for every user together, shared with the address worker: a search waits up to a second for its turn, and one refused because the turn is further away does not count against the user | User, and the whole backend |
| `GET /attachments/{id}/content` and `GET /attachments/{id}/thumbnail` | Downloaded bytes, both counted together, whatever the storage: 500 MB a day for every user together (`urbanpulse.storage.evidence.downloads-of-everyone`), about 15 GB of the 25 GB a month of Cloudinary Free whatever the number of accounts, and 200 MB a day for each user (`downloads-per-user`), so one account cannot use up the day of everyone (ADR-0027). The download that crosses one is served; the next ones answer `429` until that day ends. Downloads at the same time all pass the check before they count, so a day can end a little over a budget | User, and the whole backend |

Past the limit the API answers `429 TOO_MANY_ATTEMPTS` with `Retry-After` (seconds, rounded up),
even for the right password. Each attempt is reserved before the password is checked, in one atomic
step, so a burst of parallel requests cannot go past the limit; a right password gives the attempts
back, so only failures add up. The limits are properties (`urbanpulse.security.sign-in-attempts.max` / `.window`,
`urbanpulse.security.sign-up-attempts.max` / `.window`).

In the deployment, nginx also limits the public identity operations (sign-up, sign-in, refresh
and password change) to 30 requests a minute per client address, with a burst of 20
(`limit_req` in `frontend/nginx.conf`). Past it, nginx answers `429` without a body of the API and
the request never reaches the backend. It only stops floods: these operations need no token, and
each sign-in checks a password hash.

Known limits:

- The download budget shared by every user trades availability for credits: three accounts that
  each spend their 200 MB use up the 500 MB of the day, and every photo then answers `429` until
  the day ends, instead of every photo answering `503` once the credits of the month run out.
- The counters live in the backend process. That is correct with one replica (ADR-0011); with more,
  each replica would allow the full limit and they would have to move to a shared store such as
  Redis (ADR-0022). A restart resets them.
- The key is the email and the address, so one address can still try 5 passwords on each of many
  emails (password spraying), and the counters of one window grow with every email tried. A global
  limit per address is the next step if that becomes a problem.
- **The client address** is the TCP peer of the backend (`getRemoteAddr()`).
  - **In development** that is the client itself, and the backend ignores any `X-Forwarded-*`
    header it sends.
  - **In the deployment Compose** the peer is nginx (ADR-0017), so
    `SERVER_FORWARD_HEADERS_STRATEGY=native` makes Tomcat take the client address from
    `X-Forwarded-For`, and the scheme, host and port of the `Location` of a `201` from
    `X-Forwarded-Proto`, `X-Forwarded-Host` and `X-Forwarded-Port` (#200). Tomcat only reads them
    from nginx: `SERVER_TOMCAT_REMOTEIP_INTERNALPROXIES` is the fixed address of `web` on the
    `internal` network (`10.203.217.10`), and the `lint` job fails if the two differ. A request
    from any other peer keeps that peer's own address, whatever headers it sends.
  - **Why a client cannot forge them:** nginx writes all four itself at the `server` level of
    `frontend/nginx.conf`, so what a client sends never reaches the backend, and it removes the
    client's `Forwarded` and `X-Forwarded-Prefix`, which the backend would trust if it ever switched
    to `server.forward-headers-strategy=framework`. The `build` job fails if a `location` sets a
    `proxy_set_header` of its own, or if a forged header reaches the backend.
  - **Who else reaches the backend:** nobody but the services of `internal`. It publishes no port,
    and `internal` gives the host no address (`gateway_mode_ipv4: isolated`), so not even a process
    on the server can call it without nginx. The trust in nginx's address alone stays as a second
    barrier: if another container ever reached the backend, its forged headers would be ignored and
    it would be limited by its own address ([deployment guide](deployment.md#networks)).
- On Docker Desktop (Windows and macOS), Docker hides the address of the devices that connect from
  outside its virtual machine, so nginx sees one address for all of them and they share the
  limits. On a Linux machine each device that connects over IPv4 arrives with its own address.
- Devices that connect over IPv6 share the limits on any machine. The Compose networks are IPv4
  only, so Docker passes those connections on through its own proxy and nginx sees the gateway of
  the network (`172.x.0.1`) for all of them. Today the clients reach the deployment by an IPv4
  address, so this only matters once its name has an IPv6 (`AAAA`) record.
- Clients behind one public address share the limits: a university wifi or some mobile operators
  share the 10 sign-ups per hour, and someone on the same network can still block a person's
  sign-in. For a demo, create the users beforehand with the `demo` dataset
  ([deployment guide](deployment.md#-shared-limits)).
- The host of the `Location` comes from the `Host` the client sent, because `server_name _`
  accepts any. A client can only change the links of its own answers, so it harms nobody today.
  Before the backend sends absolute links to other people (notifications, emails), list the
  public domain in `server_name`.

## 🔑 Second Factor

Staff accounts confirm each sign-in with a code of an authenticator app (TOTP, RFC 6238), as
[ADR-0021](adr/0021-multi-factor-authentication.md) decided (#57). The rule is enforced by the API on
the role of the account, whatever the client, so a staff account cannot sign in from the mobile
app, which has no code step.

- **Who:** the roles in `MFA_REQUIRED_ROLES`, every staff role by default, the auditor included. Citizens never get
  it: the backend refuses to start with `CITIZEN` in the list, since the mobile app has no code
  step. An empty value turns the second factor off, which only makes sense on a developer's machine; the
  backend logs a warning when it starts that way.
- **Two steps:** a right password returns `202` with a challenge and no tokens. The challenge is an
  opaque, single-use token of 256 random bits that expires after 5 minutes. The database keeps its
  SHA-256 hash only, like a refresh token, and the web app keeps the token in memory. The token pair
  is issued by `POST /mfa-verifications` once a valid code is sent, in the same transaction that
  spends the challenge.
- **Refresh:** each refresh token records whether its session was opened with a code, and a
  rotation keeps that mark. A refresh for an account whose role needs the second factor with a
  token opened without it (a session from before #57, or from before a role change or a change of
  `MFA_REQUIRED_ROLES`) refuses that token with `401` and ends it, and the user signs in again with
  a code. Other sessions of the account, such as one just opened with a code, keep working.
- **Codes:** 6 digits, SHA-1, 30-second steps; a code is valid for its step and one step on each
  side. The last step used is stored per account, so a code that was already used, or an older one,
  is refused, even with another challenge. Two verifications of one challenge at once lock the
  account and the challenge rows: one gets the tokens, the other `401 INVALID_MFA_CHALLENGE`.
- **Enrolment:** an account without a second factor gets `enrollmentRequired: true` and calls
  `POST /mfa-enrollments`, which returns the secret as an `otpauth://` URI for the QR code and as
  Base32 text. The secret belongs to that challenge until a first valid code confirms it: only then
  is it copied to the account and the `ENROLL_MFA` entry recorded, and every other open challenge of
  the account is spent. No operation returns the secret after that.
- **Secret at rest:** encrypted with AES-256-GCM (random 12-byte IV per secret) with the key of
  `MFA_ENCRYPTION_KEY`, 32 random bytes in Base64. The backend does not start without it. Losing or
  changing the key makes every stored secret unreadable: the code step of every enrolled account
  answers `500`, administrators included, so nobody can reset from the web and each account needs the
  [emergency procedure](deployment.md#-reset-the-second-factor-of-the-last-administrator) (for
  another user, the same SQL with their email and without the role condition).
- **Consecutive wrong codes (#435):** besides the limit per window (*Rate limits*), the database
  counts the wrong codes of each account in a row, across challenges, windows and restarts of the
  backend, as NIST SP 800-63B (5.2.2) asks: at most 100 consecutive failures on an authenticator.
  A valid code or a reset sets the count back to zero. The wrong code that reaches 100
  (`urbanpulse.security.mfa.max-consecutive-wrong-codes`, from 1 to 100) records `LOCK_MFA`, with the
  account as its own actor; from then on every code, right or wrong, gets
  `403 MFA_LOCKED` and spends its challenge, until an administrator resets the second factor. The
  user row is locked while a code is checked, so wrong codes sent at once all count.
- **Reset:** `POST /users/{id}/mfa-resets`, administrators only, with a reason. It clears the secret
  and the count of consecutive wrong codes, spends the open challenges, revokes every refresh token
  of the user and records `RESET_MFA` with the reason, in one transaction; an account locked while it
  was still enrolling is unlocked the same way. The user enrols again on the next sign-in. A last
  administrator who loses their phone, or whose code step is locked, follows the emergency procedure
  of the [deployment guide](deployment.md#-reset-the-second-factor-of-the-last-administrator).
- **Logs:** a wrong code is logged with the user id only. The secret, the codes and the challenge
  tokens are never written to the logs.

Known limits, also in *Accepted Risks* of the [architecture](architecture.md):

- **Trust on first use.** While an account has no second factor (after the deployment of #57, after
  a reset, and for a new account), whoever knows its password can enrol their own phone first. The
  real user's sign-in then asks for a code their app cannot give, and an administrator resets it.
- **Lock-out by whoever has the password.** The limits of wrong codes are per account and a right
  password does not give the attempts back, so someone with the password can lock the real user
  out of the code step: for up to 15 minutes with the limit per window, whose counter lives in the
  backend process like the password limit, and until an administrator resets the second factor once
  they reach 100 consecutive wrong codes (#435). The `LOCK_MFA` entry of the audit log shows when
  that happened; the password should then be changed too.
- **A password change does not ask for a code.** Whoever knows the password of a staff account can
  change it without the phone, and the real user is then locked out until an administrator gives
  them a new password; their data is still protected, because a sign-in with the new password asks
  for the code too. A password change spends the open challenges, so a sign-in started with the old
  password cannot finish. A reset does not require a new password either.

## 👑 First Administrator

Sign-up only creates citizens and staff accounts are created by an administrator (#40), so a clean
deployment gets its first administrator from a one-off admin process (#126, 12-factor XII), run
with the same image and configuration as the backend. How to run it is in
[the deployment guide](deployment.md#-create-the-first-administrator).

- The name, email and password come from `BOOTSTRAP_ADMIN_NAME`, `BOOTSTRAP_ADMIN_EMAIL` and
  `BOOTSTRAP_ADMIN_PASSWORD`, never from the code or the repository, and follow the rules of
  sign-up. The process never prints the password.
- It is idempotent: when an enabled administrator exists, it changes nothing and does not check the
  values. When the email belongs to another account, it fails without promoting it, since that
  would give the role to whoever signed up with the email first.
- It only runs with the `bootstrap-admin` profile; a normal start of the backend never runs it.
- Its audit entry is `CREATE_USER` with the new administrator as its own actor, because
  `actor_id` is required and no administrator exists yet, and `"origin": "BOOTSTRAP"` in `after`.
  No other action records an account as the actor of its own creation.
- The administrator is not obliged to change the password of the environment, but can with
  `POST /password-changes`. Remove it from the environment once the account exists.

## 📜 Audit Trail

Administrative actions and relevant decisions are recorded in `audit_log` (RF18): who (`actor_id`),
when (`instant`, UTC), what (`action`), on which record (`target_type`, `target_id`) and `details`,
a JSON object with the values the change replaced and the ones it set:
`{"before": {"role": "TECHNICIAN"}, "after": {"role": "MUNICIPAL_OPERATOR"}}`. It is domain data, not
an operational log: the application logs on stdout never replace it.

| Action | Recorded by |
| --- | --- |
| `CREATE_USER`, `UPDATE_USER`, `CHANGE_ROLE`, `DISABLE_USER`, `ENABLE_USER` | User management (#40) |
| `CHANGE_PASSWORD` | Password change (#165), with the account as its own actor: only its owner knows the password. `details` holds `passwordChangeRequired`, never a password or hash |
| `CLASSIFY_INCIDENT` | Incident classification (#47) |
| `MERGE_INCIDENT` | An operator merges a duplicate incident into another one (#336, [ADR-0029](adr/0029-citizen-reports-and-normalized-incidents.md)), on the merged incident: `before` holds its `status`, `after` the `status` `MERGED`, the `mergedIntoId` of the incident that remains, the `reason` and how many reports moved (`reportsMoved`). The two history entries of the merge are not derived as `CHANGE_INCIDENT_STATUS`: this entry is the one of the merge |
| `ENROLL_MFA` | The first valid code of an enrolment (#57), with the account as its own actor. `details` never holds the secret |
| `RESET_MFA` | An administrator resets a user's second factor (#57), which also unlocks a code step locked by wrong codes (#435); `after` holds the `reason` |
| `LOCK_MFA` | The wrong code that reaches the limit of consecutive wrong codes locks the code step (#435), with the account as its own actor; `after` holds `consecutiveWrongCodes`, never a code |
| `CREATE_USER` (`"origin": "BOOTSTRAP"`) | The one-off process that creates the first administrator (#126) |
| `CHANGE_INCIDENT_STATUS`, `ASSIGN_INCIDENT`, `COMMENT_INCIDENT`, `REQUEST_INCIDENT_INFORMATION` | Nobody: the read derives them from the status changes, assignments and comments of the incidents (#355), see below. `AuditService.record` refuses them |

Staff read one part of the trail: the classification changes of an incident
(`GET /incidents/{id}/classification-changes`, #47) are its `CLASSIFY_INCIDENT` entries, read with
no second copy, for operators, administrators and the technician assigned to it. They show only the
category, the priority and its justification, and the actor's id and name. The rest of the trail is
for administrators and auditors (`listAuditEntries`, #41, #355).

Rules for code that records an entry:

- **Same transaction as the change.** Call `AuditService.record` from inside the transaction of the
  use case. It refuses to run without one (`Propagation.MANDATORY`), so a change and its entry are
  committed or rolled back together.
- **No secrets or unneeded personal data in `details`.** Record identifiers and domain values (a
  role, a priority, a category id), never a password, hash, token, email or name. `record` only
  accepts scalar values, so a whole entity cannot be recorded by mistake. A field that had no value
  is recorded as `null`, not left out.
- **Append-only.** Nothing updates or deletes an entry: the entity is immutable (no `UPDATE`), the
  repository has no `delete`, and a trigger (migration V8) rejects `UPDATE`, `DELETE` and
  `TRUNCATE` on the table. For the same reason an `AuditAction` constant is never renamed or removed.

Administrators and auditors read the whole trail through `GET /audit-entries`, its aggregates
through `GET /audit-statistics` (#358), and the *Audit log* screen (#41, #355). The auditor reads
nothing else: every other operation answers it `403`, except those open to every signed-in user (see
*Permission Matrix*).
The listing shows each actor's and record's current name, read with the page, so the entries
themselves never need to store a name.

The listing reads the view `audit_entry` (migration V28), which joins `audit_log` with the changes
of the incidents, so the incidents module keeps no second copy of them (#355):

- **Status change** (`CHANGE_INCIDENT_STATUS`): one entry per row of `status_change`, with the
  incident as target. `before` holds the previous status, empty for the creation of the incident;
  `after` holds the new status and `reasonGiven`.
- **Information request** (`REQUEST_INCIDENT_INFORMATION`): the `status_change` row of an
  information request, where the status stays `REPORTED`. Its `before` and `after` are empty: the
  action says what happened, and the request always has a reason.
- **Assignment** (`ASSIGN_INCIDENT`): the `status_change` row whose new status is `ASSIGNED`.
  `before` holds the previous status and `after` holds `status` (`ASSIGNED`), `departmentId`,
  `technicianId` when there is one, and `teamGiven`. The read adds `departmentName` and
  `technicianName`, their current names, so the auditor can name them without reading
  `/departments` or `/users`; a record that no longer exists has no name. They are the only names
  in the details and are not stored.
- **Comment** (`COMMENT_INCIDENT`): one entry per comment, with its author as actor. `after` holds
  only `internal`.
- **No free text.** The derived entries never carry the reason, the team or the text of a comment,
  only whether the reason or the team was given. The reasons of a resolution and of a reopening are
  internal notes, and the others may hold personal data, so the audit shows *that* a reason was
  given, never the reason itself. The free text that does appear is the title of the incident,
  as the label of an incident target; the `priorityReason` of a classification
  (`CLASSIFY_INCIDENT`, written to `audit_log`); the `reason` of `RESET_MFA`; and the `reason` of
  `MERGE_INCIDENT`, which only operators and administrators write and the citizen never reads
  ([ADR-0029](adr/0029-citizen-reports-and-normalized-incidents.md)).
- **The citizen's name.** The auditor reads a citizen's name, the only personal data of a citizen
  the trail stores besides what the citizen wrote in an incident title, in these entries:
  - the creation of each incident (`CHANGE_INCIDENT_STATUS` with an empty `before`), where the
    citizen who reported it is the actor;
  - `CHANGE_PASSWORD` of a citizen, where the citizen is the actor and the target;
  - `UPDATE_USER`, `DISABLE_USER` and `ENABLE_USER` on a citizen, where the citizen is the target.

  Filtering by a citizen as actor (`actorId`) lists the incidents that citizen reported, with their
  titles, and their password changes. The name is needed to tell who did what, which is what the auditor checks.
- Administrators and auditors read the same entries and details.

Known limits:

- The trigger guards against mistakes, not against someone with the database owner or superuser
  account, who can disable it. Separate database roles for migrations and for the application would
  close that gap.
- A user who appears in an entry can no longer be deleted: the actor's foreign key and the trigger
  stop it. Accounts are disabled instead (#40); erasing personal data on request would need its own
  procedure.

## 🚫 Errors

The token and role checks answer before Spring MVC reads anything of the request (body,
parameters, path variables, the multipart upload, `Content-Type` or `Accept`). The firewall refuses
a header value or a parameter name when it is read, which may be inside Spring MVC;
`ApiExceptionHandler` passes that refusal on to the same handler. Every one of these answers has
the contract's Problem Details body (`application/problem+json`):

| Status | When | `detail` |
| --- | --- | --- |
| `400` + `MALFORMED_REQUEST` | The firewall refuses the request: a path with `//`, `;` or `%2F`, a parameter name with a control character, or a header value it refuses when it is read | The same text for every cause, and no `instance`: the refused path is not echoed back |
| `401` + `WWW-Authenticate: Bearer` | No token, malformed, wrong signature or type, expired, wrong issuer, unknown role or missing claim | The same text for every cause, so a client cannot probe which check failed |
| `403` | Valid token, but the role does not allow the action, or the operation has no rule (deny by default, see the [permission matrix](#-permission-matrix)) | — |

So a role that may not call an operation gets `403` before any `400`, `413`, `415` or `422` its
request would get, and learns nothing of what a valid request looks like (#286). The `401` comes
before the `403`.

When the role allows the action but the resource is not the caller's (an incident they did not
report, or that is not assigned to them), the service answers `404`, as if it did not exist, so the
API does not reveal which ids exist. The contract says so in each operation.

Sign-up, sign-in, refresh and the password change run in their own filter chain without token validation: a client that
sends its expired access token along with the refresh request still gets the refresh.

## 🍪 CSRF

CSRF protection is disabled in `SecurityConfig` on purpose. A cross-site request forgery works
because the browser attaches a site's cookies to any request sent to it, even from another site's
page. Only two endpoints read something the browser sends by itself, and they check where the
request comes from:

- The access token travels in the `Authorization` header, which only our own client code adds. A page
  on another origin cannot read the token nor add the header to a request to the API.
- The only cookie is the refresh token of the web app
  ([ADR-0033](adr/0033-web-refresh-token-in-an-httponly-cookie.md)). Only `refreshSession` and
  `deleteCurrentSession` read it, and a request with the cookie whose `Origin` is not the API's own
  origin (the scheme, host and port the request reached, from nginx's `X-Forwarded-*` in the
  deployment), or that has no `Origin`, gets `403 FOREIGN_ORIGIN` and rotates or revokes nothing.
  `SameSite=Strict` already keeps the browser from sending it with a request started by another
  site. `createSession` also receives it, because of its path, and ignores it. `SessionCookieIT`
  checks the cookie and the `Origin` check.
- There is no HTTP session: the filter chains are stateless. `JwtAuthenticationIT` sends the
  cookie, with a foreign `Origin`, to every mapped operation of the API, and checks that no endpoint
  outside `/api/v1/sessions` and `createMfaVerification` sets a cookie, that only the refresh and the
  sign-out read it, and that no request rotates or revokes it, so a change that adds another one
  breaks a test.

Static analysis flags the disabled protection anyway (CodeQL `java/spring-disabled-csrf-protection`):
it cannot see that the only cookie is read by two endpoints that check the `Origin`. The alert is
dismissed with a link to this section.

> [!IMPORTANT]
> **Any other credential in a cookie**, or another endpoint that reads the refresh token cookie,
> is open to CSRF. That change needs a new ADR and the same protection (`SameSite=Strict` plus the
> check of the `Origin` header) for those endpoints, in the same pull request.

## 💾 Browser Storage

The web app keeps the access token in memory only (`SessionContext`), never in `localStorage` or
`sessionStorage`, where any script of the page could read it. In a secure context the refresh token
is not in the page at all: it is in the `HttpOnly` cookie of
[ADR-0033](adr/0033-web-refresh-token-in-an-httponly-cookie.md), which no script reads, so a reload
or a new tab restores the session from it. On plain HTTP outside `localhost` both tokens stay in
memory, and a reload asks for sign-in again. A script running in the page (XSS) can still use the
session while the page is open, but it cannot take the refresh token to another machine. The challenge of a sign-in with a
second factor and the secret of an enrolment are kept in memory too, and only while that sign-in
lasts. The only things it writes there are
whether a sign-out with the cookie is still to finish (`urbanpulse.sign-out-pending`, only `true`,
#310; see *Sessions and Passwords*), which parts of the map screen each user folded or opened, under a key with the user's id
(`urbanpulse.map-preferences.<user id>`, #177), and the filters each user last used on the inbox,
the work queue and the map (`urbanpulse.list-filters.<list>.<user id>`, #263), and whether the
side panel is folded (`urbanpulse.side-panel-collapsed`, #381), which is one choice for the
browser, not per user. The values hold no
personal data and the API never reads them: the text search of the map (#266), which is free text,
is never kept there. They stay after sign-out because they are only a layout
and a convenience, so on a shared browser the storage keeps the ids of the users who opened those
screens there. If the browser refuses its storage, the screen works with the defaults.

## 📤 Data Sent Outside

Two public services receive data, never while a report is saved: Nominatim receives the position
of every new report after it is saved, and Open-Meteo receives only the 20 fixed points of a grid,
on a schedule, never the position of a report. The backend calls Nominatim once per incident, again only after a failed call,
and Open-Meteo once every `WEATHER_GRID_INTERVAL`. Both calls go over HTTPS, and in the deployment
only through `egress-proxy`, which sees the host name and not the request.

| Service | What it receives | Why | How to turn it off |
| --- | --- | --- | --- |
| Open-Meteo (`api.open-meteo.com`, [ADR-0018](adr/0018-weather-and-traffic-providers.md), [ADR-0028](adr/0028-weather-grid-and-malaga-open-data.md), #307, #451) | The latitude and longitude of the 20 fixed points of the grid over Málaga, in one request every `WEATHER_GRID_INTERVAL` | The weather of the grid, from which each incident takes its nearest point | `WEATHER_ENRICHMENT_ENABLED=false` |
| Nominatim of OpenStreetMap (`nominatim.openstreetmap.org`, [ADR-0002](adr/0002-open-street-map.md), #375, #179) | The latitude and longitude of the report; the text of an address search of the report form, never who searched it; and a `User-Agent` that names the application, as its usage policy asks | The normalized address at the position; the places of Málaga that match the search | `ADDRESS_ENRICHMENT_ENABLED=false` stops both: the address of the reports, and the search, which then answers `503` without calling Nominatim. On, the search is called only by a citizen who submits it |

Neither receives anything else: no title, description, photo, account, token or IP address of the
citizen, and no identifier of the incident. The photos go to the storage of *Evidence Storage*,
never to these services. A position alone can still point to a home, so the
backend never writes the position of a report to its logs: the errors of the Nominatim calls name
the kind of failure, never the URL that holds the coordinates. The grid job logs its own failures
with the window of steps it asked for. With a variable set to `false` the backend calls nothing, and new
incidents keep their weather or address pending ([deployment guide](deployment.md)).

The backend also downloads the district and neighbourhood polygons from the Málaga open data portal
(`datosabiertos.malaga.eu`, [ADR-0028](adr/0028-weather-grid-and-malaga-open-data.md), #350), on its
own schedule and through `egress-proxy` too. It sends nothing about any user or incident: only the
path of the file and the `ETag` of the copy it has. For that host alone the backend trusts the root
of the FNMT, the authority of the portal's certificate, which the JDK does not include; the other
services keep the trust of the JDK ([datasets](datasets.md#-district-and-neighbourhood-polygons)).

## 📷 Evidence Storage

The photos and their thumbnails are stored outside the database, where `STORAGE_PROVIDER` says:
the `evidence_data` volume or Cloudinary ([ADR-0027](adr/0027-evidence-in-an-external-image-service.md),
[deployment guide](deployment.md#-move-the-photos-to-cloudinary)). A photo may show a face, a
number plate or a position, so it is treated as personal data:

- **No URL of the provider leaves the backend.** Cloudinary stores each photo as an
  `authenticated` asset, which it only delivers through a URL signed with the account's secret.
  The backend checks the permission first, in a short read-only transaction, then builds that URL
  for one call, reads the bytes and sends them itself with `Cache-Control: no-store`. The URL is
  never returned, stored or logged: the errors of the adapter name the operation and the key, and
  the type of a network failure, never a URL. A photo the caller may not see answers `404` before
  the provider is asked anything.
- **Keys.** Every key is a random UUID generated by the server, the same in every storage, under a
  folder of the account fixed per environment (`CLOUDINARY_PREFIX`: `urbanpulse/evidence` in the
  deployment, `urbanpulse/development` in development, so the cleanup of one never lists the photos
  of the other); a key in any other form is refused before
  any call, so user input never names a file or an asset.
- **The secret.** `CLOUDINARY_API_SECRET` signs every call and reads or deletes every photo. It
  lives only in the host's `.env`, reaches only the backend and the processes that read or write
  the photos (`generate-thumbnails`, `copy-evidence`, `clean-evidence`; never `bootstrap-admin`,
  which the `lint` job checks), is never logged, and is never in a `VITE_*` or `EXPO_PUBLIC_*` variable. If it leaks, rotate it in the
  Cloudinary console and update `.env`. The account holds only UrbanPulse and has multi-factor
  sign-in.
- **Where the data is.** Cloudinary Free stores the photos in the US under the terms of a free
  plan: only test photos while it is the provider. Before any real citizen's photo, they move to
  storage in the EU with the copy process.
- **Limits before the provider.** The backend refuses a file over `EVIDENCE_MAX_FILE_SIZE`
  (10,000,000 bytes, `413`), a type other than JPEG, PNG or WebP by its content, and an image over
  25 megapixels by its header (`422`), before anything is stored; Cloudinary would refuse the last
  two itself.
- **The network.** In the deployment the backend reaches only `api.cloudinary.com` and
  `res.cloudinary.com` through `egress-proxy`, like the other external services.

## 🧮 Permission Matrix

Paths are relative to `/api/v1`. **Public** means no token. A role in the cell can call the
operation; the note says when the answer also depends on the resource. A role not listed gets `403`.

The security filters enforce the role columns, one rule per operation in `ApiAuthorizationRules`
(`backend/src/main/java/es/uma/urbanpulse/shared/security`), and the public operations in
`SecurityConfig`. Under `/api/v1` a request that matches no rule is refused to every role (deny by
default): an endpoint added without its rule answers `403`. So does a method an operation does not
have, such as `DELETE /incidents/{id}`, `HEAD` or `OPTIONS`, instead of `405`, and a path no rule
matches, such as `/api/v1/nothing`, instead of `404`. A path that a rule matches still reaches
Spring MVC: `GET /incidents/` matches `/incidents/*` with an empty segment, so a role it allows gets
`404`.

| Operation | Public | CITIZEN | MUNICIPAL_OPERATOR | TECHNICIAN | ADMINISTRATOR | ANALYST | AUDITOR |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `POST /registrations` | ✓ | | | | | | |
| `POST /sessions` | ✓ | | | | | | |
| `POST /sessions/refresh` | ✓ | | | | | | |
| `POST /password-changes` | ✓ | | | | | | |
| `POST /mfa-enrollments` | ✓, the challenge is the credential | | | | | | |
| `POST /mfa-verifications` | ✓, the challenge and the code are the credentials | | | | | | |
| `DELETE /sessions/current` | | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /users/me` | | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /users/me/notification-settings`, `PATCH /users/me/notification-settings` | | ✓, their own | | | | | |
| `POST /push-tokens` | | ✓, only while the session of the access token is active; a token another user holds moves to them, since the value is the credential; at most 5 per citizen, a 6th deletes the one registered first ([Accepted Risks](architecture.md#-accepted-risks)) | | | | | |
| `POST /push-token-deletions` | | ✓, any token by its value, with no proof of holding the phone ([Accepted Risks](architecture.md#-accepted-risks)) | | | | | |
| `GET /users` | | | | | ✓ | | |
| `POST /users` | | | | | ✓, staff roles only | | |
| `GET /users/{id}` | | | | | ✓ | | |
| `PATCH /users/{id}` | | | | | ✓, staff roles only, not their own role or account | | |
| `POST /users/{id}/mfa-resets` | | | | | ✓ | | |
| `GET /categories` | | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `GET /departments` | | | ✓ | ✓ | ✓ | | |
| `GET /technicians` | | | ✓ | | ✓ | | |
| `GET /districts` | | | ✓ | ✓ | ✓ | | |
| `GET /incidents` | | own | ✓ | assigned | ✓ | | |
| `POST /incidents` (deprecated, ADR-0029) | | ✓ | | | | | |
| `GET /incidents/{id}` | | own | ✓ | assigned | ✓ | | |
| `PATCH /incidents/{id}` | | | ✓ | | ✓ | | |
| `GET /incidents/{id}/classification-changes` | | | ✓ | assigned | ✓ | | |
| `GET /incidents/{id}/status-changes` | | own, citizen view | ✓ | assigned | ✓ | | |
| `POST /incidents/{id}/validation` | | | ✓ | | ✓ | | |
| `POST /incidents/{id}/rejection` | | | ✓ | | ✓ | | |
| `POST /incidents/{id}/information-requests` | | | ✓ | | ✓ | | |
| `POST /incidents/{id}/assignments` | | | ✓ | | ✓ | | |
| `POST /incidents/{id}/acceptance` | | | | assigned | | | |
| `POST /incidents/{id}/resolution` | | | | assigned | | | |
| `POST /incidents/{id}/closure` | | | ✓ | | ✓ | | |
| `POST /incidents/{id}/reopening` | | | ✓ | | ✓ | | |
| `POST /incidents/{id}/merge` | | | ✓ | | ✓ | | |
| `GET /incidents/{id}/merge-suggestions` | | | ✓ | | ✓ | | |
| `GET /incidents/{id}/reports` | | | ✓ | assigned | ✓ | | |
| `GET /reports`, `POST /reports` | | own | | | | | |
| `GET /reports/{id}`, `GET /reports/{id}/status-changes` | | own, citizen view | | | | | |
| `GET /reports/{id}/attachments` | | own, only their photos | | | | | |
| `POST /reports/{id}/attachments` | | own, only while its incident is `REPORTED` | | | | | |
| `GET /incidents/{id}/attachments` | | own, only their photos | ✓ | assigned | ✓ | | |
| `POST /incidents/{id}/attachments` | | own, only while `REPORTED` | ✓ | assigned | ✓ | | |
| `GET /attachments/{id}/content` | | own, only their photos | ✓ | assigned | ✓ | | |
| `GET /attachments/{id}/thumbnail` | | own, only their photos | ✓ | assigned | ✓ | | |
| `GET /incidents/{id}/comments` | | | ✓ | assigned | ✓ | | |
| `POST /incidents/{id}/comments` | | | ✓ | assigned | ✓ | | |
| `GET /incidents/{id}/urban-context` | | | ✓ | assigned | ✓ | | |
| `GET /incident-locations` | | | ✓ | assigned | ✓ | | |
| `GET /incident-statistics` | | | ✓ | assigned | ✓ | | |
| `GET /audit-entries` | | | | | ✓ | | ✓ |
| `GET /audit-statistics` | | | | | ✓ | | ✓ |
| `GET /incident-reports` | | | | | ✓ | ✓ | |
| `GET /places` | | ✓ | | | | | |

User management is for administrators only. They cannot change their own role or disable their
own account, nor give a staff role to a citizen account or the reverse (`422`). Nor can they
disable a technician, or change the technician's role, while an incident `IN_PROGRESS` is assigned
to them, because only that technician can resolve it ([ADR-0020](adr/0020-incident-lifecycle-transitions.md)):
the `422` lists the first five titles, which an administrator can read anyway. The acceptance of an
incident and the change of the account lock the technician's row, so they never pass each other,
and a disabled technician whose access token has not expired yet can no longer accept or resolve
(`409`, #274). Two administrators who demote or disable each other at the same time can
still leave none enabled: the `bootstrap-admin` profile then creates one again, because it only
runs when no enabled administrator exists. A role change or a disabled account reaches the access
tokens already issued at their next refresh, at most one access token lifetime later (ADR-0004).

Outside `/api/v1` only `/actuator/health/**`, `/actuator/prometheus` and the API documentation
(`/openapi.yml`, `/swagger-ui.html`, `/swagger-ui/**`, `/v3/api-docs/**`) are public.
`/actuator/prometheus` gives Prometheus the backend's metrics for the load tests
(`backend/load-tests/practice/README.md`): counts and timings per endpoint, the JVM and the
connection pool, without request data or user identifiers. It is only reachable where the
backend's port is: `127.0.0.1` when the development Compose runs the backend, and the Compose
network in the deployment, whose nginx does not proxy `/actuator`. A backend started from the IDE
or with `./mvnw spring-boot:run` listens on every interface of the machine, so other devices of the
same network can read the metrics too (nothing more, since the rest still needs a token).

"own" and "assigned" are checked by the service with the data of the resource, not by the role:
being authenticated or knowing an id never gives access to an incident (see `AGENTS.md`, section 6).
Listings only return the caller's incidents; reading one that is not theirs answers `404`. The
filters of `GET /incidents` apply inside that scope, so they never widen it. A `CITIZEN` may only
filter by `status` and search with `q` (#266), which only read their own reports: any other filter
answers `403`, because ignoring it would give a misleading list
and accepting `priority` would reveal a staff-only value by trying values. A photo follows the rule
of its incident: the id of an attachment is not a public URL, and a photo of an incident the caller
may not see answers `404` too, and the backend sends the bytes itself, so no URL of the storage
is ever a way around this check (ADR-0027, *Evidence Storage*). A `CITIZEN` only lists and downloads the photos they
uploaded themselves: a photo that staff add while working may show a number plate, the inside of a
shop or a person, so it stays with the staff of the incident, and asking for it by its id answers
`404` like any photo the caller may not see (#284). The thumbnail of each incident in the
citizen's listing, `thumbnailAttachmentId`, follows the same rule: it is the first photo the
citizen uploaded, never one added by staff, and `null` when they uploaded none (#279). The small
version of a photo (`GET /attachments/{id}/thumbnail`, #423) is checked exactly as its photo, with
the same `404` and the same headers, and is stored through `StorageService` under its own key, never
as a public URL. Two accepted
limits remain: a citizen who uploads a file byte-identical to a staff photo of the same incident
gets that photo's metadata back as a retry, its `fileName` included, which is the name it had on
the staff member's device (they already hold its content, which in practice only happens when staff uploaded a photo that came from
that citizen), and the staff photos count towards
`EVIDENCE_MAX_FILES_PER_INCIDENT`, so the `422` for too many photos may tell a citizen that there
are photos they do not see, never what they show. The `Idempotency-Key` of `POST /incidents`
belongs to the citizen who sent it: the same key sent by another citizen creates an incident of
their own, so knowing someone else's key never returns their incident (#289).

## ➕ Protecting a New Endpoint

1. Add the operation to the matrix above and to `docs/api/openapi.yml` (`401`, and `403` when the role
   matters).
2. If the operation must be public, add it to `PUBLIC_API_POSTS` in `SecurityConfig` and mark it
   with `security: []` in the contract.
3. Otherwise add its rule to `ApiAuthorizationRules`: one line with the method and the path, next
   to the other operations of its resource, such as
   `auth.requestMatchers(POST, API + "/incidents/*/closure").hasAnyRole(OPERATORS)`, or
   `authenticated()` when every role may call it. Without the rule the operation answers `403` to
   everyone (deny by default). A path that another rule also matches, such as `/users/me` and
   `/users/*`, goes first. The rule is checked in the security filters, before Spring MVC reads the
   request, so the controller needs no role annotation.
4. Read the caller with `@AuthenticationPrincipal AuthenticatedUser user` and pass `user.id()` and
   `user.role()` to the service, which checks the relationship with the resource.
5. In the integration tests, `@Import(TestTokens.class)` and send `tokens.bearer(Role.X)` (or
   `tokens.bearer(userId, Role.X)` for an existing user): one test per allowed role and at least one
   for a role that gets `403`, plus one without a token (`401`). Add the operation to
   `RoleBeforeEveryOperationIT` with a refused role and an invalid input, so its `403` comes before
   the `400` or `422`, and add its row of the matrix to `RoleMatrixIT`, which calls it with every
   role. `RoleMatrixIT` compares its rows with the operations Spring MVC maps, so it fails while
   the new operation has no row.

A global `@RestControllerAdvice` must not catch `AccessDeniedException`, `AuthenticationException`
or `RequestRejectedException` (for example through a handler for `Exception`): rethrow them. A
service that refuses an action throws `AccessDeniedException` (a citizen who filters by a staff
filter), and the security filters write its `403` after the exception leaves the controller. The
firewall throws `RequestRejectedException` when Spring MVC reads a header value or a parameter name
it refuses, and its handler writes the `400`. If an advice catches either first, the client gets
`500`.

## 🚨 Security Findings

Every alert that GitHub raises on this repository gets a row here: code scanning (CodeQL) and
Dependabot. The row goes in the pull request that fixes or dismisses the alert, so the reason stays
in the repository and not only in the alert. A dismissed alert links to its row or to the section
that explains it.

A vulnerability reported privately ([security policy](../SECURITY.md)) is added only once its fix
is released: before that, a row would make it public.

| Alert | Rule | Where | Severity | Outcome | Why | Pull request |
| --- | --- | --- | --- | --- | --- | --- |
| [#1](https://github.com/Dalibex/urban-incidence-manager/security/code-scanning/1) | CodeQL `java/spring-disabled-csrf-protection` | `shared/security/SecurityConfig.java` | High | Dismissed, false positive | The only cookie, the refresh token of the web app, is read by two endpoints that refuse a foreign `Origin`, with `SameSite=Strict` ([CSRF](#-csrf), ADR-0033) | #310 |
| [#2](https://github.com/Dalibex/urban-incidence-manager/security/code-scanning/2) | CodeQL `js/polynomial-redos` | `frontend/packages/api-client/src/session.ts` | High | Fixed before the merge | `/\/+$/` backtracks quadratically on a long run of slashes in the API base URL; a loop removes the trailing slashes instead | #97 |
| [#3](https://github.com/Dalibex/urban-incidence-manager/security/code-scanning/3) | CodeQL `js/incomplete-multi-character-sanitization` | `docs/architecture/drawio/generate.mjs` | High | Fixed before the merge | A regular expression stripped tags to measure the legend of each page. Not exploitable: the generator writes that text itself and only uses its length. The legend is now built from plain text, so nothing strips tags | #154 |
| [#4](https://github.com/Dalibex/urban-incidence-manager/security/code-scanning/4), [#5](https://github.com/Dalibex/urban-incidence-manager/security/code-scanning/5) | CodeQL `js/insecure-randomness` | `backend/load-tests/practice/lib.js` | High | Dismissed, used in tests | `Math.random()` places the incidents that the k6 load tests create at a random point of Málaga. CodeQL reads latitude and longitude as sensitive, but the value is test data sent to a development backend: it is no password, token or identifier, and nothing is gained by predicting it | #298 |
| Dependabot [#1](https://github.com/Dalibex/urban-incidence-manager/security/dependabot/1), [#4–#14](https://github.com/Dalibex/urban-incidence-manager/security/dependabot?q=package%3Anode-forge) | Twelve `node-forge` advisories | `frontend/pnpm-lock.yaml`, through `@expo/cli` | High | Fixed, updated to 1.4.2 | Version 1.4.0 had twelve published advisories, RSA signature verification among them; 1.4.2 is past every patched version | #158 |
| Dependabot [#2](https://github.com/Dalibex/urban-incidence-manager/security/dependabot/2) | `zod` advisory | `frontend/pnpm-lock.yaml`, through `@expo/cli` | High | Fixed, `expo` updated to 58.0.23 | `zod` 3 can exhaust memory while validating oversized collections. Only the Expo development tooling used it, and `@expo/cli` 58.1.19 no longer depends on it | #252 |
| Dependabot [#15](https://github.com/Dalibex/urban-incidence-manager/security/dependabot/15), [#17](https://github.com/Dalibex/urban-incidence-manager/security/dependabot/17) | `glob` and `minimatch` advisories | `frontend/pnpm-lock.yaml`, through Jest, ESLint and the Expo tooling | Medium | Fixed, overridden to `glob` 14 and `minimatch` 11 in `frontend/pnpm-workspace.yaml` | The fixes are only in a major version those tools do not ask for yet, so the overrides move only the vulnerable ranges up. Remove each one once Jest, ESLint and Expo require the fixed version | #252 |
| Dependabot [#22](https://github.com/Dalibex/urban-incidence-manager/security/dependabot/22) | `glob` advisory | `frontend/pnpm-lock.yaml`, through `@expo/cli` | Medium | Fixed, updated to 14.0.7 | `ignore` patterns lacked the brace expansion limit that `pattern` has. Only the Expo development tooling uses this version, through the override of the row above, not the apps | #478 |
| Dependabot [#18–#21](https://github.com/Dalibex/urban-incidence-manager/security/dependabot?q=package%3Anode-forge) | Four `node-forge` advisories | `frontend/pnpm-lock.yaml`, through `@expo/cli` | Medium | Fixed, updated to 1.4.3 | Two crashes of the TLS client, a ReDoS in the header parsing of `forge.http` and an Ed25519 signature check; only the Expo development tooling uses `node-forge`, not the apps | #248 |
| Dependabot [#27](https://github.com/Dalibex/urban-incidence-manager/security/dependabot/27), [#28](https://github.com/Dalibex/urban-incidence-manager/security/dependabot/28) | `ws` advisory | `frontend/pnpm-lock.yaml`, through the React Native and Expo development server and `jsdom` | High | Fixed, updated to 7.5.14 and 8.23.1 | A peer could exhaust the memory by sending pings that are all answered with pongs. Only the development server on the developer machine and the web tests use `ws`, not the apps | #483 |
| Dependabot [#24](https://github.com/Dalibex/urban-incidence-manager/security/dependabot/24), [#26](https://github.com/Dalibex/urban-incidence-manager/security/dependabot/26) | Two `minimatch` advisories | `frontend/pnpm-lock.yaml`, through ESLint, `glob`, Jest and the Expo tooling | High | Fixed, updated to 11.0.9 | Long wildcard patterns compile in quadratic time, and `minimatch.escape()` can match more or less than its input. Only development tools use it, with the patterns of the repository; the override of #15 and #17 already reaches 11.0.9 | #483 |
| Dependabot [#29](https://github.com/Dalibex/urban-incidence-manager/security/dependabot/29) | `terser` advisory | `frontend/pnpm-lock.yaml`, through Vite and `metro-minify-terser` | Medium | Fixed, updated to 5.51.4 | The `sourcesContent` of an input source map could leak into the output. The builds minify the repository's own code, which is already public | #483 |
| Dependabot [#30](https://github.com/Dalibex/urban-incidence-manager/security/dependabot/30) | `node-forge` advisory | `frontend/pnpm-lock.yaml`, through `@expo/cli` | Low | Fixed, updated to 1.4.4 | RSA multi-prime private keys were read as two-prime keys, and their signatures leak a factor of the modulus. Only the Expo development tooling uses `node-forge`, not the apps | #483 |
| Dependabot [#3](https://github.com/Dalibex/urban-incidence-manager/security/dependabot/3) | `deepmerge` advisory | `frontend/pnpm-lock.yaml`, through `jest-config` | Low | Dismissed, tolerable risk | `mergeObject()` can poison the prototype of the object it returns. Only Jest uses it, to merge its own configuration when it runs the mobile tests on a developer machine or in CI: no app bundle and no input from users reach it. There is no patched version | #294 |
| Dependabot [#23](https://github.com/Dalibex/urban-incidence-manager/security/dependabot/23) | `cross-spawn` advisory | `frontend/pnpm-lock.yaml`, through `@expo/spawn-async` of the Expo CLI | Critical | Fixed, updated to 7.1.2 | On Windows, the arguments of a batch file could run other commands. Only the Expo development tooling uses `cross-spawn`, not the apps; 7.1.1 also quotes every command run through `cmd.exe`, and the Expo CLI still runs `pnpm`, `npx` and `git` and starts Metro on Windows | #477 |
| Dependabot [#33](https://github.com/Dalibex/urban-incidence-manager/security/dependabot/33) | `vite` advisory | `frontend/apps/web/package.json` and `frontend/pnpm-lock.yaml` | Critical | Fixed, updated to 8.3.7 | A request to a development server open to the network could run code on the machine that runs it. `pnpm dev:web` answers only on `localhost`, but `pnpm dev:web --host`, which the phone setup uses, opened it to the network. The deployment is not affected: nginx serves the build | #508 |
| Dependabot [#36](https://github.com/Dalibex/urban-incidence-manager/security/dependabot/36) | `parse5` advisory | `frontend/pnpm-lock.yaml`, through `jsdom` | High | Fixed, overridden to 8.1.1 in `frontend/pnpm-workspace.yaml` | Two consecutive low surrogates in the HTML crash the parser. Only `jsdom` uses `parse5`, in the web tests and through Jest, not the apps. The `jsdom` 26 of Jest asks for `parse5` 7, which has no fix. Remove the override once Jest uses a `jsdom` that asks for the fixed version | #508 |
| Dependabot [#31](https://github.com/Dalibex/urban-incidence-manager/security/dependabot/31) | `minimatch` advisory | `frontend/pnpm-lock.yaml`, through ESLint, `glob`, Jest and the Expo tooling | Low | Fixed, updated to 11.0.10 | A `__proto__` key in the options could change the result that other callers get for the same pattern. Only development tools use it, with the patterns and options of the repository | #508 |
| Dependabot [#37–#39](https://github.com/Dalibex/urban-incidence-manager/security/dependabot?q=package%3Anode-forge) | Three `node-forge` advisories | `frontend/pnpm-lock.yaml`, through `@expo/cli` | High | Fixed, updated to 1.5.0 | `forge.http` compared the host only with the common name of a certificate and ignored its alternative names, and two kinds of names escaped the name constraints of a certificate authority. Only the Expo development tooling uses `node-forge`, not the apps | #508 |
| Dependabot [#34](https://github.com/Dalibex/urban-incidence-manager/security/dependabot/34), [#40](https://github.com/Dalibex/urban-incidence-manager/security/dependabot/40) | `semver` advisory | `frontend/pnpm-lock.yaml`, through Babel, ESLint, Jest and the React Native and Expo tooling | Medium | Fixed, updated to 6.3.2 and 7.8.6 | A very long version range takes quadratic time to parse. GitHub dismissed both alerts by itself because they are development dependencies. Those tools only read the ranges of the installed packages, and `semver` is not in the bundles of the apps | #508 |
