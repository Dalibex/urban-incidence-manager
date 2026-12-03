# DD-001 — Target architecture, resilience and contracts between services

**Objective:** take the urban context and the audit out of the modular monolith as two services
with their own database, say how the three parts talk to each other, and what each user sees when
one of them, or an external source, is down.

| Field | Value |
| --- | --- |
| Status | Draft |
| Authors | Pablo (Pablit023), owner of this document; Project Team |
| Date of last revision | 2026-12-03 |
| Iteration | Sprint 3: decide the target before the services are built, so DD-002, DD-003 and DD-004 share one mechanism |
| Reviewers | Two team members, then the client (the lecturers) in class |
| Links | #412 (this document), #327 (parent), #329 (ADR-0025), #330 (ADR-0026), #331 (scaffold), #332 (resilience tests); DD-002 context service (#347, #496), DD-003 audit service (#354), DD-004 observability and SLIs (#363, #462); [ADR-0004](../adr/0004-authentication-strategy.md), [ADR-0010](../adr/0010-modular-monolith.md), [ADR-0011](../adr/0011-deployment-12factor.md), [ADR-0017](../adr/0017-reverse-proxy.md), [ADR-0022](../adr/0022-redis-from-measurements.md), [ADR-0028](../adr/0028-weather-grid-and-malaga-open-data.md), [ADR-0031](../adr/0031-push-and-email-notifications.md); [C4 model](../architecture/workspace.dsl); [OpenAPI](../api/openapi.yml); [requirements, final delivery](../requirements.md#-final-delivery) |

Sections marked **Fact** were checked on `main` at `273ce5e` and cite their source. Everything
else is a **proposal** for the team and the client, or an **open question** (section 11).

## 1. Executive summary

The final delivery asks for a context service and an audit service, each with its own database,
the incident's UUID as the key that traces it across them, and resilience when a component is not
available. Today everything is one Spring Boot deployable on one PostgreSQL schema (ADR-0010).

This document proposes:

- **Three backend parts:** the core (incidents, identity, analytics, notifications), the context
  service and the audit service, each with its own PostgreSQL. The incident's public UUID
  (UUIDv7, #369) is the only key shared between them.
- **Events through a transactional outbox in the core**, relayed to **RabbitMQ**: a new incident
  for the context service, every change for the audit service. The outbox is written in the same
  transaction as the change, so a service that is down delays its data but never loses it.
- **Reads through the core:** the incident detail reads the context, and the audit pages read the
  audit service, with a timeout, a circuit breaker and an explicit `503` when the service does not
  answer. The clients keep one entry point and one permission check.

The main reason is that no report and no audit record may be lost or wait for another service
(RF26, `AGENTS.md`, section 3). The main risk is the cost of running a broker, two more databases
and the outbox for a team of five; section 6.2 compares it with delivering the outbox over HTTP.

### 1.1. What we ask the client

1. **The transport of the events (Q-1):** do you validate RabbitMQ fed by an outbox, or would an
   outbox delivered over HTTP to idempotent endpoints meet the requirement too (section 6.2)?
2. **Reads through the core (Q-2):** may the clients reach the services only through the core, or
   do you expect each service to be called by the clients through nginx (section 6.3)?
3. **Lists that are not paginated (Q-3):** do you agree that the reference lists and the
   aggregates of section 7.2.4 are not bulk reads?
4. **The staff dashboard (Q-4):** does the dashboard described in section 2 meet the requirement?
5. **The scaffold (Q-5):** which parts of the scaffold the lecturers will give us (#331) must the
   services keep (framework, gateway, discovery, configuration)?

## 2. Context and problem

**Verifiable current situation (Fact):**

- One deployable, `backend/`, with seven packages under `es.uma.urbanpulse`: `incidents`,
  `identity`, `analytics`, `notifications`, `urbancontext`, `geospatial` and `shared`
  ([ADR-0010](../adr/0010-modular-monolith.md); `backend/src/main/java/es/uma/urbanpulse/`). The
  modules call each other by method, with no events.
- One PostgreSQL 18 + PostGIS schema for every module, 31 Flyway migrations
  (`backend/src/main/resources/db/migration/`, V1 to V31).
- **Context:** a new incident inserts a `PENDING` row of `urban_context` inside the transaction of
  the report (`UrbanContextService.createPending`, `Propagation.MANDATORY`); a scheduled worker
  fills the weather afterwards from a grid of Open-Meteo taken every 30 minutes
  (`WeatherEnrichmentWorker`, `WeatherGridJob`, ADR-0028). No external source is called while the
  incident is reported (QA-2 in [architecture](../architecture.md)). The district and
  neighbourhood polygons are checked every hour against the open data portal
  (`BoundaryRefreshJob`, #350) and each incident gets its district (#59).
- **Audit:** `audit_log` (V2, append-only since V8) holds the administrative actions and the
  classification changes (`AuditService.record`). `GET /audit-entries` reads the view
  `audit_entry` (V28), which joins `audit_log` with the status changes, assignments and comments
  of the incidents, so the audit has no second copy of the data today. The auditor role exists
  (V27, #355); the audit dashboard is open in #489 (#358).
- **Identity:** access tokens of 15 minutes signed with HS256 and `JWT_SECRET`
  (`shared/security/JwtConfig.java`, ADR-0004), rotating refresh tokens stored hashed.
- **Entry point:** nginx is the only published port in the deployment; it serves the web build
  and the tiles and proxies `/api/` to the backend, with a rate limit on the identity operations
  (`frontend/nginx.conf`, ADR-0017). The backend and the database are on the `internal` network
  and go out only through `egress-proxy` (`docker-compose.yaml`).
- **Deferred work already in the core:** the context worker above, and the notifications of
  ADR-0031, written in the transaction of the change and delivered by a scheduled job after the
  commit (#373, PR #431, open). Both are outboxes in all but the name.
- **Staff dashboard (Fact, [requirements](../requirements.md#-final-delivery)):** the web map shows
  the incidents with markers by status, priority and category, clustered by zoom; beside it, a
  dashboard counts them in total, by priority, status, category and department, and lists the
  latest reported (#53, #58, #177, #265). Both use the inbox filters and a text search (#266). A
  technician sees only their incidents.

**Problem:** the final delivery cannot be met under ADR-0010, which decided one schema. Once the
context and the audit leave the core, what is a method call inside one transaction today becomes a
call over the network, which can fail, arrive late, arrive twice or arrive out of order.

**Motivation:** DD-002 (context) and DD-003 (audit) need one mechanism between services before they
can be validated, and the baseline of DD-004 (#371) has to be measured on the monolith before the
services change it.

## 3. Goals, non-goals and scope

**Goals**

- G1. The context and the audit each run as a service with its own database, and the core with
  its own; no table is shared and no query joins across them.
- G2. The incident's public UUID is the only key that crosses a service boundary; no numeric key of
  any database leaves it (#369).
- G3. With the context service, the audit service, the broker or an external source down, a
  citizen still reports and staff still work; only the part that depends on the missing component
  says it is not available.
- G4. No report, no context hand-over and no audit record is lost; each one arrives once in effect,
  however many times it is delivered.
- G5. Every call between services is authenticated, and no client reaches a service except through
  the core.
- G6. The same SLIs of DD-004 measure the monolith (#371) and the services (#367).

**Non-goals**

- N1. Splitting the core further (identity, incidents): no requirement asks for it (#329,
  option B).
- N2. Kubernetes, Terraform or a cloud deployment (`AGENTS.md`, section 4).
- N3. The data each service keeps and its business rules: DD-002 for the context, DD-003 for the
  audit.
- N4. Distributed tracing: DD-004, section 6.2, keeps the request id.

**In scope:** the containers, their databases and networks; the events and reads between them; the
credentials between services; the degraded modes; the migration from the monolith; the
pagination exceptions; the staff dashboard check.

**Out of scope:** the screens of the audit dashboard (#358), the weather source (#372, ADR-0028),
the normalized incidents (#333, ADR-0029), which stay in the core.

## 4. Requirements and architectural drivers

| ID | Type | Need or scenario | Acceptance criterion and evidence | Priority |
| --- | --- | --- | --- | --- |
| FR-1 | Functional | A context microservice with its own database (final delivery) | `docker compose up` starts `context-service` and `context-db`; no core table holds context data after #351 | High |
| FR-2 | Functional | An audit microservice with its own database (final delivery) | `docker compose up` starts `audit-service` and `audit-db`; the audit pages read from it after #356 and #357 | High |
| FR-3 | Functional | A UUID traces each incident across the services (final delivery) | Every event and read between services carries `incidentUuid`; no numeric id crosses (contract review, #332) | High |
| FR-4 | Functional | Every bulk read is paginated (final delivery, #360) | Contract review; the exceptions of 7.2.4 confirmed by the client | Medium |
| QR-1 | Quality | A citizen reports while the context service, the audit service or the broker is stopped (RF26, QA-2 extended) | `POST /incidents` answers `201` with each one stopped (#332; DD-004, SLO-4) | High |
| QR-2 | Quality | No audit record or context hand-over is lost when a service or the broker stops and starts again | After the restart every outbox row is delivered and the service holds each one once (#332; DD-004, SLO-5) | High |
| QR-3 | Quality | The detail answers fast with the context service down | With the service hanging, the detail answers within the timeout, then at once while the circuit is open (#332) | High |
| QR-4 | Quality | The SLIs of DD-004 do not get worse without a reason | #367 against #371, each worse value explained (DD-004, section 10) | Medium |
| CR-1 | Constraint | Docker Compose on one host, no cloud (ADR-0011, `AGENTS.md`, section 4) | The deployment Compose starts everything | High |
| CR-2 | Constraint | The lecturers' scaffold (#331) | The services are built on it; Q-5 | High |
| CR-3 | Constraint | A team of five, end of the course | Each step of section 9 is one or two pull requests that can be reverted | High |

No threshold above is invented: they come from the final delivery, RF26, QA-2 and DD-004. The
timeouts and retry schedules of section 7.4 are proposals to measure, not facts.

## 5. Current architecture and dependencies

- **C4 context and containers:** [`workspace.dsl`](../architecture/workspace.dsl), views
  *SystemContext* and *Containers*, also described in [architecture](../architecture.md).
- **Current flow (Fact):**

```mermaid
flowchart LR
  web[Web app] --> nginx
  mobile[Mobile app] --> nginx
  nginx -- "/api/" --> core["Backend (modular monolith)<br/>incidents, identity, analytics,<br/>notifications, urbancontext, geospatial"]
  core --> db[("PostgreSQL + PostGIS<br/>one schema")]
  core -. "egress-proxy" .-> ext["Open-Meteo, open data portal,<br/>Nominatim, Cloudinary, Brevo, Expo"]
```

- **Dependencies and constraints:**
  - ADR-0004 (own tokens), ADR-0010 (modular monolith, amended by ADR-0025), ADR-0011 (Compose,
    twelve factors), ADR-0014 (Flyway, merged migrations never edited), ADR-0017 (nginx), ADR-0022
    (Redis only when a measurement asks for it), ADR-0028 (weather grid, open data), ADR-0030
    (structured logs with the request id), ADR-0031 (notifications).
  - The scaffold of the lecturers (#331) is not known yet (Q-5).
  - The course material on *Resiliencia en microservicios* (timeouts, retries, circuit breaker,
    bulkhead) and *Transactional Outbox*, also cited by DD-002.

## 6. Alternatives considered

**Comparison criteria** for every decision, in order: nothing lost (QR-2), the report never waits
(QR-1), what the client expects, the work and the parts to run for this team (CR-3), and how a
mistake is undone.

### 6.1. How many services

| Alternative | Description | Advantages | Drawbacks and risks | Available evidence |
| --- | --- | --- | --- | --- |
| **A. Core + context + audit (proposed)** | The two services the requirement names leave the core; the rest stays a modular monolith | The minimum the requirement asks; the core keeps its transactions for the lifecycle | Two more services and databases | Final delivery; #329 option A |
| B. Split further | Identity and incidents also become services | — | A transaction of the lifecycle would cross services; no requirement behind it | #329 option B |
| C. One deployable, separate databases | The modules keep running in one process with a database each | No network calls | Does not meet "microservice": one failure stops everything | #329 option C |

**Proposed choice:** A. ADR-0025 (#329) records it, amending ADR-0010.

### 6.2. How the events leave the core (new incident → context, change → audit)

| Alternative | Description | Advantages | Drawbacks and risks | Available evidence |
| --- | --- | --- | --- | --- |
| E-A. Direct call inside the transaction | The core calls the service before it commits | Simple; consistent when it works | The report fails or waits with the service down: breaks RF26 and QR-1; the availability of a report becomes the product of both | RF26; course |
| E-B. Direct call after the commit | The core calls the service once the change is committed | The report never waits | A dual write: lost when the service is down or the core stops between commit and call | Course, *Transactional Outbox*; DD-002 H-B |
| E-C. Outbox delivered over HTTP | A row of `outbox_event` in the transaction of the change; a scheduled publisher sends it to an idempotent endpoint of the service, retrying with backoff | Nothing lost; no new container; the pattern the core already uses twice (section 2); easy to test with Testcontainers | Not the message queue the lecturers expect; the core knows each service's URL; one publisher per destination | #330 option A; DD-002 H-C |
| **E-D. Outbox relayed to RabbitMQ (proposed)** | Same outbox; the publisher sends each row to a RabbitMQ exchange with publisher confirms; each service consumes its own durable queue and acknowledges after its commit | Nothing lost; the core does not know the consumers; a dead-letter queue keeps what a service rejects; the queue absorbs a service that is down; the mechanism the lecturers name | One more container to run, secure and back up; still needs the outbox (a broker alone does not remove the dual write); at-least-once, so duplicates | #330 option B; course; `docs/ci.md` already describes how a RabbitMQ Testcontainer is added |
| E-E. Outbox relayed to Kafka | Same outbox; the events go to Kafka topics | Keeps the log for replay by several consumers | The heaviest to run (brokers, partitions, retention); we have one consumer per event and no replay requirement | #330 option B |
| E-F. The service polls the core | Each service reads the new changes from an endpoint of the core | No outbox and no broker | The reverse dependency; a cursor to keep in each service; the core serves every poll | DD-002 H-D |

**Proposed choice:** E-D. The outbox is needed in every option that loses nothing (E-C, E-D, E-E),
so the choice is only the transport. RabbitMQ is a task queue: each message is handled once by one
consumer and removed, which is what both flows need, and it is what the lecturers expect, which is
the justification `AGENTS.md`, section 8, asks for a broker. Kafka adds a retained log nobody reads
twice. If the client accepts E-C (Q-1), we take it instead: the contracts of 7.2 are the same, only
the publisher changes.

**What asynchrony brings, and how each problem is handled:**

| Problem | Where it shows | Handling |
| --- | --- | --- |
| The service is not available | The context or the audit lags behind the core | The outbox and the queue keep the event; the reads say *not available right now* (7.4) |
| The data arrives late | The detail opened right after a report has no context yet; the audit page misses the last seconds | The context is `PENDING` until it arrives (DD-002); the audit page says up to which instant it is complete (7.2.2) |
| The data arrives twice | A publisher retries after a lost confirm; the broker redelivers after a consumer crash | Every event has an `eventId` (UUIDv7); the consumers store it with a unique constraint and ignore a repeat in the same transaction (idempotent consumer) |
| The events arrive out of order | Two changes of one incident retried at different times | Nothing depends on the order of arrival: each audit event carries the instant and the sequence of the change in the core, and the audit is read in that order; the context flow has one event per incident (DD-002, 7.2) |
| A message cannot be handled | A malformed or rejected event | After a bounded number of attempts it goes to the dead-letter queue, with an alert; the others are not held back |

### 6.3. How the clients read the services (detail → context, audit pages → audit)

| Alternative | Description | Advantages | Drawbacks and risks |
| --- | --- | --- | --- |
| **R-A. Through the core (proposed)** | The core keeps the public endpoints and calls the service synchronously, with a timeout and a circuit breaker | One permission check, where the incident and its assignments are; the clients do not change; the services stay off nginx; no change to how tokens are signed | The core is on the path of every read; a `503` when the service does not answer |
| R-B. The clients call each service through nginx | nginx routes `/api/v1/audit-*` and the context to the services | One hop less | Each service checks the user's token: they would need the signing key, so with HS256 any service could forge a token, and the context service would need the assignment rules of the core to know who may see an incident |
| R-C. A copy in the core | Each service sends its results back and the core keeps them | Reads never depend on a service | The data lives twice and the core keeps the tables the requirement takes out |

**Proposed choice:** R-A for both reads, as DD-002 proposes for the context (R-A there). For the
audit, R-B would be possible because its permission depends only on the role, but it would need
asymmetric tokens (the core signs, the services only verify); that is the change to make if the
client asks for R-B (Q-2).

### 6.4. How the services know their caller

| Alternative | Description | Advantages | Drawbacks and risks |
| --- | --- | --- | --- |
| **S-A. One service credential per caller (proposed)** | A random secret per pair (core → context, core → audit) in the environment of both, sent as `Authorization: Bearer` and compared in constant time; for RabbitMQ, one user per service with rights only on its queues | Simple; nothing more to run; rotated by changing two variables | A static secret: leaked, it works until rotated |
| S-B. Mutual TLS | Each service presents a certificate | Strong identity; also encrypts | A certificate authority and renewals to run on one host |
| S-C. Client-credentials tokens signed by the core | The core issues short tokens for itself, signed with an asymmetric key; the services verify them | Short-lived; the same verification as user tokens | A key pair and an issuer to build for two callers |
| S-D. Trust the internal network | No credential | Nothing to build | Any compromised container can call any service; refused by `AGENTS.md`, section 10 |

**Proposed choice:** S-A, as DD-002 assumes. S-C is the upgrade if R-B is chosen, because then the
services verify user tokens with the same key.

### 6.5. Resilience of the synchronous reads

| Alternative | Description | Advantages | Drawbacks |
| --- | --- | --- | --- |
| **C-A. Timeout, circuit breaker and bulkhead with Resilience4j (proposed)** | Short timeout; the circuit opens after repeated failures and answers at once; a small pool per service | The detail never waits on a service that is down; the course's tools | One dependency more |
| C-B. Timeout only | The `RestClient` timeout | No dependency | Every request waits the whole timeout while the service is down; requests pile up |
| C-C. Timeout and retries | Retry each read | Hides a short glitch | Multiplies the load on a struggling service; a user waits longer |

**Proposed choice:** C-A, with no retry on user reads (the user can reload).

## 7. Proposed design

### 7.1. Overview and C4 diagrams

- **Context (L1):** no change for the users; the external systems are called by the service that
  needs them (the weather and the open data by the context service, DD-002).
- **Containers (L2), target (proposal):**

```mermaid
flowchart LR
  web[Web app] --> nginx
  mobile[Mobile app] --> nginx
  nginx -- "/api/ (only route to a backend)" --> core["Core backend<br/>incidents, identity, analytics,<br/>notifications, geospatial"]
  core --> coredb[("core-db<br/>incidents, users, outbox_event")]
  core -- "publish outbox (confirms)" --> mq{{"RabbitMQ<br/>exchange urbanpulse.events"}}
  mq -- "queue context.incident-reported" --> ctx["Context service"]
  mq -- "queue audit.records" --> aud["Audit service"]
  core -- "GET context by UUID<br/>timeout + circuit breaker" --> ctx
  core -- "GET audit entries and aggregates<br/>timeout + circuit breaker" --> aud
  ctx --> ctxdb[("context-db<br/>contexts, observations, open data")]
  aud --> auddb[("audit-db<br/>audit records")]
  ctx -. "egress-proxy" .-> extctx["Open-Meteo, open data portal"]
  core -. "egress-proxy" .-> extcore["Nominatim, Cloudinary, Brevo, Expo"]
```

  Differences with today: two services and two databases; RabbitMQ; `urbancontext` and the audit
  part of `identity` leave the core. The C4 model (`workspace.dsl` and the regenerated draw.io
  file) changes with ADR-0025 and ADR-0026, not in this document.
- **Components (L3):** in the core, a small `outbox` component in `shared` (the table, the writer
  called inside each transaction and the publisher), and one client per service behind an
  interface, so the tests replace them by doubles.
- **Sequences:**

```mermaid
sequenceDiagram
  participant App as Citizen app
  participant Core
  participant MQ as RabbitMQ
  participant Ctx as Context service
  participant Aud as Audit service
  App->>Core: POST /incidents
  Core->>Core: one transaction: incident, history, outbox rows (incident reported, audit record)
  Core-->>App: 201
  loop every few seconds
    Core->>MQ: publish pending rows, wait for the confirm
    Core->>Core: mark the confirmed rows sent
  end
  MQ->>Ctx: incident reported
  Ctx->>Ctx: one transaction: context PENDING, eventId stored
  Ctx-->>MQ: ack
  MQ->>Aud: audit record
  Aud->>Aud: one transaction: record, eventId stored
  Aud-->>MQ: ack
```

### 7.2. Interfaces and contracts

Contract first: each service has its own OpenAPI file for its HTTP API (ADR-0008), and the events
are described in an AsyncAPI file beside the core's contract (`docs/api/asyncapi.yml`, proposal).
Field names are proposals; DD-002 and DD-003 own the bodies of their events.

#### 7.2.1. The envelope of every event

`{ "eventId": UUIDv7, "type": "IncidentReported" | "AuditRecord", "version": 1, "occurredAt": UTC instant, "incidentUuid": UUID or null, "requestId": string, "payload": { ... } }`

- `incidentUuid` is the public id of the incident; an administrative action with no incident has
  `null`. No numeric key, no password, token or free text the receiver does not need.
- `requestId` is the request id of ADR-0030, so the asynchronous delivery is found in Loki by the
  same query (DD-004, 7.3).
- `version` changes only with an incompatible body; a consumer refuses a version it does not
  know into the dead-letter queue, never guessing.
- RabbitMQ: one durable topic exchange `urbanpulse.events`, routing key = `type`; persistent
  messages; one durable queue per consumer with its dead-letter queue.

#### 7.2.2. The flows

| Flow | How | Contract | Owner |
| --- | --- | --- | --- |
| New incident → context | Event `IncidentReported`, from the outbox, through RabbitMQ (or `PUT /contexts/{incidentUuid}` with E-C) | Position, accuracy, `reportedAt`; idempotent by `incidentUuid` | DD-002, 7.2 |
| Incident change → audit | Event `AuditRecord` for each status change, assignment, classification, comment (without its text), merge (ADR-0029) and administrative action, in the transaction of the change | Actor (public id and role), action, instant, sequence within the incident, reason and before/after where they apply; idempotent by `eventId` | DD-003 |
| Detail → context | `GET /contexts/{incidentUuid}` of the service, called by the core's `GET /api/v1/incidents/{incidentId}/urban-context` | `200` with the parts and their status; the core answers `503 CONTEXT_UNAVAILABLE` with `Retry-After` when the service does not answer | DD-002, 7.2 |
| Audit pages → audit | `GET /audit-entries` and the aggregates of the dashboard, paginated, called by the core's public endpoints of the same path and filters | The page envelope of [api.md](../api.md#listings); each answer says up to which instant it is complete (the oldest outbox row not yet delivered); `503 AUDIT_UNAVAILABLE` when the service does not answer | DD-003 |

The public contract of the core keeps its paths. The two new error codes join the *Errors* table of
[api.md](../api.md) like `STORAGE_UNAVAILABLE`.

#### 7.2.3. Delivery rules of the publisher

- One publisher per instance, which takes the oldest unsent rows with
  `FOR UPDATE SKIP LOCKED`, so a second replica never sends the same row at the same time.
- A row is marked sent only after the broker confirms it. A crash between the confirm and the mark
  sends it again: the consumer's `eventId` absorbs it.
- Retried with backoff and jitter while the broker is down; the oldest unsent row is a metric and
  an alert (DD-004, `sli_audit_outbox_oldest_age`).
- Sent rows are deleted after 7 days.
- The consumer acknowledges only after its commit; after a bounded number of failed attempts the
  message goes to the dead-letter queue, with an alert, and a one-off command sends it back once
  the cause is fixed. For HTTP (E-C), the rules of DD-002, 7.2 (retry `5xx`, `401`, `403`, `408`,
  `429`; park `400`, `409`, `422`) apply as written.

#### 7.2.4. Pagination

Fact ([api.md](../api.md#listings), #360): every listing that grows with the data is paginated
(`page`, `size` up to 100, the page envelope). These are not, and their description says why:

| Endpoint | Why it is not a bulk read |
| --- | --- |
| `listCategories`, `listDepartments` | Short reference lists that administrators manage; the clients need them whole for their forms |
| `listDistricts` | The eleven districts of Málaga; changes only with a new load of the boundaries |
| `listIncidentAttachments` | At most five photos per incident |
| `listPlaces` | At most five places per search |
| `getIncidentStatistics`, `getIncidentReport` | Aggregates: a few groups per dimension whatever the number of incidents |

The services paginate every listing of theirs from the start (#349, #356). The client confirms the
list (Q-3).

### 7.3. Data model and management

**Ownership (proposal).** No database is read by another service.

| Database | Tables it owns | Moves from the core |
| --- | --- | --- |
| core-db | incidents and their history, users, sessions, categories, departments, notifications, the boundary copy the core uses for the district of an incident (DD-002, 6.2), `outbox_event` | — |
| context-db | the contexts and observations, the weather grid, the open data and the urban assets (DD-002, 7.3) | `urban_context`, `external_observation`, `urban_asset`, `incident_asset`, `data_source_config` (V4), `weather_grid_point`, `weather_grid_reading` (V30) |
| audit-db | the audit records and what the dashboard aggregates (DD-003) | `audit_log` (V2, V8); the view `audit_entry` (V28) is replaced by the service's records |

- **The shared key.** `incident.public_id`, a UUIDv7 for new incidents (#369, Fact), is the only id
  in an event or a call between services. Users are named by their public id too. No foreign key
  crosses a database; a service keeps the UUID as a plain unique column.
- **What stays in the core.** `status_change` and `comment` stay: they are the history of the
  incident that the citizen and staff read in the timeline. The audit service gets a copy of each
  change as an `AuditRecord`, so the core's history and the audit are two records of the same
  facts with different owners and retention (DD-003).
- **Consistency.** Eventual between services, strong inside each one. The outbox row is written in
  the transaction of the change, so the change and its event exist together or not at all.
- **Migrations.** Each service has its own Flyway history from V1. The core drops the moved tables
  in a new migration only after the data is copied and checked (section 9); merged migrations are
  never edited (ADR-0014).
- **Existing data.** A one-off process per service copies the existing rows by UUID before the
  switch (DD-002, 7.2 *Import*; DD-003).
- **Backups.** One dump per database; a restore of one service does not need the others, because
  their events are replayed from the outbox (kept 7 days) or re-sent by the import.

### 7.4. Failures, concurrency and resilience

| What is down | What the citizen sees | What staff see | What is retried | Recovery |
| --- | --- | --- | --- | --- |
| Context service | Nothing: reporting works (`201`) | Detail: the context section says *not available right now* (`503`), everything else as usual | The event waits in its queue | Consumed after the restart, once |
| Context DB | Nothing | As the service down | As above; the consumer does not acknowledge | As above |
| Audit service | Nothing | The audit pages and the audit dashboard say *not available right now*; every action still works and is recorded | The events wait in the queue | Consumed after the restart; the pages say up to which instant they are complete |
| Audit DB | Nothing | As the audit service down | As above | As above |
| RabbitMQ | Nothing | Nothing at once; the context and the audit stop advancing | The outbox keeps every row; the publisher retries with backoff | Rows sent in order of creation when the broker is back |
| Core | The app cannot report (as today) | The web cannot work (as today) | — | The services keep working on what they have; the outbox resumes |
| Core DB | As the core down | As the core down | — | — |
| Weather source (Open-Meteo, ADR-0028; AEMET if #372 changes it) | Nothing | Weather `PENDING`, then `UNAVAILABLE` | The next run of the grid | DD-002, 7.4 |
| Open data portal | Nothing | Polygons and data from the last good copy, marked stale past its threshold | The next scheduled check | DD-002, 7.4 |
| Cloudinary | The incident is created; uploading a photo answers `503 STORAGE_UNAVAILABLE` and can be repeated | Photos not shown, with a message | The user repeats the upload | ADR-0027; [api.md](../api.md), *Errors* |
| Nominatim | The address search says it is not available; the pin can still be placed on the map | Nothing | Not retried: the citizen searches again | As today (#179) |
| Brevo, Expo push | Nothing at once; the notification is late | Nothing | The notification job, with its limits (ADR-0031) | Delivered or `FAILED` |
| nginx | No access | No access | — | Restarted by Compose |

- **Timeouts (proposal):** 2 s for the core's reads of each service, as `OPEN_METEO_TIMEOUT`
  (DD-002, 7.4); 5 s for a broker confirm. Measured in #367 and adjusted with data.
- **Circuit breaker (proposal):** Resilience4j on each read client; it opens after 50 % of failures
  over the last 20 calls, stays open 30 s, then lets a few calls through. Its state is a metric
  (DD-004, `sli_dependency_*`).
- **Bulkhead:** a separate connection pool per service client, so a hanging audit service never
  takes the threads of the context reads.
- **No retry of user reads**; retries only in the publisher and the consumers, which are
  idempotent.
- **Duplicates and concurrency:** `eventId` unique in each consumer; the context unique by
  `incidentUuid` (DD-002); the publisher's `SKIP LOCKED`; the scheduled jobs of the services take
  a PostgreSQL advisory lock (DD-002, 7.4).
- **Start-up:** each service starts without the others and reports what it cannot reach in
  `/actuator/health`; the readiness of the core does not depend on the services, so a stopped
  service never stops the core.

### 7.5. Security

- **Users** sign in only with the core (ADR-0004); their tokens never reach a service, because the
  clients reach the services only through the core (R-A).
- **Between services:** the credential of S-A on every HTTP call; each service answers `401`
  without it and `403` with the credential of another caller. RabbitMQ: one user per service, the
  core may only publish to `urbanpulse.events`, each service may only consume its queues; the
  management interface is not published.
- **Networks (Fact today, extended):** only nginx is published (`edge`); the core, the services,
  their databases and RabbitMQ are on `internal`; only the services that call an external source
  reach `egress-proxy`. nginx routes nothing to the services.
- **Secrets** come from the environment of each container, never from Git, the database or the
  logs (ADR-0011): the service credentials, the RabbitMQ users and each database's password.
- **Data minimisation:** an event carries only what its receiver needs (DD-002, 7.2: the position,
  not the text; DD-003: no comment text, no password, no token). The audit's own database is the
  privacy measure the requirement names: only auditors and administrators read it, through the
  core.
- **Auditing of the audit:** the audit service accepts records only from the core's credential and
  never edits or deletes one (append-only, like V8 today).
- `docs/security.md` gets the calls between services and their credentials with ADR-0026.

### 7.6. Operation and deployment

- **Topology:** one host, Docker Compose (ADR-0011). The deployment Compose gets `context-service`,
  `context-db`, `audit-service`, `audit-db` and `rabbitmq`, each with a health check, a volume for
  each database and RabbitMQ, and `depends_on` only where a container cannot start without
  another (each service on its own database). The development Compose gets the same, so the
  tests and the demo run the target.
- **Images:** one per service, built and tagged by the release like the core; the CI builds and
  tests each one (#331).
- **Observability:** each service exposes `/actuator/health` and `/actuator/prometheus` with the
  `application` tag, writes the JSON logs of ADR-0030 with the request id, and joins the
  `observability` profile (DD-004, 7.3). RabbitMQ's queue depth is scraped too.
- **Scaling:** one replica of each on one host. The outbox (`SKIP LOCKED`) and the idempotent
  consumers already allow a second replica; nothing in this design needs one.
- **Rollback:** every step of section 9 is behind a variable (`CONTEXT_SOURCE`, `AUDIT_SOURCE`:
  `core` or `service`), so going back is changing the variable and restarting the core, until the
  core's tables are dropped in the last step. A service's database migrations are not undone by
  reverting its image: the previous image must read the schema (ADR-0014).
- **Costs:** no cloud; more memory on the host (three JVMs, three PostgreSQL and RabbitMQ). The
  baseline (#371) and #367 record it.

## 8. Decisions and trade-offs

| Proposed decision | Benefit | Cost or consequence | Needs an ADR? |
| --- | --- | --- | --- |
| Core + context + audit, a database each (6.1) | Meets the requirement; the core keeps its transactions | More containers, databases and backups | Yes, ADR-0025 (#329), amends ADR-0010 |
| The incident's UUID is the only shared key (7.3) | Traceability; no coupling of databases | No joins across services | Yes, ADR-0025 |
| Outbox in the core, relayed to RabbitMQ (6.2) | Nothing lost; the report never waits; what the lecturers expect | A broker to run; eventual consistency; duplicates handled by `eventId` | Yes, ADR-0026 (#330) |
| Reads through the core, with timeout, circuit breaker and bulkhead (6.3, 6.5) | One permission check; explicit degraded mode | The core on every read; Resilience4j as a dependency | Yes, ADR-0026 |
| One service credential per caller, one RabbitMQ user per service (6.4) | Simple; nothing more to run | Static secrets to rotate | Yes, ADR-0026 |
| Pagination exceptions of 7.2.4 | Clients get short lists whole | The client has to agree | No (`docs/api.md`) |

None of these ADRs exists yet: ADR-0025 and ADR-0026 are written once the client validates this
document. ADR-0004, ADR-0010, ADR-0011, ADR-0017 and ADR-0028 are accepted and are only referenced.

## 9. Implementation and migration plan

Small steps, each one released and reversible, with the monolith working after each:

1. **Baseline** (#371): measure the monolith with the SLIs of DD-004 on `v0.5.0`, before anything
   below changes it.
2. **Scaffold** (#331): the two services on the lecturers' scaffold, empty, with their databases,
   health, metrics and logs, in both Compose files and the CI. Nothing calls them yet.
3. **Outbox and broker** (#330 follow-ups): `outbox_event` and its publisher in the core, and
   RabbitMQ in Compose. The core writes the events of both flows, nobody consumes them yet; the
   tests check that every change writes its event.
4. **Audit in shadow** (#356, #357): the audit service consumes the events and imports the existing
   `audit_log`; the core keeps writing and reading its own audit. A check compares both counts per
   day and per action.
5. **Audit read switch** (`AUDIT_SOURCE=service`): the audit pages read from the service through the
   core. Rollback: `AUDIT_SOURCE=core`.
6. **Context in shadow, then switch** (#349, #351): the same two steps for the context, as DD-002,
   section 9, details (`CONTEXT_SOURCE`).
7. **Clean-up:** after one release with both switches on and the checks equal, a migration of the
   core drops the moved tables, the view `audit_entry`, the `urbancontext` module and the
   variables. This is the only step that cannot be undone by a variable; it is done after a backup.
8. **Measure again** (#367) and the resilience tests (#332).

**Dependencies:** the client validates this document; ADR-0025 and ADR-0026 accepted; the
scaffold (#331); DD-002 and DD-003 validated for their parts. **Impact on earlier versions:** the
public API keeps its paths; two error codes are added; nothing changes for the mobile app.

## 10. Verification and evaluation strategy

| Requirement | Test or experiment | Environment and data | Metric or threshold | Expected evidence |
| --- | --- | --- | --- | --- |
| QR-1 | Report with each of context service, audit service and RabbitMQ stopped (#332); DD-004 experiment 5 | Compose, development; the `perf` dataset | `201` every time; p95 of O1 within SLO-1 of DD-004 | CI test with Testcontainers; k6 summary |
| QR-2 | Stop a service or the broker during a run of changes, start it again (#332) | Compose; a script of N changes | Each of the N records once in the service; `sli_audit_outbox_pending` back to 0 (DD-004, SLO-5) | CI test; Grafana panel |
| QR-2 | Duplicates: the same event delivered twice; two publishers; a crash between confirm and mark | Testcontainers with RabbitMQ | One record per `eventId` | CI test |
| QR-3 | The context service hangs | Testcontainers, a fake service that never answers | The detail answers `503` within 2 s, then at once while the circuit is open | CI test |
| FR-3 | Contract review of every event and read | AsyncAPI and the services' OpenAPI | No numeric id crosses | Review; `contract` job |
| G5 | Calls without the credential, with another caller's | Testcontainers | `401` and `403` | CI test |
| QR-4 | The SLIs of DD-004 before (#371) and after (#367) | The same laptop and data (DD-004, 7.2.2) | Every SLI reported; each worse value explained | The results document |

Everything here runs locally with Compose. What only a real deployment would show (the network
latency between hosts, a failure of the host itself, the cost of the extra memory in a paid
machine) is out of reach and said so in the results (DD-004, R-2).

## 11. Risks, hypotheses and open questions

| ID | Type | Description | Impact | Action and owner |
| --- | --- | --- | --- | --- |
| H-1 | Hypothesis | With the outbox and idempotent consumers, a stopped service or broker delays its data but never loses a record | QR-2 | #332 and DD-004 experiment 5. Owner: Pablo |
| H-2 | Hypothesis | Reading through the core adds less than the SLO margin to the detail and the audit pages | QR-4 | #367 against #371, `sli_dependency_latency_p95` |
| R-1 | Risk | A broker, two databases and the outbox are more to run than the team can maintain | CR-3 | E-C (HTTP) keeps the same contracts if RabbitMQ costs too much; decided with the client (Q-1) |
| R-2 | Risk | The core and the audit hold two records of the same changes, which can disagree | Trust in the audit | The shadow step compares them before the switch; the audit page says up to which instant it is complete |
| R-3 | Risk | The scaffold of the lecturers imposes choices this document does not foresee | CR-2 | Q-5; revise 7.6 and section 9 when it arrives |
| R-4 | Risk | More memory on one host: three JVMs, three databases and RabbitMQ | The laptop and the demo machine | Measured in #371 and #367; limits per container in Compose |
| Q-1 | Question | RabbitMQ fed by an outbox, or an outbox over HTTP? | 6.2 | The client, in the DD-001 meeting (also DD-002, Q-4) |
| Q-2 | Question | Reads only through the core, or each service reached by the clients through nginx? | 6.3, 7.5 | The client |
| Q-3 | Question | Are the lists of 7.2.4 not bulk reads? | FR-4 | The client |
| Q-4 | Question | Does the staff dashboard of section 2 meet the requirement, or what does it lack? | Final delivery | The client |
| Q-5 | Question | What does the scaffold of #331 bring, and what must be kept from it? | CR-2 | The client |
| Q-6 | Question | Do the load tests of DD-004 go through nginx or straight to the core? Every operation O1 to O9 stays on the core with R-A, so both measurements can keep the entry point of the practice | DD-004, Q-3 | The team, with DD-004 |

**For the client meeting**, in order of impact: Q-1, Q-2, Q-5, Q-4, Q-3.

## 12. Review and result

- **Review comments:** pending.
- **Resolution:** pending.
- **Recorded decisions:** ADR-0025 (#329) and ADR-0026 (#330), once they exist.
- **Differences observed after implementing:** pending.

## Approval checklist

- [x] Problem and scope delimited.
- [x] Drivers and constraints documented, without attributing to the assignment requirements it
      does not have.
- [x] At least two alternatives compared, or a justification of why there are no viable
      alternatives.
- [x] Diagrams, data and contracts consistent.
- [x] Failures, security, operation and costs considered in proportion to the change.
- [x] Verifiable acceptance criteria and a reproducible test plan.
- [x] Risks and open questions explicit.
- [ ] Technical review done; ADRs linked where they apply.
