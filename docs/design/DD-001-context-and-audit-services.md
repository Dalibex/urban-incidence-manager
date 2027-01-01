# DD-001 — From the modular monolith to the context and audit services

| Field | Value |
| --- | --- |
| Status | Draft |
| Authors | Project Team |
| Date of last revision | 2027-01-01 |
| Iteration | Sprint 4, *Refactor*: the final delivery, `v1.0.0` |
| Reviewers | Two members of the team |
| Links | Issue #504. Built by #331, #515, #349, #351, #356, #357 and #516; tested by #332, #352 and #359; measured by #371 and #367. The pages of the short lists: #519. ADR-0025 (#329) and ADR-0026 (#330), not written yet. [Requirements of the final delivery](../requirements.md#-final-delivery), [C4 model](../architecture/workspace.dsl) |

> [!NOTE]
> This is the only design document of the move to services. It replaces four drafts, one for the
> target architecture, one for each service and one for the observability, and keeps what was agreed
> with the client (the lecturers) on 2026-12-03: the decisions are the same. What was corrected since
> then, and why, is in [section 12](#12-review-and-result).
>
> A sentence in the present tense about the system describes what is built today. Everything in
> sections 6 to 9 is a proposal until this document is *Accepted*.

## 1. Executive summary

UrbanPulse is one Spring Boot application on one PostgreSQL schema. The final delivery asks for two
parts of it, the urban context of the incidents and the audit, to be services with their own
database, and for the system to keep working when one of them is down.

We propose:

- **Three backend parts, each with its own database:** the core (incidents, identity, notifications
  and analytics), the context service and the audit service. The public UUID of the incident is the
  only key of an incident that they share.
- **Writing by events.** The core saves each change and its event in one transaction, in a
  *transactional outbox* (a table of messages waiting to be sent), and sends the events to the
  services through RabbitMQ. No request waits for a service.
- **Reading where the permission can be checked.** The context is read through the core, which knows
  who may see each incident. The audit is read straight from its service through nginx, because its
  permission depends only on the role in the user's token.

**Main reason:** no report and no audit record may be lost, or wait for another service.
**Main cost:** a broker, two more databases and data that arrives some seconds late.

![The architecture agreed with the client](DD-001-architecture.svg)

This is the diagram agreed with the client, with its labels in Spanish. It reads:

- **Solid line: a call that someone waits for.** The two apps enter through nginx. nginx sends the audit
  reads, with their RS256 token, straight to `audit-service`, and everything else to the core. The core
  calls `context-service` for the contexts and the polygons, and Cloudinary and Nominatim as today.
- **Dashed line: an event through RabbitMQ.** The core sends its outbox to the exchange
  `urbanpulse.events`. `audit-service` reads the queue `audit.records`, and `context-service` the queue
  `context.incident-reported`, which the diagram shortens to `context.incident`.
- **Dotted line: a worker in the background, and nobody waits.** `context-service` reads Open-Meteo and
  the open data portal. The core looks up addresses in Nominatim and sends notices with Expo and Brevo.
- **Each part has its own database:** `core-db` with the outbox, `audit-db`, and `context-db` with PostGIS.

## 2. Context and problem

**Today:**

- The modules of the core call each other by method and share one schema
  ([ADR-0010](../adr/0010-modular-monolith.md)). A change and its audit entry commit together.
- **Context.** A report stores its incident with a context in `PENDING` and calls no external source.
  A job reads the weather of Málaga from Open-Meteo every 30 minutes on a grid of 20 points, and a
  worker gives each incident the reading of its nearest point. Another job keeps a copy of the
  official polygons of the districts and neighbourhoods
  ([ADR-0028](../adr/0028-weather-grid-and-malaga-open-data.md)). The report uses that copy to set the
  district of the incident.
- **Audit.** `audit_log` is an append-only table with the administrative actions, the classifications
  and the merges. The view `audit_entry` adds the status changes, the assignments and the comments,
  which it takes from the tables of the status changes and of the comments. Administrators and
  auditors read a list and a dashboard ([security guide](../security.md#-audit-trail)). The staff also
  read `audit_log`: the classification history of an incident comes from it.
- **Tokens.** The core signs the access tokens, valid for 15 minutes, with a secret (HS256) that also
  serves to check them ([ADR-0004](../adr/0004-authentication-strategy.md)).
- **Entry.** nginx is the only published port ([ADR-0017](../adr/0017-reverse-proxy.md)).

**Problem.** The final delivery asks for the context and the audit in services with independent
databases, and one schema cannot meet that. Once they leave, what is a method call inside a
transaction becomes a message or a call over the network, which can fail, or arrive late, twice or
out of order. A design that ignores this loses reports or audit records.

**Why now.** `v0.4.0` completes the functions of the monolith. Everything built after it (#331, #515
and both services) needs the contracts of this document first.

## 3. Goals, non-goals and scope

**Goals**

- G1. The context and the audit run as services with their own database. No service reads the database
  of another.
- G2. With a service, the broker or an external source down, citizens still report and staff still
  work. Only the part that needs the missing piece says that it is not available.
- G3. No report, context or audit record is lost, and each one counts once however many times it is
  delivered.
- G4. Nobody gains access to anything they could not read before, and no service can forge a user.
- G5. The monolith and the services are measured in the same way, so the cost of the change is known.

**Non-goals**

- N1. Splitting the core further: no requirement asks for it, and the lifecycle of an incident would
  need transactions across services.
- N2. New features. The screens stay as they are, except for what the move itself causes: the message
  shown when a service is down, the notice that audit records are on their way, and the two changes in
  what the audit shows of [section 6.7](#67-how-the-audit-stores-its-records).
- N3. Traffic data (road closures of the portal, TomTom), urban assets and historical correlation.
- N4. Service level objectives (SLOs), agreements or alerts. The client asks only for the indicators.
- N5. Kubernetes, or a different design for the cloud. The attempt to deploy on AWS (#511) runs this
  same Compose on one machine. The cache of the staff dashboard (#510) stays inside the core.

## 4. Requirements and architectural drivers

The first column names each requirement for the rest of the document. Section 10 says how each one is
checked.

| ID | Need or scenario | Accepted when | From |
| --- | --- | --- | --- |
| FR-1 | A context service and an audit service with their own database | Both start with `docker compose up`, and the core has no context or audit table left. The tables of the urban assets are neither, and stay (7.3) | Final delivery |
| FR-2 | The UUID of the incident traces it across the services | Every message and read between services uses it, and no numeric key crosses | Final delivery |
| FR-3 | Every change of an incident and every administrative action is audited, with who, when and what | One record for each change | RF18 |
| FR-4 | Only administrators and auditors read the audit | `403` for any other role, `401` without a valid token | RF02, RF18 |
| FR-5 | Staff see the weather and the district of an incident | As today: the weather, with its source and its date, comes from the service, and the district from the core | RF21, RF23 |
| QR-1 | A citizen reports with the context service, the audit service or RabbitMQ stopped | `201` every time | RF26, [QA-2](../architecture.md#qa-2-create-an-incident-while-an-external-source-is-down-rf26) |
| QR-2 | A service, its database or RabbitMQ stops during a run of changes, and starts again | 0 lost and 0 duplicated | Final delivery |
| QR-3 | Staff open an incident while the context service hangs | The context answers `503` within 2 s, and at once while the circuit is open; the rest of the detail is not affected | Final delivery |
| QR-4 | An auditor opens the audit while its service is stopped or hangs | `503` in the error format of the API, at once if it is stopped. If it hangs, within 3 s for the list and 11 s for the dashboard | Final delivery |
| QR-5 | The weather of a new incident arrives soon | At least 90 % within 45 minutes while Open-Meteo answers | ADR-0028 |
| QR-6 | The services against the monolith, with the same load and data | Every indicator is reported, and each one that gets worse is explained | Final delivery |
| CR-1 | One host with Docker Compose, at no cost | The deployment Compose starts everything | [ADR-0011](../adr/0011-deployment-12factor.md) |
| CR-2 | Five people, and a delivery on 2027-01-08 | Both services can be built at the same time | Plan |

The seconds of QR-3 and QR-4 are timeouts we propose, not a requirement of the client. They are adjusted
with the final measurement (#367). The dashboard has a longer one because its query takes 4 s today over
the whole history of the `perf` data ([datasets](../datasets.md)).

## 5. Current architecture and dependencies

- The current structure is in the [C4 model](../architecture/workspace.dsl) and in
  [Architecture](../architecture.md). The C4 model changes in the pull requests that build each part.
- **What the design reuses:** the shape of the worker that sends the notifications, which reads pending
  rows and calls the provider outside any transaction
  ([ADR-0031](../adr/0031-push-and-email-notifications.md)); the request id in the log lines of every
  request ([ADR-0030](../adr/0030-structured-logs.md)); the indicators already in Grafana
  ([ADR-0023](../adr/0023-load-test-observability.md)); and the public UUIDs of the incidents, the users,
  the status changes, the comments and the entries of the audit.
- **What is new and not reused:** that worker does not reserve its rows, because there is one backend.
  The jobs in the background have no request id.
- **External sources and their terms**, checked in ADR-0028:

| Source | Used for | Licence | What it asks of us |
| --- | --- | --- | --- |
| Open-Meteo | Weather; the client accepts it in place of AEMET (#509) | CC BY 4.0, free for non-commercial use | Credit it. The grid makes 48 requests a day of 20 points each, 960 calls if each point counts as one |
| Málaga open data portal | Polygons of the districts and neighbourhoods | Labelled CC BY 4.0, but linked to CC BY-SA 4.0 | Credit it and do not republish the files; the copy of the core is internal |

## 6. Alternatives considered

Each decision is here once, whole: the options, the choice and its price. We compared the options in
this order: nothing is lost, the report never waits, the data stays private, and the work for the
team. The choice is in **bold**.

### 6.1. How many services

| Option | Why, or why not |
| --- | --- |
| **The core, the context and the audit** | The least that meets the requirement. The lifecycle of an incident keeps its transactions |
| Also separate the identity and the incidents | A change of status would need a transaction across services, and no requirement asks for it |
| One application with three databases | One failure still stops everything, so it is not what the client asks for |

**Price:** no joins or transactions between the parts, and three databases to back up.

### 6.2. How a change leaves the core

| Option | Why, or why not |
| --- | --- |
| Call the service inside the request | With the service down, the report fails or waits. Its availability becomes the product of both |
| Call the service after the commit | If the core stops between the two steps, the message is lost |
| Outbox, delivered by HTTP | Nothing is lost and there is no broker. The core has to know each service and retry each one |
| **Outbox, delivered through RabbitMQ** | Nothing is lost. The core does not know who listens, and the queue holds the messages while a service is down. It is the kind of mechanism the client expects |
| Outbox, delivered through Kafka | It keeps the messages to read them again, which nothing here needs, and it is heavier to run |

RabbitMQ alone is not enough: writing to the database and to the broker are still two steps, and the
core can stop between them. That is why every option that loses nothing needs the outbox.

**Price:** one more container, data that arrives late, and messages that can arrive twice.
[Section 7.4](#74-failures-concurrency-and-resilience) says how each case is handled.

### 6.3. How the clients read from each service

| Option | Context | Audit |
| --- | --- | --- |
| Through the core | **Chosen.** Who may see a context depends on the assignments of the incident, which only the core knows | One more hop, and the audit would go down with the core |
| Straight to the service, through nginx | The service would need the rules and the assignments of the core | **Chosen.** The permission depends only on the role, which the token carries |
| From a copy kept in the core | The core would keep the tables that the requirement takes out | The same |

**Price:** two ways to read instead of one, and tokens that a service can check without being able to
create them (next decision).

### 6.4. How each part knows who is calling

**Users in the audit service.** With HS256 the same secret signs and checks a token, so an audit
service that can check tokens could also create one for an administrator.

| Option | Why, or why not |
| --- | --- |
| Share the HS256 secret | A compromised audit service could act as any user |
| Ask the core about each token | The audit would not work with the core down, and each read would add a call |
| **Sign with a key pair (RS256)** | The core signs with the private key. The audit service has only the public one, which can check but not sign |

**The core in the context service.** The core is the only one that calls another service over HTTP.

| Option | Why, or why not |
| --- | --- |
| Trust the internal network | Any compromised container could call the service |
| **A secret shared by the two, in their environment** | Nothing more to run. If it leaks, it works until it is changed |
| Mutual TLS | Stronger, but it needs a certificate authority for a single caller |
| Short tokens signed by the core | The next step if the fixed secret becomes a problem: the key pair already exists |

**Price:** a private key to keep and rotate. This decision amends ADR-0004.

### 6.5. What the core does while the context service fails

| Option | Why, or why not |
| --- | --- |
| Only a timeout | Every request waits the whole timeout, and they pile up |
| Timeout and retries | More load on a service that already fails, and a longer wait for the user |
| **Timeout, circuit breaker and bulkhead, with Resilience4j** | After repeated failures the core stops calling for a while and answers at once. A limited number of calls keeps a slow service from taking every thread of the core |

The core answers `503`, and not the status `UNAVAILABLE` that the contract has today. `UNAVAILABLE`
says that the incident has no weather, with its reason. A passing failure must not look like missing
data.

The audit needs none of this in the core. nginx gets a refused connection at once, or cuts at its own
timeout.

**Price:** one more library.

### 6.6. Where the district is resolved

The final delivery puts the open data in the context service, but the report needs the district at
once: the filters and the reports by district depend on it.

| Option | Why, or why not |
| --- | --- |
| Leave the polygons in the core | The extraction would stay out of the service that has to do it |
| **The service downloads them; the core keeps a read-only copy** | The report sets the district with every service down |
| Only in the service | The district would arrive after the report, or not at all while the service is down |

**Price:** the polygons are stored twice, and the copy can be one hour behind. The boundaries change
rarely, the last time on 2026-10-08. This decision amends ADR-0028.

### 6.7. How the audit stores its records

| Option | Why, or why not |
| --- | --- |
| **One table, with columns for the filters and JSON for the details** | Every filter has an index, and a new kind of action needs no migration. `audit_log` already works like this |
| One table for each kind of action | A migration for each new kind, and every read has to join them all, as the view does today |
| Event sourcing: rebuild each incident from its events | The audit only reads the history; it never rebuilds an incident |

Each record **copies the name and role of who acted**, and the name of what was changed, as they were
at that moment. The service then never asks the core.

**Price:** a personal name is stored in one more place, and the audit screen changes in two ways:

- It shows the names of the moment of the change, and today the current ones.
- It says that a reason was given for a priority or a merge, and today it shows its text. Both texts stay
  in the core, in `classification_change` and in the status changes, where the staff read them.

### 6.8. How the existing data moves

| Option | Why, or why not |
| --- | --- |
| Both systems run for some time and are compared (*shadow phase*) | The safe option with real users. Here there are only demo data and no version between `v0.4.0` and `v1.0.0`, so it would be code written only to be deleted |
| **Move once, compare, and only then drop the old tables** | Less to build. A tested backup covers a mistake |

**Price:** the system is closed while the data moves, and the only way back is to restore the backup.

### 6.9. How the change is measured

| Question | Choice | Discarded |
| --- | --- | --- |
| Where the indicators come from | **k6 for the reported number, and Micrometer to explain it by service** | Only k6: it does not see which service is slow. Only Micrometer: it does not see what the user waits for before the server |
| How a request is followed across services | **The request id in every log and message, and the time of each call between services** | Distributed tracing: two more containers when only the core calls another service. We reconsider it if the measurements find a delay that nobody can explain |
| Where people see the audit | **In the application. Grafana shows only how many records are waiting** | Grafana on the audit database, or the audit in the logs: both skip the auditor role |
| Where it is measured | **The same laptop before and after** | A cloud machine: there is no earlier measurement on it to compare with |

**Price:** the numbers compare the two architectures with each other. They do not predict a real
deployment.

## 7. Proposed design

### 7.1. Overview

The diagram of [section 1](#1-executive-summary) shows the containers. These are the two paths that
matter.

**A citizen reports, and an operator opens the incident:**

```mermaid
sequenceDiagram
  participant App as Citizen
  participant Core
  participant MQ as RabbitMQ
  participant Ctx as context-service
  participant Op as Operator
  App->>Core: POST /incidents
  Core->>Core: one transaction: incident with its district, and its events in the outbox
  Core-->>App: 201
  Core--)MQ: the outbox worker sends the events
  MQ--)Ctx: IncidentReported
  Ctx->>Ctx: stores the context as PENDING, and a job adds the weather
  Op->>Core: GET /incidents/{id}/urban-context
  Core->>Core: may this user see this incident?
  Core->>Ctx: GET /api/v1/contexts/{uuid}
  Ctx-->>Core: the context
  Core-->>Op: the context, or 503 if the service does not answer
```

**An operator changes an incident, and an auditor reads it:**

```mermaid
sequenceDiagram
  participant Op as Operator
  participant Core
  participant MQ as RabbitMQ
  participant Aud as audit-service
  participant Au as Auditor
  Op->>Core: change the status
  Core->>Core: one transaction: the change, and its event in the outbox
  Core-->>Op: done
  Core--)MQ: the outbox worker sends the event
  MQ--)Aud: AuditRecord
  Aud->>Aud: stores the record, or ignores it if it has it already
  Au->>Aud: GET /audit-entries, through nginx
  Aud->>Aud: valid token? administrator or auditor?
  Aud-->>Au: the records, and how many are on their way
```

### 7.2. Interfaces and contracts

This section is the only place that defines what the parts share. Two files take the detail from here,
contract first ([ADR-0008](../adr/0008-backend.md)): an OpenAPI file for the HTTP API of each service
(#349, #356), and `docs/api/asyncapi.yml` for the events (#515).

#### 7.2.1. The events

Every message has the same envelope:

```json
{
  "eventId": "0193b5e2-6f1c-7c3a-9a51-2f0d8c4e7b10",
  "type": "AuditRecord",
  "version": 1,
  "occurredAt": "2026-12-02T10:15:30Z",
  "incidentUuid": "0193b5e1-0a2b-7d4e-8f60-1b2c3d4e5f60",
  "requestId": "7f3c2a9e",
  "payload": {}
}
```

| Field | Rule |
| --- | --- |
| `eventId` | A UUIDv7 that the database of the core creates with the outbox row. An entry older than the move keeps its public UUID instead ([section 9](#9-implementation-and-migration-plan)). The same message sent twice has the same one |
| `type` | `IncidentReported`, `AuditRecord` or `OutboxStatus`. It is also the routing key |
| `version` | Changes only when the body stops being compatible. A service does not guess: a version it does not know goes to the dead-letter queue |
| `occurredAt` | When the change happened in the core, in UTC, not when it was sent |
| `incidentUuid` | The public UUID of the incident; `null` when there is none, as in a change of role |
| `requestId` | The request id of the change, to find it in the logs; `null` when no request caused it |

| Type | Goes to | `payload` | A repeated message is found by |
| --- | --- | --- | --- |
| `IncidentReported` | Context, one per incident | `position` (`latitude` and `longitude`, WGS 84), `accuracy` in metres or `null`, `reportedAt` | `incidentUuid` |
| `AuditRecord` | Audit, one per change | `action`, `actor` (`id`, `role`, `displayName`), `target` (`type`, `id`, `label`) or `null`, `details` (`before` and `after`) or `null` | `eventId` |
| `OutboxStatus` | Audit, every 10 s | `pendingAuditRecords`, `oldestPendingOccurredAt` or `null` | Not needed: only the last one counts |

An `AuditRecord` of an assignment:

```json
{
  "action": "ASSIGN_INCIDENT",
  "actor": { "id": "0193…", "role": "MUNICIPAL_OPERATOR", "displayName": "Ana Ruiz" },
  "target": { "type": "INCIDENT", "id": "0193…", "label": "Broken street light" },
  "details": {
    "before": { "status": "VALIDATED" },
    "after": {
      "status": "ASSIGNED",
      "departmentId": "0193…", "departmentName": "Lighting",
      "technicianId": "0193…", "technicianName": "Luis Gil",
      "teamGiven": false
    }
  }
}
```

- **`action`** is one of the 15 values of `AuditAction` in the API of the core, and `target.type` is
  `INCIDENT` or `USER`. A new value is deployed in the service before the core sends it.
- **`details`** has the fields that the API documents today for each action (`AuditDetails`), with three
  differences. `departmentName` and `technicianName` are copied at the moment of the change. In
  `CLASSIFY_INCIDENT`, `after.reasonGiven` replaces the text of `priorityReason` on both sides. In
  `MERGE_INCIDENT`, it replaces the text of `reason`.
- **`target.label`** is the name of the user or the title of the incident; `null` if the record no longer
  exists.
- **What never travels:** the description of a report, the text of a comment or of a reason, passwords,
  tokens and the secrets of the second factor. The audit knows *whether* a reason was given. There are two
  exceptions, and the auditor already reads both today:
  - *The title of the incident*, as its label. Without it the list would show only a UUID.
  - *The reason of a reset of the second factor* (`RESET_MFA`, `after.reason`). An administrator writes it
    about an administrative action, and no other table has it.
- **What is audited:** every action that the audit shows today, including the ones the view takes from
  other tables (status changes, assignments, requests for information and comments). A merge is one
  record, as today, and not also the two status changes that it makes.
- **Why `OutboxStatus`:** the audit service cannot see what is still waiting in the core, and its list
  must not look complete when it is not. The outbox worker sends this message directly, not through
  the outbox. If one is lost, the next one replaces it. If they stop arriving, that is the warning.

#### 7.2.2. RabbitMQ

- **Exchange.** One durable *topic* exchange, `urbanpulse.events`.
- **Queues.** `context.incident-reported` receives `IncidentReported`. `audit.records` receives
  `AuditRecord` and `OutboxStatus`. Both are durable queues of the *classic* type, because a *quorum*
  queue limits by default how many times it delivers a message again.
- **Dead letters.** Each queue has a dead-letter queue with its name and the suffix `.dlq`, through the
  exchange `urbanpulse.dead-letters`.
- **Who creates them.** RabbitMQ itself, when it starts, from a versioned definition (#515), with the
  passwords from the environment. No part of the application creates a queue: if each service created its
  own, what the core sends before the first start of that service would be lost.
- **Messages.** Persistent, `content_type` `application/json`, and `message_id` equal to `eventId`.
- **Permissions.** One user for each part. The core can only publish in the exchange, and each service can
  only read its own queue.

#### 7.2.3. The outbox worker

A module writes an event with one method of the outbox, which refuses to run outside the transaction of
the change, as `AuditService.record` does today. A worker of the core sends the rows of `outbox_event`
every second:

1. In a short transaction, it takes up to 500 of the oldest rows that are due, with `FOR UPDATE SKIP
   LOCKED`, and reserves them by moving their next attempt 30 s ahead. A second replica of the core then
   does not take them.
2. Outside any transaction, it publishes them all with the flag `mandatory` and waits once, up to 5 s, for
   RabbitMQ to confirm them.
3. In another short transaction, it marks as sent the ones that RabbitMQ confirmed. RabbitMQ also confirms
   a message that no queue receives, but returns it first: a returned message counts as not confirmed.
4. The others are tried again after 1 s, then after twice the last wait, up to 60 s, with a random part. A
   row already marked as sent never changes.

If a batch was full, the next one starts at once. The worker runs on its own thread, so a broker that
hangs never stops the other jobs of the core. A sent row is deleted after 7 days. Until then a command of
#515 can send it again, for example after restoring the database of a service.

#### 7.2.4. The reads

| Read | Path | When the service does not answer |
| --- | --- | --- |
| The context of an incident | The client calls `GET /api/v1/incidents/{incidentId}/urban-context` on the core, as today. The core calls `GET /api/v1/contexts/{incidentUuid}` | `503 CONTEXT_UNAVAILABLE` with `Retry-After: 30`, from the core |
| The audit list and its dashboard | The client calls `GET /api/v1/audit-entries` and `GET /api/v1/audit-statistics`, as today. nginx sends them to the audit service | `503 AUDIT_UNAVAILABLE`, in the error format of the API: from nginx if the service does not answer, and from the service if its database does not |
| The polygons | The core calls `GET /api/v1/boundaries/{kind}` every hour, with `If-None-Match` | The core keeps its copy |

**The context service.** The core sends its credential as `Authorization: Bearer`, from the variable
`CONTEXT_SERVICE_TOKEN`, and the service answers `401` without it.

- **A context** is `incidentUuid`, `status`, `unavailableReason`, `capturedAt` and `weather` (`condition`
  and `source`). The public answer keeps the fields of today and adds `unavailableReason`.
- **The status** is `PENDING`, `COMPLETE` or `UNAVAILABLE`. The contract of today also lists `PARTIAL` and
  `ERROR`, which no code writes; they go away with #351. There is no `STALE`: the weather is the one of the
  moment of the report, so it does not age. It is needed the day a dataset that ages is shown.
- **`unavailableReason`** says why an incident has no weather, and is `null` with any other status:
  `SOURCE_UNAVAILABLE` (the reading did not arrive in time), `SOURCE_ERROR` (the source gave an answer that
  cannot be used), `OUT_OF_RANGE` (no point of the grid is near) or `NOT_DELIVERED`. It is also `null` in
  an `UNAVAILABLE` that comes from before the move, because the core never stored the reason.
- **An incident that the service does not know yet** (`404` from the service) is `PENDING` for the
  first 24 hours after the report, because its message is on the way. After that the core answers
  `UNAVAILABLE` with `NOT_DELIVERED`. It is the only reason that is not final: if the message arrives
  later, the incident gets its context.
- **The polygons.** `{kind}` is `districts` or `neighbourhoods`. The answer is the GeoJSON that the
  service accepted from the portal, with its SHA-256 as `ETag`; `304` if it did not change, and `404`
  before its first download. While the core has no copy, as in a new installation, it asks every 30 s and
  not every hour. Each new copy gives their district to the incidents that were waiting for it.
- **The import** of [section 9](#9-implementation-and-migration-plan) is
  `PUT /api/v1/contexts/{incidentUuid}/import`, with the position, the accuracy, `reportedAt`, the fields of
  the context and its observations (`measurementType`, `value`, `unit`, `quality`, `source`, `observedAt`,
  `ingestedAt`). It answers `201`, or `200` and changes nothing if the service has the context already.

**The audit service.** Both reads keep their parameters, their answers and their order.

- **What they add** is one object, `delivery`, so that nobody takes the list for complete when it is not:
  `pendingRecords` (the ones waiting in the core, from the last `OutboxStatus`, plus the ones in the
  queue), `statusAt` (the `occurredAt` of that status) and `delayed`. The service sets `delayed` when that
  status is more than 30 s old, and the web then says that later records may be missing. If RabbitMQ does
  not say how many wait in the queue, `pendingRecords` is `null`.
- **The `503` of nginx** replaces its own `502` and `504`, and not an error that the service answers. Its
  body is the `Problem` of the API, with the id that nginx gives the request as `traceId`, which its
  access log also has.
- **The `503` of the service** has the same code and body. It answers it when its database does not
  respond, and when it cancels a query that takes too long (7.4).
- **In development** there is no nginx, so the proxy of Vite sends the same two paths to the service (#516).

**In the core:**

- **The classification history of an incident** keeps its path and its readers. It is read from a table of
  the core, `classification_change`, and no longer from `audit_log`.
- **Pagination.** Every listing of the core and of the services is paginated, as in
  [the API guide](../api.md#listings). That includes the short ones that return a plain array today: the
  categories, the departments, the districts and the photos of an incident or of a report. Two kinds of
  answer have no pages because they are not listings: the aggregates, and the suggestions with a fixed
  maximum (places and incidents to merge into). It does not depend on the services, so it has its own
  issue (#519).

### 7.3. Data model and management

| Database | Owns | Comes from the core |
| --- | --- | --- |
| `core-db` | Incidents and their history, reports, users, notifications, the read-only copy of the polygons, `classification_change` and `outbox_event` | — |
| `context-db` (PostGIS) | The context of each incident and its observations, the weather grid, the polygons and the checks of each source | `urban_context`, `external_observation`, `weather_grid_point`, `weather_grid_reading`, and the download of `boundary_file` and `boundary` |
| `audit-db` | One append-only table, `audit_record`, and the last `OutboxStatus` | `audit_log`, and what the view `audit_entry` takes from other tables |

- **Tables that do not move:** `urban_asset`, `incident_asset` and `data_source_config`. No code of the
  application reads or writes them. The first two are not context and stay in the core for the urban
  assets; the last one is dropped with the tables that moved.
- **The history stays in the core.** Citizens read the status changes of the incident of their report.
  The staff also read its comments and its classification changes. The audit has its own record of the
  same facts, with other readers.
- **The classification history gets its own table.** Today it exists only in `audit_log`, which leaves,
  and the staff cannot read the audit. `classification_change` is written in the same transaction as the
  change, with the reason of the priority, and is append-only.
- **Order.** The audit sorts by `occurredAt` and then by `eventId`, never by arrival. Time in each
  status is calculated from the records of the service.
- **Late incidents.** Three rules of the weather change, so an incident that arrives days late still gets
  the weather of its own moment:
  - The readings of the grid are kept for 7 days, and today for about 6 hours.
  - Each run asks Open-Meteo from the last stored reading, up to those 7 days, and today up to 6 hours. A
    service that was stopped for a day then fills the gap when it returns.
  - The 6-hour wait counts from when the service receives the incident, and today from the report. A
    context ends before that if its reading is older than the 7 days. After a stop, no context ends until
    a run of the grid has got an answer, so the time that the service was stopped does not count.
- **Append-only.** A trigger refuses to change or delete a record, as today. Records are not deleted by
  age: how long to keep them is question Q-1.
- **Migrations.** Each service has its own Flyway history from `V1`
  ([ADR-0014](../adr/0014-database-migrations-flyway.md)).
- **Sample data.** The profiles `dev`, `demo` and `perf` fill the three databases. The script of the core
  stops writing the tables that leave, and ends by putting in the outbox the audit entries of the status
  changes and comments it has just written. It reads those two tables and not the view `audit_entry`,
  because Flyway runs these scripts after the migration that drops the view. The context service has its
  own script for each profile, with the same UUIDs of the incidents. To load a profile again, the
  volumes of the three databases and of RabbitMQ are deleted first.

### 7.4. Failures, concurrency and resilience

| What is down | Citizens | Staff and auditors | Where the data waits | Afterwards |
| --- | --- | --- | --- | --- |
| Context service, or its database | Nothing changes | The detail says that the context is not available right now; the rest works | In its queue | The service takes the messages |
| Audit service, or its database | Nothing changes | Changes work. The audit says that it is not available, with *Try again* | In its queue | The service takes the messages, and *on their way* goes down to 0 |
| RabbitMQ | Nothing changes | New incidents stay with their context `PENDING`, and `UNAVAILABLE` with `NOT_DELIVERED` after 24 hours, until their message arrives. The audit warns that records may be missing | In the outbox of the core | The worker sends them |
| The core, or its database | Cannot report, as today | Cannot work, as today. An auditor who is signed in still reads the audit until the token expires | Nothing new happens | Restarted by Compose |
| Open-Meteo | Nothing changes | The weather stays `PENDING`, and is `UNAVAILABLE` after 6 hours | — | The next run asks for the hours it missed |
| The open data portal | Nothing changes | Nothing changes: the last good polygons stay | — | The next check |

Cloudinary, Nominatim, Brevo and Expo stay in the core and fail as they do today.

**What can go wrong with a message:**

| Case | What happens |
| --- | --- |
| It arrives twice | The second one is ignored and confirmed (`ON CONFLICT DO NOTHING`), by a unique column: `incident_uuid` in the context, `event_id` in the audit |
| It arrives out of order | Nothing depends on the order of arrival |
| The change is rolled back | Its outbox row is rolled back with it, so there is no record without its change |
| It cannot be understood or stored: a broken body, an unknown version or action, a missing value, or an incident that the service already has with another position | It goes to the dead-letter queue at once. The others continue |
| The database of the service is down, or fails for a moment | The service stops its consumer, which returns the messages to the queue, and tries again after a growing wait of up to 1 minute, without a limit. This never sends a message to the dead-letter queue: a long failure would fill it with good messages |

Only a failure of the connection, or one that the database reports as transient, stops the consumer. Any
other one would fail again with the same message. After the fix, a person moves the dead letters back to
their queue with the administrator of RabbitMQ: the deployment guide says how (#515), and no part of the
application has that permission.

**The read of the context:**

- **Timeout:** 2 s for the whole call, connection included.
- **Circuit breaker:** it opens when half of the last 20 calls fail, and tries again after 30 s. A timeout,
  a refused connection, a `5xx` and a `401` are failures. A `404` is a normal answer and counts as a
  success: if not, a stopped RabbitMQ would close the context of every incident.
- **Bulkhead:** 10 calls at once, without waiting. The next one gets the `503`, and the circuit does not
  count it.
- The reads of a user are not retried.

**The reads of the audit,** in nginx: 1 s to connect, and then 2 s for the list and 10 s for the dashboard.
The service cancels a query of the dashboard at 9 s, before nginx, and answers the `503` itself, so
*Try again* does not pile up queries. If the
measurement of #356 on the `perf` data allows it, the limit goes down.

All these values are proposals, and configurable.

**Two runs of the same job.** Each job of the services takes a lock of its database before it calls its
source, and skips its turn if another one has it.

**Starting up:** each part starts without the others, except its own database, and its health says what
it cannot reach. The core is ready even if the services are not.

### 7.5. Security

- **Entry.** nginx is still the only published port. It sends two paths to the audit service and none
  to the context service. The databases and RabbitMQ are not published.
- **Audit service.** It accepts only tokens signed with RS256 by the core, and checks the same as the core
  does today: the type `at+jwt`, the issuer `urbanpulse`, an expiry that is present and not past, and a
  session (`sid`). Only `ADMINISTRATOR` and `AUDITOR` may read. It has no endpoint that writes: only the
  core can publish to RabbitMQ, so nobody can add a record over HTTP.
- **Keys.** The core signs with `JWT_PRIVATE_KEY`. The core and the audit service check with
  `JWT_PUBLIC_KEYS`, which holds one key or two, and the token says which one in its `kid`. To change the
  key, add the new public key to both, change the private one, and remove the old public one after
  15 minutes. Nobody has to sign in again.
- **Change of role.** A user who loses the role keeps reading until the token expires, 15 minutes at
  most. It is the same limit as in the core today, which also takes the role from the token.
- **Change of signature.** The tokens signed with HS256 stop being valid, and the clients renew their
  session on their own. The core does not start without a valid private key.
- **RabbitMQ.** One user for each part, with the permissions of [section 7.2.2](#722-rabbitmq).
- **Secrets.** The private key, the credential of the context service and the passwords come from the
  environment of each container (ADR-0011). Only the core has the private key.
- **Personal data.** The context service stores positions and instants, with no user and no text. The
  audit has names and the titles of the incidents, which is why it has its own database and its own
  readers. No log or metric carries the content of an audit record.
- **Exit to the internet.** The context service reaches only Open-Meteo and the portal, through
  `egress-proxy`. The core loses both.

### 7.6. Operation and deployment

- **Topology.** The Compose files get `context-service`, `context-db`, `audit-service`, `audit-db` and
  `rabbitmq`, each with its health check and its memory limit, and a volume for each database and for
  RabbitMQ. There is one replica of each part. The outbox and the consumers already allow a second one,
  which nothing needs today.
- **Addresses.** Every service listens on the port 8080 inside Compose, where only nginx is published. In
  development, `context-service` is on 8091 and `audit-service` on 8092, on the machine itself: the mobile
  app and the C4 viewer already use 8081.
  `egress-proxy` allows by address, so `context-service` has a fixed one, `10.203.217.9`.
- **Images and CI.** One image and one CI job for each service, with the same checks as the backend.
  The team builds the base of both from its own backend: there is no scaffold from the lecturers (#331).
- **Backups.** One for each database.
- **Cost.** No paid service. The machine needs memory for three Java processes, three PostgreSQL and
  RabbitMQ, which the final measurement records.
- **Indicators (SLIs).** The ones of the monolith apply to each service without changes: latency (p50,
  p95, p99), errors, throughput, availability, database, and calls between services. They are recording
  rules of Prometheus, explained in the
  [load test guide](../../backend/load-tests/practice/README.md#reading-the-slis). The services add:

| Indicator | Says | If it grows |
| --- | --- | --- |
| `sli_context_data_age`, per source | How old the weather and the polygons are | A source or its job is failing |
| `sli_audit_outbox_pending`, `sli_audit_outbox_oldest_age` | Audit records waiting in the core, and the age of the oldest | RabbitMQ is down |
| `sli_audit_queue_depth`, `sli_context_queue_depth` | Messages waiting in the queue | That service or its database is down |
| `sli_audit_dlq_depth`, `sli_context_dlq_depth` | Messages that could not be understood or stored | There is a bug; it should always be 0 |
| `sli_audit_delivery_delay_p95` | Time from a change to its record | The audit is falling behind |

## 8. Decisions and trade-offs

The options and the price of each decision are in section 6. A decision has an ADR when changing it
later is expensive. ADR-0010 is amended, not replaced: the core is still a modular monolith.

| Decision | Where it is recorded |
| --- | --- |
| Two services with their own database, and the UUID as the only shared key (6.1) | ADR-0025 (#329), which amends ADR-0010 |
| Outbox and RabbitMQ; where each service is read; the credential of the core; the circuit breaker (6.2 to 6.5) | ADR-0026 (#330) |
| Access tokens signed with RS256 (6.4) | Its own ADR, which amends ADR-0004 |
| The service downloads the polygons and the core keeps a copy (6.6); how long the readings are kept and from when the wait counts (7.3) | A dated note in ADR-0028, and one in ADR-0018, which counts the wait from the report |
| nginx sends two paths to the audit service, and not all of `/api/` to the core (6.3) | A dated note in ADR-0017 |
| One table for the audit, with copied names (6.7) | No ADR: it is internal to the service |
| The data moves once, with the system closed (6.8) | No ADR: it happens once |
| How it is measured (6.9) | No ADR: ADR-0023 and ADR-0030 already decide it |
| The classification history in a table of the core (7.3) | No ADR: it follows the rule that the history stays in the core |

**Other documents that change,** each in the pull request that builds its part:

- `AGENTS.md`: the sentences that leave the queues, the services and a broker for later, once ADR-0025 and
  ADR-0026 are accepted. ADR-0018 also rejected a broker, for the weather alone; ADR-0026 says why the need
  exists now.
- [Security guide](../security.md#-audit-trail): the entries of the audit store no names today, and will.

## 9. Implementation and migration plan

1. **Measure the monolith** on the tag `v0.4.0` (#371), which can happen while the rest is built.
2. **The base of the services (#331) and the outbox with RabbitMQ (#515),** at the same time.
3. **The context (#349) and the audit (#356, #357),** at the same time. Each one starts from the
   messages of section 7.2, without waiting for the other side.
4. **The change of the reads:** the core reads the context from its service (#351), and nginx sends the
   audit to its service with RS256 (#516).
5. **Resilience tests (#332) and the final measurement (#367).**

**How the existing data moves**, when a deployment goes from `v0.4.0` to `v1.0.0`. It is for a deployment
without a data profile. One with `dev`, `demo` or `perf` does not move: its volumes are deleted, and the
scripts of `v1.0.0` fill the three databases (7.3).

1. **Close the system.** Stop nginx, and then the core. Nobody writes until the last step.
2. **Make a backup** of the core database, and test that it restores.
3. **Start `v1.0.0` without nginx**, with Flyway stopped before its last migration, the only one that drops
   tables. Flyway runs before the application starts, so without this stop the tables would be dropped
   before anything is copied. The stop is the variable `FLYWAY_TARGET`, in the part of the Compose file that
   the core shares with its one-off processes, because they also run Flyway.
4. **Audit.** A migration puts each entry of the view `audit_entry` in the outbox as an `AuditRecord`:
   - Its `eventId` is the public UUID of the entry.
   - Its names and its role are the ones of now, because the old ones were never stored.
   - The text of a reason becomes `reasonGiven`, except in `RESET_MFA`.
   - Another migration copies the classification entries, with their reasons, to `classification_change`
     (#516).
5. **Context.** A one-off process of the core reads the old tables and sends each finished context to the
   import of the service. The ones still `PENDING` go as `IncidentReported`. An old `ERROR` becomes
   `UNAVAILABLE` with `SOURCE_ERROR`. An old `UNAVAILABLE`, or an incident that never had a context, goes as
   `UNAVAILABLE` without a reason. The process can run again: it adds only what is missing. The
   readings of the grid are not copied, because the service asks Open-Meteo for them.
6. **Wait** until no row of the outbox is waiting to be sent and both queues are empty. If a dead-letter
   queue has a message, stop.
7. **Compare both sides:** audit records by action, classification changes, contexts by status, and
   observations. A context that was `PENDING` may be finished in the service. If a number differs, go back.
8. **Open the system.** Start the core again without the stop, so that the last migration drops the old
   tables. Then start nginx.

**Going back** is the same at any step: stop everything, restore the backup, delete the volumes of the two
services and of RabbitMQ, and start `v0.4.0`. Up to step 7 nothing is lost, because the system is closed.
After step 8, what happened since is lost. We accept it because there are only demo data.

**Only one migration drops tables,** the ones of both services, and it is the last one of `v1.0.0`. #516
adds it, after #351. A migration with a higher number would not run during the move, and the core would
not start.

**Effect on the clients:** the move changes no path. It adds two error codes, `unavailableReason` in the
context and `delivery` in the audit, and takes away two statuses of the context that no code writes today. The
mobile app uses none of them, so it does not change because of it. The pages of the short lists (7.2.4)
do change the API, and both apps with it, in their own issue (#519).

## 10. Verification and evaluation strategy

| Requirement | How it is checked | Where |
| --- | --- | --- |
| FR-1, CR-1 | `docker compose up` from a clean clone: everything is healthy, and the core has no old table | Manual (#331, #351, #516) |
| FR-2 | No numeric key in any message or answer between services | CI: contract |
| FR-3 | One record for each kind of change, with every field; none when the change fails | CI: test (#357) |
| FR-4 | A token of each role, an expired one, one signed with another key, and one signed with HS256 using the public key as the secret | CI: test (#356, #516) |
| FR-5 | The weather from a fake Open-Meteo, with its source and dates. The district with the context service stopped | CI: test (#349, #351, #352) |
| QR-1 | Report with the context service, the audit service and RabbitMQ stopped, one at a time | CI: test (#332); k6 |
| QR-2 | Stop each piece during a run of changes and start it again; send the same message twice; stop the core between sending and marking; stop the database of a service for longer than 1 minute; send with no queue bound, and the row stays unsent; send a message with an unknown action between two good ones, and only that one goes to the dead-letter queue | CI: test (#332) |
| QR-3, QR-4 | A service that is stopped, and one that accepts the call and never answers. After 20 answers `404`, an incident with a context still shows it | CI: test, manual (#332) |
| QR-5 | The delay between a report and its weather, as today. With the last reading 20 hours old, an incident of 18 hours ago ends `COMPLETE`, whether its message was waiting in the queue or the service already had it as `PENDING` | Metric (#367); CI: test (#349) |
| QR-6 | The experiments of the k6 practice on `v0.4.0` and on `v1.0.0`, plus one with a service stopped during the load | #371, #367 |
| Data move | The same numbers on both sides, the same classification history before and after, a restored backup, and a clean start with each data profile | CI: test, manual (#351, #516) |

**To compare the two measurements,** they use the same laptop, data, scripts and ten runs of each
experiment. Both
send the load through nginx, because the audit can only be read there after the change.

**What only a real cloud would show:** the network between machines, the availability over weeks, and
the cost.

## 11. Risks, hypotheses and open questions

| ID | Description | If it happens | What we do | Owner |
| --- | --- | --- | --- | --- |
| R-1 | There is one week for two services, a broker and the data move | The delivery is late | The two services are built at the same time from the contracts of section 7.2. The common base has only what both need | Team |
| R-2 | The memory of one machine is not enough | Containers stop, and the measurements are not valid | A memory limit for each container; measured in #367 | #331, #515 |
| R-3 | The old tables are dropped before the copy is complete | Lost history | The system closed, the stop of Flyway, the comparison and the tested backup (section 9) | #351, #516 |
| R-4 | The core and the audit disagree about the same change | Nobody trusts the audit | Both are written in the same transaction, and there is a test for each kind of change | #357 |
| H-1 | The audit is only a few seconds behind the core under load | The dashboard looks old | Measured with `sli_audit_delivery_delay_p95` | #367 |
| H-2 | PostgreSQL creates growing UUIDv7 values inside a transaction, so `eventId` orders two changes of the same instant | Two records of the same instant could change places | A test inserts several events in one transaction and checks the order | #515 |
| H-3 | The request id and the time of each call are enough to explain a slow operation | We would not know where the time goes | Distributed tracing is reconsidered, amending ADR-0030 | #367 |
| Q-1 | How long must the audit records be kept? | The audit grows, and keeps names, without a limit | Until there is an answer, everything is kept | Client |
| H-4 | Open-Meteo gives the readings of the last 7 days in one request for the 20 points | An incident that arrives days late would have no weather | A test against the real source before building the job | #349 |
| R-5 | RabbitMQ loses its volume | The messages in it are already marked as sent | The core can send again the rows of the last 7 days (7.2.3) | #515 |

**Resolved:**

- *Is a message queue the expected mechanism?* Yes, with the outbox (6.2).
- *May the weather come from Open-Meteo and not from AEMET?* Yes (#509).
- *Are SLOs and alerts expected?* No, only the indicators (N4).
- *May the audit be read without passing through the core?* Yes, with RS256 (6.3, 6.4).
- *Where does the reason of a reset of the second factor stay?* It travels to the audit (7.2.1).
- *May the short lists have no pages?* The client did not say. The team paginates them, as the course
  recommends (7.2.4).
- *Does the load of the tests go to the core or to nginx?* To nginx, in both measurements (section 10).

## 12. Review and result

- **Review comments:** pending.
- **Resolution:** pending. Two members of the team accept it; who, when and the result go here.
- **Recorded decisions:** pending; see section 8.
- **Differences from what was agreed with the client:**

| Agreed | Here | Why |
| --- | --- | --- |
| Both systems run in parallel for a release before each change, and a variable sends each read back to the core | The data moves once, with the system closed, and going back is restoring the backup | There is no release in between and there are no real users (6.8) |
| The services are built on the scaffold of the lecturers | The team builds the base | There is no scaffold |
| Traffic data, as an option to keep or drop | Out of scope | The client can still ask for it. It would need its own decision about the source and its terms |
| `urban_asset`, `incident_asset` and `data_source_config` move, in one of the documents | They do not move | Two of the documents disagreed; nothing writes these tables |
| A message goes to the dead-letter queue after 5 failed attempts | Only a message that cannot be understood or stored goes there, at the first one | With its database down, a service would have sent good messages to that queue (7.4) |
| `audit_log` moves to the audit service | Its classification entries also stay in the core, in `classification_change` | The staff read them today and cannot read the audit (7.3) |
| The core accepts tokens of both signatures for 15 minutes | The old ones stop being valid at once | The system is closed for the move, and the clients renew their session on their own (7.5) |
| nginx cuts the reads of the audit at 2 s | At 3 s for the list and 11 s for the dashboard | The query of the dashboard takes 4 s today over the whole history (7.4) |
| A one-off process copies the old audit | A migration puts it in the outbox | With the system closed it runs once, and the worker already sends the outbox (section 9) |
| The text of a reason never travels | It travels for a reset of the second factor | No other table has it, and it would be lost with `audit_log` (7.2.1) |
| ADR-0026 records the change to RS256 | It has its own ADR | It amends ADR-0004, which is about the users and not about the services |
| A context has a part for each source, and `STALE` for old data | It has one weather and no `STALE` | Without traffic data there is one source, and its value does not age (7.2.4) |
| The list of reads without pages, for the client to confirm | The short lists have pages too | The client did not answer, and it is the practice of the course (7.2.4) |
| The monolith is measured on `v0.5.0` | On `v0.4.0` | The team joined both versions |
| The audit event has the type and id of what was changed | It also has its name | The list shows that name today, and the service cannot ask the core for it (6.7) |

- **Differences observed after implementing:** pending.

## Approval checklist

- [x] Problem and scope delimited.
- [x] Drivers and constraints documented, without attributing to the assignment requirements it does not have.
- [x] At least two alternatives compared, or a justification of why there are no viable alternatives.
- [x] Diagrams, data and contracts consistent.
- [x] Failures, security, operation and costs considered in proportion to the change.
- [x] Verifiable acceptance criteria and a reproducible test plan.
- [x] Risks and open questions explicit.
- [ ] Technical review done; ADRs linked where they apply.
