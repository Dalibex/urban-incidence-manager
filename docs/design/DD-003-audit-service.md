# DD-003 — Audit service, auditor role and audit dashboard

| Field | Value |
| --- | --- |
| Status | Draft |
| Authors | UrbanPulse team; owner of the document: Fjjorda |
| Date of last revision | 2026-12-02 |
| Iteration | Sprint 3: design of the refactor that Sprint 4 builds |
| Reviewers | Two team members, then the client (the lecturers) |
| Links | [The audit feature][audit-feature]; [the auditor role][auditor-role]; [the audit dashboard][audit-dashboard]; [the acceptance tests][audit-tests]; [DD-001 (target architecture)][dd-001]; [DD-004 (observability)][dd-004]; [ADR-0025][adr-0025] and [ADR-0026][adr-0026] (planned); [ADR-0010 (modular monolith)](../adr/0010-modular-monolith.md); [security guide](../security.md#-audit-trail) |

## 1. Executive summary

The next step towards microservices asks for an audit microservice with its own database. It must
keep every status of an incident, every change and who made it, with a dashboard to analyse them
and an `AUDITOR` role that reads them with the administrators. Today the audit is a table of the
core backend.

We propose:

1. The core publishes a **domain event** for each change.
2. The event is written in the **same transaction** as the change (transactional outbox).
3. A **message queue** delivers it to the audit service.
4. The audit service keeps the events in an append-only store built only for reading (CQRS).

No audit record can be lost, and the core must keep working when the audit is down. The cost of
the proposal (the trade-off):

- **The audit is a few seconds behind the core.**
  - Today, when an operator changes a status, the audit record is saved in the same transaction:
    when the change commits.
  - With a separate service, the record travels. The change and its *outbox* row commit together
    in the core's database; the outbox worker reads the outbox and publishes the pending rows to
    the *queue*; the audit service consumes the message and stores it. This trip takes time.
- **The system gains a broker**, which can become a single point of failure.
- **The system runs an outbox worker** to publish the domain events.
- **The audit service owns its database**: it must be fed by the other services and kept current
  and traceable.

During the trip, the dashboard does not show the change yet: it is also behind the core. When the
service is down, the delay lasts until it comes back. The record is not lost, it only arrives late.

**How long the trip takes is not known yet: it is an estimate, not a measurement.** The delay is
the sum of three times:

1. The wait until the outbox worker reads the outbox, set by its polling interval, which we choose
   (we propose 1 second).
2. Publishing to RabbitMQ and consuming from it: milliseconds on the same host.
3. Storing the record in the audit database: one insert with a unique index.

So "a few seconds" is hypothesis H-1, not a fact. It is checked by measuring the age of the oldest
pending outbox row during the k6 run (QR-3). Which delay is acceptable is a question for the client
(Q-2).

## 2. Context and problem

- **Verifiable current situation:**
  - The core writes `audit_log` (migration V2) in the caller's transaction:
    `AuditService.record` requires one (`Propagation.MANDATORY`). The table is append-only since
    V8: a trigger refuses `UPDATE`, `DELETE` and `TRUNCATE`. Both came with
    [the audit trail recording service][audit-trail] (PR #106).
  - `audit_log` holds administrative actions (users, roles, passwords, second factor) and the
    classification of incidents. The status changes, assignments, information requests and
    comments live in their own tables (`status_change`, `comment`).
  - Recording an action on a password leaks nothing: the record says *that* the password changed,
    never what it is. For example, `CHANGE_PASSWORD` keeps only whether a change was required
    before and after (`passwordChangeRequired`), neither the password nor its hash
    (`PasswordChangeService`). The same holds for the second factor: the record says it was
    enrolled or reset, never the secret.
  - Since the auditor role ([#355][auditor-role], migrations V27 and V28), the view
    `audit_entry` joins all of them, and `GET /audit-entries` reads it, paginated and filtered by
    incident, actor, action and period. Only `ADMINISTRATOR` and `AUDITOR` may call it.
  - The derived entries, the ones the view `audit_entry` builds from other tables, carry no free
    text: they say whether a reason was given (`reasonGiven`), never the reason, because the
    reasons of a resolution or a reopening are internal notes
    ([security guide](../security.md#-audit-trail)).
  - The reasons are stored in the core and stay there: a status change's in
    `status_change.reason`, a comment's text in `comment.text`. Staff read them in the incident's
    history; the citizen sees only what ADR-0020 allows. The audit service keeps the same rule, so
    the text never leaves the core.
  - The web has a read-only *Audit log* list; there is no dashboard.
- **Problem:** the requirement asks for an independent database and a dashboard. One schema for
  every module (ADR-0010) cannot meet it, and a list cannot answer questions such as "how long do
  incidents stay in each status". The list is paginated (20 or 50 rows per page), so the browser
  never holds every record and cannot count them. The dashboard needs an endpoint that computes
  the aggregates in the database: `GET /audit-statistics`, with the same filters as the list. It is
  built first in the core ([#358][audit-dashboard]) and later moves to the service with the same
  contract (sections 6.3 and 9).
- **Motivation:** the refactor of Sprint 4 starts once the client validates the design documents.
  The auditor role and the dashboard do not depend on the service, so they are built first, on the
  core's audit.

## 3. Goals, non-goals and scope

**Goals**

- G1. Every change of an incident (status, classification, assignment, information request,
  comment, merge) and every administrative action reaches the audit service, with actor, role,
  time, incident UUID and the values before and after.

  The UUID already exists ([#369][public-uuid]): every incident has a public UUIDv7 identifier,
  which the API, the tokens and the audit log already show. Numeric keys are used only inside the
  database. The view `audit_entry` already returns that UUID as `target_id`.

- G2. No record is lost when the audit service, its database or the queue is down; no record exists
  without its change.

  The key is **where the outbox lives: in the core's database**, the one that stores the change.
  When the core's database is down, there is no change and nothing to audit. When any other piece
  is down, the record waits in the outbox or in the queue and arrives when the piece comes back. So
  even "everything down" loses no record. Section 7.4 gives the case of each piece, what the
  auditor sees, how it recovers and the six mitigations.

- G3. Auditors and administrators analyse the audit in a dashboard; nobody else reads it.
- G4. The audit service has its own database and fails without stopping the core.
  - **How:** the core never calls the audit service while it serves a request. It writes only to
    its own database: the change and the outbox row. Everything else happens later, in the
    background, so a failure of the service cannot fail or slow down a change. The service does
    not call the core to read either: it keeps a copy of the actor (id, role and name) in each
    record, so the dashboard works with the core down.
  - **Why:** with a synchronous call, the availability of a change is the product of both
    services': 99.5 % × 99.5 % ≈ 99 %. Each service added to the chain lowers it further (the
    course's argument for asynchronous messaging). With the outbox, the availability of changes is
    the core's alone.
  - **Rejected alternatives:** the synchronous call (fails G4: when the audit is down, the change
    fails) and a database shared by the core and the audit (fails CR-1 and couples them again: a
    schema change of the core breaks the audit).
  - **Trade-offs:** what we gain and what we pay is in section 8.1.

**Non-goals**

- N1. Auditing reads (who looked at what).
- N2. Alerts on the audit content.
- N3. Exporting the audit.
- N4. Deleting old records (retention policy, see Q-3).

**In scope:** the audit service and its database, the events the core publishes, the queue
between them, the reads and aggregates of the dashboard, the move of today's records.

**Out of scope:** what the other design documents of the refactor decide. Each topic has one owner
document, so nothing is decided twice in contradicting ways:

- [DD-001][dd-001] decides what both microservices share: how they are built (the lecturers'
  scaffold, [#331][scaffold]), which broker, how they authenticate and how they are deployed in
  Compose.
- [DD-002][dd-002] decides the context service (open data and AEMET).
- [DD-004][dd-004] decides observability.

This document proposes RabbitMQ and the token signature because the audit needs them. DD-001 makes
the final decision, because the context service uses them too.

## 4. Requirements and architectural drivers

| ID | Type | Need or scenario | Acceptance criterion and evidence | Priority |
| --- | --- | --- | --- | --- |
| FR-1 | Functional | Every incident change and administrative action is recorded with actor, role, time, incident UUID, before and after | One record per kind of change; integration test per kind ([acceptance tests][audit-tests]) | High |
| FR-2 | Functional | Only administrators and auditors read the audit and its dashboard | Every other role gets `403`, no token `401`; CI test | High |
| FR-3 | Functional | The dashboard answers: changes per period, per actor and per type; time in each status; rejected and reopened incidents | The charts match the records of the filtered period; CI test of the aggregates | High |
| FR-4 | Functional | Bulk reads are paginated (final-delivery requirement) | `page`/`size` with a maximum, stable order; contract test | High |
| QR-1 | Quality | The audit service is stopped while staff change incidents, then started | 0 records lost, 0 duplicated ([resilience tests][resilience-tests]) | High |
| QR-2 | Quality | The audit service is down under the load of the baseline | The SLIs of the core's writes do not get worse than the [baseline][baseline] (k6, DD-004) | High |
| QR-3 | Quality | Delay between a change and its record in the service | Measured in the outbox (age of the oldest pending record, DD-004); threshold to agree with the client (Q-2) | Medium |
| QR-4 | Quality (privacy) | The audit stores no secrets and no unnecessary personal data | Review of the event schema; no password, token, second-factor secret, free-text reason or comment text | High |
| CR-1 | Constraint | Own database for the audit service | One PostgreSQL per service in Compose ([DD-001][dd-001]) | High |
| CR-2 | Constraint | The incident UUID traces the incident across services | Every incident event carries the public UUID, never the internal key | High |
| CR-3 | Constraint | One host with Docker Compose (ADR-0011); the lecturers' service scaffold ([#331][scaffold]) | `docker compose up` starts every service healthy | High |

## 5. Current architecture and dependencies

- **C4 context and containers:** [`workspace.dsl`](../architecture/workspace.dsl). The *Auditor*
  person exists; the audit is the `identity` component of the backend, and `incidents` "writes
  audit entries in the same transaction".
- **Current flow:** a service of the core changes an incident or a user, calls
  `AuditService.record` in the same transaction, and both commit or roll back together. The web
  reads `GET /audit-entries`.
- **Dependencies and constraints:** the user names that the list shows come from the `users`
  table of the core (a join). The access tokens are JWT signed with HS256 and one shared secret
  (`JwtConfig`, ADR-0004). The core uses no message broker today.

## 6. Alternatives considered

**6.1. How a change reaches the audit service** (the main decision)

| Alternative | Description | Advantages | Drawbacks and risks | Available evidence |
| --- | --- | --- | --- | --- |
| A. Outbox + queue (proposed) | The core writes the event in an outbox table in the change's transaction; a worker publishes it to RabbitMQ; the audit service consumes it | The core never waits for the audit; the queue buffers while the service is down; a new consumer subscribes without touching the core | Two new pieces to run (broker, worker); eventual consistency | Course: asynchronous messaging, FTGO with a broker; patterns [Transactional outbox][p-outbox] and [Messaging][p-messaging]; [#330][adr-0026] |
| B. Outbox + HTTP | The same outbox; the worker calls an idempotent `POST` of the audit service | No broker; simplest that loses nothing | The core's worker knows the service's address and retries itself; each new consumer means changing the core | [Transactional outbox][p-outbox] with [Remote procedure invocation][p-rpi]; [#357][audit-delivery] |
| C. Synchronous HTTP call | The core calls the audit service inside the request | No new pieces | The change fails or waits when the audit is down; availability is the product of both (99.5 % × 99.5 % ≈ 99 %); a call after the commit loses records | Course: availability of chained REST calls; [Remote procedure invocation][p-rpi] |
| D. Change data capture | A tool such as Debezium reads the core's PostgreSQL log | No change in the core's code | A heavy component; the audit couples to the core's tables, not to domain events; records the *what*, not the *who* and *why* | General practice, not in the course; [Transaction log tailing][p-log-tailing] |

**Comparison criteria:** no record lost (G2), the core independent of the audit (G4, QR-2),
simplicity, and what the client asked for.

**Proposed choice and justification:** A. B also meets G2 and is simpler; A wins because the
queue decouples the core from the audit service's address and availability, and because the
lecturers asked to analyse a message queue for the asynchronous updates ([#330][adr-0026]). C and D
fail G2 or G4. The transport is shared with the context service, so [DD-001][dd-001] confirms it.

**6.2. The data model of the service**

| Alternative | Description | Advantages | Drawbacks and risks | Available evidence |
| --- | --- | --- | --- | --- |
| A. One table of records (proposed) | Typed columns for every filter, plus a JSON column with the before and after | Filters use indexes; a new kind of record needs no migration; aggregates are one query | The JSON content is checked by the code, not by the database | `audit_log` already works this way (V2: column `details jsonb`) |
| B. One table per kind of record | Status changes, assignments, user changes… each in its own table | Strict types per kind | A migration per new kind; the list and the aggregates need a `UNION` of every table | The view of V28 already needs 5 `UNION ALL` to join 3 tables |
| C. Event sourcing | The state of each incident is rebuilt from the events | The full history by construction | Out of proportion: the audit only reads the history, it never rebuilds an incident | [Event sourcing][p-event-sourcing] |

**6.3. Where the dashboard reads**

| Alternative | Description | Advantages | Drawbacks and risks | Available evidence |
| --- | --- | --- | --- | --- |
| A. The service computes the aggregates (proposed) | SQL over the records, filtered by period, actor and type | One query; correct with any volume | The service owns a read API | [CQRS][p-cqrs] |
| B. The browser aggregates | The web downloads the list and counts | No new endpoint | The list is paginated: the browser never holds every record | Final-delivery pagination requirement ([#360][pagination]) |
| C. The core composes the answer | The core calls the service and adds the user names | One entry point | The dashboard fails when the core fails; the service is not independent | [API composition][p-api-composition] |

## 7. Proposed design

### 7.1. Overview and C4 diagrams

- **Context (L1):** no changes; the *Auditor* person already exists.
- **Containers (L2):** three new containers: the **audit service** (Spring Boot, on the lecturers'
  scaffold), its **PostgreSQL** database, and the **RabbitMQ** broker (shared with the context
  service if DD-001 confirms it). nginx routes `/api/v1/audit-*` to the audit service.
- **Event flow:**
  1. A staff member changes an incident. The core saves the change and its `audit_event` row in the
     outbox, in one transaction.
  2. The outbox worker of the core publishes pending rows to the exchange `audit` and marks them
     sent once the broker confirms.
  3. The audit service consumes the queue `audit.records`, stores the record if its `eventId` is
     new, and acknowledges the message.
  4. The auditor's browser reads `GET /audit-entries` and `GET /audit-statistics` through nginx.

### 7.2. Interfaces and contracts

**The event** (one JSON message per change; its schema is versioned with `schemaVersion`):

```json
{
  "schemaVersion": 1,
  "eventId": "0193b5e2-6f1c-7c3a-9a51-2f0d8c4e7b10",
  "occurredAt": "2026-12-02T10:15:30Z",
  "action": "CHANGE_INCIDENT_STATUS",
  "actor": { "id": "…", "role": "OPERATOR", "displayName": "…" },
  "target": { "type": "INCIDENT", "id": "…" },
  "incidentId": "…",
  "requestId": "…",
  "details": { "from": "VALIDATED", "to": "ASSIGNED", "reasonGiven": true }
}
```

- `eventId` is a UUID the core generates: the idempotency key.
- `occurredAt` is the commit time in the core, in UTC; the service adds its own `receivedAt`.
- `incidentId` is the incident's public UUID; empty for user and administrative actions.
- `requestId` is the `X-Request-ID` of the change, to join the audit with the logs (DD-004).

**The reads** of the service, for `ADMINISTRATOR` and `AUDITOR` only:

- `GET /audit-entries`: the same contract as the core's today (filters by incident, actor,
  action and period, paginated, newest first). The web does not change when the source moves.
- `GET /audit-statistics`: the aggregates of the dashboard for the same filters: changes per day
  and action, per actor, time in each status (median and 90th percentile), and the rejected and
  reopened incidents. The exact shape is agreed in [the dashboard issue][audit-dashboard] and
  first built in the core.

There is **no write endpoint**: only the queue writes, so no HTTP client can forge a record.

### 7.3. Data model and management

One table, `audit_record`, append-only (a trigger as in V8):

| Column | Meaning |
| --- | --- |
| `id` | Internal numeric key |
| `event_id` | UUID, unique: a repeated delivery is ignored |
| `occurred_at`, `received_at` | When it happened in the core, and when it arrived |
| `action` | The kind of change |
| `actor_id`, `actor_role`, `actor_name` | Who did it, with the role and name **at that moment** |
| `target_type`, `target_id` | What was changed |
| `incident_id` | Public UUID of the incident, when it applies |
| `request_id` | Correlation with the logs |
| `details` | JSON: before and after, `reasonGiven`, `teamGiven` |

- **Indexes:** by `occurred_at`, and by (`incident_id`, `occurred_at`), (`actor_id`,
  `occurred_at`) and (`action`, `occurred_at`), for the filters of the dashboard.
- **Actor copied, not joined:** the service has no users table. A copy of the role and name keeps
  the history true when a role changes later, and the service never calls the core to read.
- **Privacy:** the record never holds passwords, tokens, second-factor secrets, the text of a
  reason or of a comment. A citizen appears only where the core's audit shows one today
  ([security guide](../security.md#-audit-trail)). Its own database limits who can reach the audit.
- **Retention:** every record is kept; deleting old records is out of scope (Q-3).
- **Today's records:** a one-off process reads the core's view `audit_entry` and publishes each
  row as an event, with the `eventId` equal to the `public_id` of the source row. Run twice, it
  stores nothing new.

### 7.4. Failures, concurrency and resilience

**What happens when each piece is down**

| Down | Does the change happen? | Where does the record wait? | What the auditor sees | How it recovers |
| --- | --- | --- | --- | --- |
| The audit service | Yes, the core does not notice | In the queue (persistent messages on disk) | The dashboard shows "The audit is not available" with *Try again*; the rest of the web works | Docker restarts it (`restart: unless-stopped`); once back, it consumes the waiting messages |
| The audit database | Yes | In the queue: the service does not acknowledge the message, which goes back to the queue | As above; the health check marks the service unhealthy | Once the database is back, the service stores the pending records |
| The broker (RabbitMQ) | Yes | In the core's outbox table, also across a restart of the core | The records up to the last one that arrived; not the new ones yet | The outbox worker retries with growing waits (backoff); once the broker is back, it publishes everything pending |
| The core | No: no change, so nothing to audit | — | The dashboard keeps working: it reads from the service, not from the core | — |
| The core's database | No: the change fails and so does its outbox row | — | As above | — |

**Mitigations**

1. The outbox in the change's transaction: when the change commits, its record commits too.
2. A durable queue and persistent messages (on a disk volume), and publisher confirms: the core
   marks a row as sent only once the broker holds it.
3. Retries with backoff in the outbox worker, and automatic restart of the containers.
4. An idempotent consumer: a message delivered twice after a failure is stored once.
5. A dead-letter queue: a message that cannot be stored after 5 attempts is set aside and does not
   block the others.
6. The alerts of DD-004: the number of pending outbox rows and the age of the oldest one tell that
   something is down before anyone opens the dashboard.

The only real risk is losing the disk of the broker or of the core. Volumes and backups cover it,
as they cover the core's database today.

**Other cases**

| Situation | What happens |
| --- | --- |
| The same message arrives twice | The unique `event_id` keeps one record (idempotent consumer). |
| A message cannot be stored (invalid schema) | After 5 attempts it goes to the dead-letter queue and a metric counts it; nothing blocks the queue. |
| Two changes of one incident at once | The core already serialises them (a lock on the incident's row). The service orders by `occurred_at`, so arrival order does not matter for the list or the time in each status. |
| The change rolls back | Its outbox row rolls back with it: no record without its change. |

Delivery is at least once; the idempotent consumer turns it into exactly one record.

### 7.5. Security

- **Reads:** the service validates the user's access token and checks the role on every request.
  The tokens are signed today with HS256 and one shared secret; a service that holds the secret
  could also sign tokens. The proposal is to sign with a key pair (RS256), so the services only
  hold the public key; DD-001 and ADR-0026 decide it (R-1).
- **Writes:** only through the broker. The core's credential can only publish to the exchange
  `audit`; the audit service's credential can only consume its queue.
- **Exposure:** nginx routes only the two reads; the broker and the database have no public port.

### 7.6. Operation and deployment

- **Topology:** audit service, audit database and RabbitMQ as containers in the Compose file, on
  the same host (ADR-0011).
- **Observability** (DD-004): health of the service and of its database; metrics of records
  stored, duplicates ignored and dead letters; the core reports the pending outbox rows and the age
  of the oldest one. Structured logs carry `requestId` and the incident UUID.
- **Backups:** one more database to back up ([deployment guide](../deployment.md)).
- **Rollback:** dropping `audit_log` in the core cannot be undone by reverting an image; it happens
  only after the copy is verified (section 9).

## 8. Decisions and trade-offs

### 8.1. What we gain and what we pay by moving the audit out

| We gain | We pay |
| --- | --- |
| The core does not depend on the audit to work | The audit is a few seconds behind (eventual consistency) |
| No record is lost | An outbox table and an outbox worker in the core |
| The service is deployed and scaled on its own | Three more containers to run and watch (service, database, broker) and one more database to back up |
| The dashboard works with the core down | A copy of the actor's name in each record (a duplicated personal data item) and no join with the users |
| The audit has its own database, with narrower access | Debugging a failure means following an event through three pieces (core, broker, service); `requestId` and the UUID make it possible |

### 8.2. Each decision, its pattern and its cost

| Proposed decision | Pattern | Benefit | Cost or consequence | Needs an ADR? |
| --- | --- | --- | --- | --- |
| The audit is its own service | [Decompose by business capability][p-decompose] (course) and [Database per service][p-db-per-service] | Auditing is a capability apart from managing incidents, with its own data and readers | One more service, database and CI job | Yes, ADR-0025 |
| The core publishes a domain event per change | [Domain event][p-domain-event] and [Aggregate][p-aggregate] (course) | The audit depends on what happened in the domain, not on the core's tables | The core must emit an event for every kind of change, including the ones derived today | Yes, ADR-0026 |
| Asynchronous delivery through a queue | [Messaging][p-messaging] (course: publish/subscribe with a durable subscription) | The core never waits for the audit; the queue holds the records while the service is down; another consumer subscribes without touching the core | Eventual consistency: the audit lags behind; a broker to run | Yes, ADR-0026 |
| Transactional outbox in the core | [Transactional outbox][p-outbox] (not in the slides: from the course bibliography, Richardson, *Microservices Patterns*) | No record without its change and no change without its record, which messaging alone does not give | An outbox table and a worker in the core | Yes, ADR-0026 |
| `eventId` and a unique column in the service | [Idempotent consumer][p-idempotent-consumer] (UMA Sport solution) | At-least-once delivery becomes one record | A unique index on every write | No |
| A store built only for reading, with its own aggregates | [CQRS][p-cqrs] (course) | The dashboard queries never load the core | Two copies of the history until `audit_log` is dropped | No |
| The incident's public UUID as the only shared key | Identifiers between services (course, explained in class) | Traceability across services without exposing internal keys | The core and the service agree on one identifier format | No (already built, [#369][public-uuid]) |
| nginx routes the reads to the service | [API gateway][p-api-gateway] (course) | The web keeps one address | One more route to maintain | No |
| The service validates the user's token itself | [Access token][p-access-token] (course) | No call to the core per request | The key question of R-1 | Yes, ADR-0026 |
| The actor's role and name copied into each record | Rejects [API composition][p-api-composition] | The dashboard works with the core down; history keeps the role of the moment | A copy of a personal data item (a name) | No |
| `reasonGiven`, never the reason's text | — | Same rule as today's audit read; less personal data | An auditor cannot read why, only whether a reason was given | No |
| Health check of the service | [Health check API][p-health-check] (course) | Docker and DD-004 know when the service is down | — | No |

**Patterns considered and not used:**

- **[Saga][p-saga]:** no business operation spans the core and the audit; the audit never
  compensates anything, it only records. A change is one local transaction of the core.
- **[Circuit breaker][p-circuit-breaker] on the writes:** there is no synchronous call to protect;
  the queue already absorbs the failure. It applies only to the browser's reads, where the answer
  is an error with *Try again*, not a stale copy.
- **[API composition][p-api-composition]:** see the copied actor above.

## 9. Implementation and migration plan

1. **Now, in the monolith (version 0.4.0):** the auditor role (done, [#355][auditor-role]) and the
   dashboard on the core's audit ([#358][audit-dashboard]), with `GET /audit-statistics` in the
   core, the contract the service keeps later.
2. **After the client validates the DDs (Sprint 4):** the scaffold ([#331][scaffold]); the service
   with its schema, consumer, reads and the copy of today's records ([#356][audit-service]).
3. The outbox and its worker in the core; every kind of change emits its event, including the ones
   not written to `audit_log` today ([#357][audit-delivery]).
4. nginx routes the reads to the service; the web needs no change.
5. Once the copy is verified (same count and same records), a migration drops `audit_log` and the
   view `audit_entry` from the core.

**Dependencies:** DD-001 (transport, token signature), the lecturers' scaffold.
**Impact on earlier versions:** the paths `/audit-entries` and `/audit-statistics` keep their
contract; the client sees no change.

## 10. Verification and evaluation strategy

| Requirement | Test or experiment | Environment and data | Metric or threshold | Expected evidence |
| --- | --- | --- | --- | --- |
| FR-1 | Integration test per kind of change | Testcontainers: core, RabbitMQ, audit service | One record per change, with every field | CI test |
| FR-2 | Role matrix test of the service | Tokens of every role | `403` for every role but two; `401` without token | CI test |
| FR-3 | Aggregates against a fixed dataset | Seeded records | Each chart value equals the count of its records | CI test |
| QR-1 | Stop the service, change incidents, start it | Compose, demo data | 0 lost, 0 duplicated | [Resilience tests][resilience-tests] |
| QR-2 | k6 with the audit service stopped | The scenarios of the [baseline][baseline] | Core SLIs no worse than the baseline | k6 report, Grafana |
| QR-3 | Outbox age during the k6 run | Same | Threshold from Q-2 | Grafana panel of DD-004 |

Everything runs locally with Docker Compose. A real cloud would add only network latency between
hosts, which this single-host deployment does not have.

## 11. Risks, hypotheses and open questions

| ID | Type | Description | Impact | Action and owner |
| --- | --- | --- | --- | --- |
| H-1 | Hypothesis | The outbox worker keeps the delay of QR-3 to seconds under the baseline load | Stale dashboard | Measure in the k6 run of the services |
| R-1 | Risk | The tokens use one shared HS256 secret: a service that validates them can also forge them | A compromised service impersonates any user | Sign with a key pair (RS256); decided in DD-001 / ADR-0026 |
| R-2 | Risk | `audit_log` is dropped before the copy is complete | Lost history | Drop only after the counts match (section 9, step 5) |
| R-3 | Risk | The merge of incidents is not built yet ([#333][merge]) | Its event shape may change | Add the `MERGE_INCIDENTS` event when ADR-0029 is accepted |
| Q-1 | Question for the client | Is a message queue (RabbitMQ) the expected mechanism, or is an outbox with HTTP enough? | Changes the containers and ADR-0026 | Client review of DD-001 and this document |
| Q-2 | Question for the client | What delay between a change and its audit record is acceptable? | Threshold of QR-3 | Client review |
| Q-3 | Question for the client | Must old audit records be deleted after a period? | Retention and privacy | Client review |

## 12. Review and result

- **Review comments:** pending.
- **Resolution:** pending.
- **Recorded decisions:** pending; ADR-0025 and ADR-0026 once they exist.
- **Differences observed after implementing:** pending.

## Approval checklist

- [x] Problem and scope delimited.
- [x] Drivers and constraints documented, without attributing to the assignment requirements it does not have.
- [x] At least two alternatives compared, or a justification of why there are no viable alternatives.
- [ ] Diagrams, data and contracts consistent (the C4 model changes with ADR-0025).
- [x] Failures, security, operation and costs considered in proportion to the change.
- [x] Verifiable acceptance criteria and a reproducible test plan.
- [x] Risks and open questions explicit.
- [ ] Technical review done; ADRs linked where they apply.

[audit-trail]: https://github.com/Dalibex/urban-incidence-manager/issues/36
[audit-feature]: https://github.com/Dalibex/urban-incidence-manager/issues/353
[auditor-role]: https://github.com/Dalibex/urban-incidence-manager/issues/355
[audit-service]: https://github.com/Dalibex/urban-incidence-manager/issues/356
[audit-delivery]: https://github.com/Dalibex/urban-incidence-manager/issues/357
[audit-dashboard]: https://github.com/Dalibex/urban-incidence-manager/issues/358
[audit-tests]: https://github.com/Dalibex/urban-incidence-manager/issues/359
[pagination]: https://github.com/Dalibex/urban-incidence-manager/issues/360
[public-uuid]: https://github.com/Dalibex/urban-incidence-manager/issues/369
[resilience-tests]: https://github.com/Dalibex/urban-incidence-manager/issues/332
[scaffold]: https://github.com/Dalibex/urban-incidence-manager/issues/331
[merge]: https://github.com/Dalibex/urban-incidence-manager/issues/333
[baseline]: https://github.com/Dalibex/urban-incidence-manager/issues/371
[dd-001]: https://github.com/Dalibex/urban-incidence-manager/issues/412
[dd-002]: https://github.com/Dalibex/urban-incidence-manager/issues/347
[dd-004]: https://github.com/Dalibex/urban-incidence-manager/issues/363
[adr-0025]: https://github.com/Dalibex/urban-incidence-manager/issues/329
[adr-0026]: https://github.com/Dalibex/urban-incidence-manager/issues/330
[p-access-token]: https://microservices.io/patterns/security/access-token.html
[p-aggregate]: https://microservices.io/patterns/data/aggregate.html
[p-api-composition]: https://microservices.io/patterns/data/api-composition.html
[p-api-gateway]: https://microservices.io/patterns/apigateway.html
[p-circuit-breaker]: https://microservices.io/patterns/reliability/circuit-breaker.html
[p-cqrs]: https://microservices.io/patterns/data/cqrs.html
[p-db-per-service]: https://microservices.io/patterns/data/database-per-service.html
[p-decompose]: https://microservices.io/patterns/decomposition/decompose-by-business-capability.html
[p-domain-event]: https://microservices.io/patterns/data/domain-event.html
[p-event-sourcing]: https://microservices.io/patterns/data/event-sourcing.html
[p-health-check]: https://microservices.io/patterns/observability/health-check-api.html
[p-idempotent-consumer]: https://microservices.io/patterns/communication-style/idempotent-consumer.html
[p-log-tailing]: https://microservices.io/patterns/data/transaction-log-tailing.html
[p-messaging]: https://microservices.io/patterns/communication-style/messaging.html
[p-outbox]: https://microservices.io/patterns/data/transactional-outbox.html
[p-rpi]: https://microservices.io/patterns/communication-style/rpi.html
[p-saga]: https://microservices.io/patterns/data/saga.html
