# DD-004 — Observability and SLIs

**Objective:** measure the monolith and the services with the same service level indicators, so
the move to services can be judged with data and its slow or failing parts found.

| Field | Value |
| --- | --- |
| Status | Draft |
| Authors | Julian Lemus (lewas88), owner of [this document][this-dd]; Project Team |
| Created | 2026-11-30 |
| Date of last revision | 2026-12-01 |
| Iteration | Sprint 3: set what is measured before the services, so the same indicators compare them after |
| Reviewers | Two team members, then the client (the lecturers) in class |
| Links | [The observability environment][observability-env] (parent task); [ADR-0023 (load tests in Grafana)](../adr/0023-load-test-observability.md); [ADR-0030 (structured logs)](../adr/0030-structured-logs.md); [the structured logs][logs-task], [the SLI dashboards][dashboards-task], [the baseline][baseline] and [the measurement of the services][services-measurement]; [DD-001 (target architecture)][dd-001], [DD-002 (context service)][dd-002], [DD-003 (audit service)][dd-003]; [the quality scenarios QA-1 to QA-4](../architecture.md#-quality-attribute-scenarios); [the results of the k6 practice](../../backend/load-tests/practice/RESULTS.md) |

## 1. Executive summary

The final delivery asks for an observability environment (k6, Micrometer, structured logs,
Prometheus and Grafana) that evaluates the quality attributes before and after the move to services.
Today the backend has metrics and k6 runs (ADR-0023, load tests in Grafana), but no indicator is
defined, so two measurements cannot be compared on the same terms. This document proposes:

- **The SLIs:** latency at p50, p95 and p99, error rate, availability and throughput, for nine
  user-facing operations and for the work of each service, each with its measurement conditions.
- **SLOs and alerts, as proposals for the client to validate:** taken from the quality scenarios
  QA-1 (response time), QA-2 (reporting while a source is down) and QA-4 (restarts) and from the
  measurements of the practice, never invented.
- **How they are measured:** on the server with Micrometer and from the client with k6, next to the
  structured logs of ADR-0030 (structured logs) in the same Grafana.
- **How a request is followed across services:** by its request id and the client metrics of each
  call, not by distributed tracing.

The audit stays the **internal** observability, read in the application by auditors and
administrators. The main risk is that everything is measured on one laptop: the figures compare the
monolith and the services with each other, but do not predict a real deployment (R-2).

### 1.1. What we ask the client

1. **SLOs and alerts:** the course texts ask for them in a design document, while our planning left
   them out. Do you validate the proposals of sections 7.2.3 and 7.2.4? (Q-1)
2. **Availability over time:** do you expect an availability target for the deployment, such as
   99.9 % a month, or is availability during the test runs enough? (Q-2)
3. **Experiment with a service down:** is experiment 5 (section 10) what you expect? (Q-4)
4. **The SLIs themselves:** are the operations and indicators of section 7.2 the ones to compare
   the monolith and the services with?

## 2. Context and problem

- **Verifiable current situation:**
  - The backend exposes Micrometer metrics at `/actuator/prometheus`, with the latency histogram of
    `http.server.requests` (`management.metrics.distribution.percentiles-histogram` in
    `backend/src/main/resources/application.yaml`). Prometheus scrapes it every 5 s, under the job
    `urbanpulse-backend` (`backend/observability/prometheus.yml`).
  - Grafana has two provisioned dashboards (`backend/observability/grafana/dashboards`). *k6 load
    tests* shows the k6 runs. *UrbanPulse backend* shows the p95 per endpoint, the requests per
    second by status, the CPU, the HikariCP connections, the JVM and one business metric
    (`urbanpulse_incidents_reported_total`). The weather worker also records
    `urbanpulse.weather.contexts` and `urbanpulse.weather.delay`. There are no recording rules and no
    alert rules.
  - The four k6 experiments of the practice (`backend/load-tests/practice`) were measured on
    `b618646` (2026-11-13). They found the capacity, about 120 requests per second of the staff mix
    within QA-1 (response time), and the bottleneck: every database connection busy with about 190
    requests waiting, while the backend used 8 % of CPU
    ([RESULTS.md](../../backend/load-tests/practice/RESULTS.md)).
  - The logs are plain text on stdout, with the request id of `RequestIdFilter` in every line.
    ADR-0030 (structured logs, accepted) decides JSON in the ECS format, collected by Alloy into
    Loki; [the structured logs task][logs-task] builds it.
  - The quality scenarios of the [architecture overview](../architecture.md#-quality-attribute-scenarios)
    measure the response time of the list and detail (QA-1), resilience to a source outage (QA-2),
    the sign-in limit (QA-3) and restarts (QA-4). None of them defines an indicator per operation or
    per service.
- **Problem:** without SLIs, "the services are as fast as the monolith" cannot be checked. Each
  measurement would pick its own operations, windows and percentiles. The baseline would not be
  comparable with the refactor, and no difference could be attributed to it. With three services, a
  slow or failed request also leaves its trace in several processes, and nothing yet says how to
  put those pieces together.
- **Motivation:** [the baseline][baseline] has to be measured on `v0.5.0` before
  [the services scaffold][scaffold], with [the structured logs][logs-task] and
  [the SLI dashboards][dashboards-task] in place. Its SLIs have to be known before then.

### 2.1. Usage scenarios

1. **The baseline run.** The tester starts the environment with one command and runs experiment 2
   of the practice. While the load grows, the SLI dashboard shows the p95 of the map rising and the
   HikariCP connections waiting; the warning alert of section 7.2.4 fires when the p95 passes
   500 ms. After the run, the tester reads the k6 summary of each repetition and records the SLIs,
   with the run's `testid`, in the results document.
2. **A failed request.** A k6 request, or a staff user, gets a `500` whose body carries a
   `traceId`. The developer pastes it in the saved Loki query of [the structured logs][logs-task].
   Grafana lists every line of that request, in the core and in the context service it called, next
   to the metrics of the same minute.
3. **A service down (experiment 5).** During a spike of reports the context service is stopped. On
   the dashboard its availability drops to 0 and the critical alert fires; O1 keeps answering `201`;
   the core's calls to the context service (S2) fail fast and the detail shows the context as
   unavailable. When it is back, its SLIs recover and the alert resolves.
4. **The internal observability.** An auditor opens [the audit dashboard][audit-dashboard] of the
   web application and reads who changed an incident and why. A developer in Grafana only sees how
   many audit records are waiting in the outbox and how old the oldest is, never their content.

## 3. Goals, non-goals and scope

**Goals**

- G1. Every user-facing operation and every service has its SLIs, each with its operation, load,
  data, environment, window and source (section 7.2).
- G2. The monolith ([the baseline][baseline]) and the services
  ([the measurement of the services][services-measurement]) are measured with the same scripts,
  only the base URL changed, so every difference can be attributed to the architecture.
- G3. One request is followed across every service it reached, from one id, in Grafana.
- G4. The external observability (k6, Micrometer, Prometheus, Grafana, Loki) and the internal one
  (the audit) are each shown to the people who need them, with no personal data where it does not
  belong.
- G5. Observation never stops the application: with Prometheus, Loki, Alloy or Grafana down, the
  services keep working.

**Non-goals**

- N1. SLAs: there is no external customer to compensate. The course text on SLIs says the same of
  teams inside one organisation, which work with SLOs only.
- N2. On-call notifications (email, chat, phone): alerts are shown in Grafana on the developer's
  machine, with nobody on call.
- N3. A cloud monitoring product, or observability in the deployment Compose.
- N4. Tuning what the measurements find: each one gets its own issue.

**In scope:** the core backend (incidents, identity, analytics), [the context service][context-service]
and [the audit service][audit-service]: their metrics, logs and health; the `observability` profile
of the development Compose; the k6 scripts of the practice.

**Out of scope:** the web and mobile clients (no real-user monitoring); PostgreSQL's own metrics
beyond what the services record (no exporter); the external providers (Open-Meteo, AEMET, the open
data portal, Cloudinary), except through the calls the services make to them.

## 4. Requirements and architectural drivers

| ID | Type | Need or scenario | Acceptance criterion and evidence | Priority |
| --- | --- | --- | --- | --- |
| QR-1 | Quality | Each user-facing operation and each service has its SLIs | Every SLI of section 7.2.2 appears on the SLI dashboard, per service, during a k6 run | High |
| QR-2 | Quality | The monolith and the services are compared on the same terms | The baseline and the measurement of the services run the same scripts with only the base URL changed; each SLI is reported against the baseline | High |
| QR-3 | Quality | One request is followed across services | One LogQL query by `requestId` returns every line of that request from every service it reached (ADR-0030, structured logs, *How it will be evaluated*) | High |
| QR-4 | Quality | Observation does not affect the application | With Loki, Alloy, Prometheus or Grafana stopped, a citizen still reports (`201`) and the logs still go to stdout (failure cases of the observability environment and of the structured logs) | High |
| QR-5 | Quality | No secrets or personal data in logs, metrics or dashboards | The test of the structured logs finds no value of the *Never logged* list of ADR-0030 (structured logs); metric labels hold path templates and service names, never ids of users or incidents | High |
| QR-6 | Quality | The internal observability (the audit) is read only by auditors and administrators | The audit is shown in the application with its permissions (DD-003, audit service); Grafana shows only counts about the audit pipeline | High |
| QR-7 | Quality | A broken SLO is seen while it happens | The alert rules of section 7.2.4 fire in Grafana during the saturation of experiment 2 and during experiment 5 | Medium |
| CR-1 | Constraint | Course stack: k6, Micrometer, Prometheus and Grafana, plus structured logs | The `observability` profile runs them, pinned (ADR-0023, load tests in Grafana; ADR-0030, structured logs) | High |
| CR-2 | Constraint | Zero cost and one machine (architecture overview, *Constraints*) | No paid service; everything runs in Docker Compose on the developer's machine | High |
| CR-3 | Constraint | The baseline is measured on the monolith before the services exist, and before the client validates this document | The baseline records the SLIs of this document; R-1 covers a change the client asks for | High |

QR-3 and QR-5 come from ADR-0030 (structured logs), QR-4 from the failure cases of the observability
environment, and the thresholds of section 7.2.3 from QA-1, QA-2, QA-4 and RESULTS.md. None is
invented.

## 5. Current architecture and dependencies

- **C4 context and containers:** the deployment view *developer machine* of
  [`workspace.dsl`](../architecture/workspace.dsl) already has Prometheus, Grafana and k6 in the
  `observability` profile. Loki and Alloy join it with [the structured logs][logs-task].
- **Current flow:** k6 sends the load to the backend (`http://localhost:8090/api/v1` in the
  practice) and its results to Prometheus by remote write. Prometheus scrapes the backend every 5 s,
  and Grafana reads Prometheus. The logs are read with `docker compose logs`.
- **Dependencies and constraints:**
  - [DD-001 (target architecture)][dd-001] decides the services and how they talk: the core
    [reads the context from the context service][context-read] by incident UUID, and
    [sends every change to the audit service][audit-delivery] without losing any. Until
    [ADR-0025 (services with their own database)][adr-0025] and
    [ADR-0026 (communication, security and resilience between services)][adr-0026] are accepted,
    this document treats those calls as proposals.
  - [The services scaffold][scaffold] of the lecturers brings each service's health and Prometheus
    endpoint. This document only asks that it follows sections 7.2 and 7.3.
  - [The audit dashboard][audit-dashboard] of the application and [the auditor role][auditor-role]
    come from [DD-003 (audit service)][dd-003].
  - The libraries: Micrometer and the Actuator ship with Spring Boot; Prometheus is
    Apache 2.0; Grafana, Loki and k6 are AGPLv3 and Alloy is Apache 2.0. All of them are used as
    tools, unmodified and not distributed, so their licences put no obligation on the product.

## 6. Alternatives considered

Following the cost of being wrong, the choices are split in two:

- **High cost of being wrong:** what is measured and where, how a request is followed, who sees
  the audit, and the alerts. A wrong SLI, or a wrong environment, cannot be fixed once the monolith
  is gone: the baseline would have to be measured again on an architecture that no longer runs.
  These choices get a full comparison (6.1 to 6.5).
- **Low cost of being wrong:** these are changed in an hour if they turn out wrong, so they are
  only listed under *Low-cost choices*.

### 6.1. Where the SLIs are measured

| Alternative | Description | Advantages | Drawbacks and risks | Available evidence |
| --- | --- | --- | --- | --- |
| A. k6 only | The SLIs are the k6 summary of each run | The latency the client sees, network included; already the method of the practice | Only exists while a test runs; it cannot tell which service is slow; no view per service | RESULTS.md |
| B. Micrometer only | The SLIs are read from `http.server.requests` in Prometheus | Continuous, per service and per endpoint; it shows a service slowing down in the middle of a request chain | It does not see the time before the server (nginx, a refused connection, k6's own queue) nor `dropped_iterations` | The *UrbanPulse backend* dashboard |
| **C. Both (proposed)** | k6 gives the reported numbers of each experiment; Micrometer gives the same SLIs per service, live and during the runs | The client's view and the cause inside the system, as ADR-0023 (load tests in Grafana) already does for the monolith | Two numbers for the same thing that differ slightly; the document must say which one is reported | ADR-0023 (load tests in Grafana): the bottleneck was found by reading both |

### 6.2. Following a request across services

| Alternative | Description | Advantages | Drawbacks and risks | Available evidence |
| --- | --- | --- | --- | --- |
| **A. Request id in the logs and `X-Request-ID`, plus client metrics (proposed)** | The request id of ADR-0030 (structured logs); each call from the core to another service is also timed by Micrometer (`http.client.requests`) | Nothing new to run; the logs answer "what did this request do", and the client metrics answer "how long did the core wait for each service" | No timeline of one request; asynchronous work loses the id unless it travels with the message | ADR-0030 (structured logs); `RequestIdFilter` |
| B. Micrometer Tracing with OpenTelemetry and Tempo | Every request gets a trace with one span per service and call | The time of each step of one request, in Grafana; the p99 of a chain split by service | An exporter in every service and two more containers, for a question the client metrics already answer per operation | ADR-0023 (load tests in Grafana) and ADR-0030 (structured logs) rejected it for now |
| C. Logs only | The request id, without client metrics | The least work | The time spent waiting for another service is only known by subtracting timestamps by hand | — |

### 6.3. Where the internal observability (the audit) is shown

| Alternative | Description | Advantages | Drawbacks and risks | Available evidence |
| --- | --- | --- | --- | --- |
| **A. In the application, and only pipeline counts in Grafana (proposed)** | Auditors and administrators read the audit in the audit dashboard; Grafana shows how many records wait, are delivered or fail, and how old the oldest waiting one is | The permissions of the auditor role apply; no personal data in Grafana; the operator still sees whether the audit is falling behind | Two places to look | Requirements, *Final Delivery*: the audit's own database is a privacy measure |
| B. Grafana reads the audit database | A PostgreSQL data source on the audit database | Every chart in one tool | Skips the auditor role and its permissions; actors and reasons in a developer tool; the audit database stops being private | — |
| C. The audit as logs in Loki | Each audit record is also a log line | One query language | Loki keeps logs 7 days (ADR-0030, structured logs) and has no permissions per role; the audit must not be lost or deleted | ADR-0030 (structured logs), *Retention* |

### 6.4. Where the measurements run

| Alternative | Description | Advantages | Drawbacks and risks | Available evidence |
| --- | --- | --- | --- | --- |
| **A. The `observability` profile on one developer laptop, the same for the baseline and the services (proposed)** | The stack of the practice, with Loki and Alloy added, and the machine recorded | Zero cost; the baseline and the refactor on the same hardware; already used | k6, the services and the databases share the CPU, so the figures are relative to that laptop | RESULTS.md, *Conditions* |
| B. A cloud VM for the system and another for k6 | Closer to a real deployment | k6 does not take CPU from the system | Cost, an environment that does not exist yet, and no baseline on it | — |
| C. A cloud monitoring product (Grafana Cloud) | Hosted Prometheus, Loki and Grafana | Nothing to run | Logs and metrics leave the machine; out of scope of the observability environment | — |

### 6.5. How a broken SLO is noticed

| Alternative | Description | Advantages | Drawbacks and risks | Available evidence |
| --- | --- | --- | --- | --- |
| **A. Grafana alert rules, provisioned from the repository (proposed)** | Rules on the SLIs of section 7.2, shown in Grafana's alert list | Built into the Grafana that already runs; versioned with the dashboards | Nobody is notified outside Grafana; acceptable with nobody on call (N2) | Grafana is provisioned from `backend/observability/grafana` |
| B. Prometheus rules and Alertmanager | Rules in Prometheus, notifications routed by Alertmanager | The standard for notifying people on call | One more container and its configuration, for notifications nobody would receive | — |
| C. No alerts, only the dashboard | Someone watches the panels | Nothing to add | A breach during a long run is missed if nobody is looking at that panel at that moment | — |

**Comparison criteria:** in the order of the quality attributes of the
[architecture overview](../architecture.md#quality-attributes): privacy first, then whether the
monolith and the services can be compared, cost, and the work for a team of five.

**Proposed choice and justification:** 6.1 C, 6.2 A, 6.3 A, 6.4 A and 6.5 A.

- They reuse what ADR-0023 (load tests in Grafana) and ADR-0030 (structured logs) already set up.
- They add no container beyond Loki and Alloy.
- They keep the audit and the personal data out of the developer tools.
- They measure the baseline and the services in the same way.

Distributed tracing (6.2 B) is the one option kept open: H-2 in section 11 says when it is
reconsidered.

### Low-cost choices

- **Percentiles on the server:** computed by Prometheus with `histogram_quantile` from the buckets
  Micrometer already publishes. Percentiles precomputed in each process cannot be added across
  services.
- **Availability of a service:** from Prometheus's own scrape (`up`). A synthetic probe (Blackbox
  exporter) is one more container for the same answer on one machine.
- **Names of the SLIs:** the recording rules of the SLI dashboards use the names of section 7.2.2.
- **Layout of the dashboard:** decided with the SLI dashboards.

## 7. Proposed design

### 7.1. Overview and C4 diagrams

- **Context (L1):** no change.
- **Containers (L2):** no change for the application. The observability containers are not part of
  the product.
- **Deployment, developer machine:** Loki and Alloy join the `observability` profile. Prometheus
  scrapes one target per service: `urbanpulse-core` (the current `urbanpulse-backend` job, renamed
  when the services exist), `urbanpulse-context` and `urbanpulse-audit`.

**Flow of one measurement.** Solid arrows are synchronous calls, dashed ones asynchronous; the audit
reaches people only through the application, never through Grafana.

```mermaid
flowchart TB
    k6["k6<br/>load of each experiment"]

    subgraph app["Application (Docker Compose)"]
        direction LR
        core["Core<br/>incidents, identity, analytics"]
        ctx[("Context service<br/>own database")]
        aud[("Audit service<br/>own database")]
        core -->|"context by incident UUID"| ctx
        core -.->|"audit records, outbox"| aud
    end

    auditors["Auditors and administrators<br/>audit dashboard of the web app"]

    subgraph obs["Observability profile (developer machine only)"]
        direction LR
        prom[("Prometheus<br/>metrics, SLI rules")]
        alloy["Alloy<br/>log collector"]
        loki[("Loki<br/>logs, 7 days")]
        graf["Grafana<br/>SLI dashboard, alerts, logs"]
        alloy --> loki
        prom --> graf
        loki --> graf
    end

    k6 -->|"HTTP requests (O1 to O9)"| core
    k6 -->|"results, remote write"| prom
    app -->|"metrics, scraped every 5 s"| prom
    app -.->|"JSON logs on stdout"| alloy
    aud --> auditors
```

The editable source of the C4 diagrams is `docs/architecture/workspace.dsl`. Loki and Alloy are
added to it with [the structured logs][logs-task], when they are built.

### 7.2. SLIs, SLOs and alerts

#### 7.2.1. The operations and the services

**User-facing operations.** The endpoints are those of `main` today.
[The citizen reports][citizen-reports] and [the pagination][pagination] change some of them before
the baseline, which updates the scripts to them without changing the operation.

| Op | Operation | Endpoint today | Who | Where the time goes after the refactor |
| --- | --- | --- | --- | --- |
| O1 | Report an incident | `POST /incidents` | Citizen | Core only: the context is pending and fetched later (QA-2, reporting while a source is down) |
| O2 | First page of a list (inbox, *My reports*, work queue) | `GET /incidents` | Every role | Core |
| O3 | Incident detail and its urban context | `GET /incidents/{id}`, `GET /incidents/{id}/urban-context` | Staff; the citizen reads the detail of their own, not the context | Core, and the context service for the context |
| O4 | History of an incident | `GET /incidents/{id}/status-changes` | Staff, citizen | Core |
| O5 | Map | `GET /incident-locations` | Staff | Core |
| O6 | Dashboard | `GET /incident-statistics` | Staff | Core |
| O7 | Operational report | `GET /incident-reports` | Analyst, administrator | Core |
| O8 | Change the status of an incident | `POST /incidents/{id}/validation`, `…/rejection`, `…/acceptance`, `…/resolution`, `…/closure`, `…/reopening`, `POST /incidents/{id}/assignments` | Operator, administrator, technician | Core, and the audit service through the outbox, after the answer |
| O9 | Sign in | `POST /sessions` | Every role | Core |

**The work of each service**, which no user-facing operation shows on its own:

| ID | Service | What is observed | Why |
| --- | --- | --- | --- |
| S1 | Each service | The SLIs of each of its endpoints, including the calls between services | Tells which service a slow operation waits for |
| S2 | Core | Each call to the context and audit services | The time the core waits for each service, without tracing (6.2 A) |
| S3 | Context | The age of the newest data of each source (weather, open data), and the extractions that fail | Stale data must not pass as current (`AGENTS.md`, section 3); see DD-002 (context service) |
| S4 | Context | The delay between a report and its weather context | The same measure before and after the move (`urbanpulse.weather.delay`, in the core today) |
| S5 | Audit | Records waiting in the outbox, the age of the oldest, and the records delivered and failed | Shows the audit falling behind or not arriving, without showing what it says (6.3 A) |
| S6 | Each service | The database: query latency, connections active and waiting | The bottleneck of the practice was the database connections, not the CPU |

#### 7.2.2. The SLIs

Each SLI is a recording rule of the SLI dashboards, named as below. It is computed per
`application` (the service) and, where it says so, per operation, which is the `uri` and `method` of
the endpoints of 7.2.1.

| Indicator | What it measures | Interpretation | Source |
| --- | --- | --- | --- |
| `sli_http_latency_p50` | Latency at the 50th percentile, per operation | Half of the requests take at most this: the typical user | `histogram_quantile` over `http_server_requests_seconds_bucket`; k6 `http_req_duration` by the `name` tag |
| `sli_http_latency_p95` | Latency at the 95th percentile, per operation | 95 % of the requests take at most this | As above |
| `sli_http_latency_p99` | Latency at the 99th percentile, per operation | The tail: in a chain of services, one slow service shows here first | As above |
| `sli_http_error_ratio` | Share of requests answered `5xx` or not answered (timeout, connection refused), per operation | How many requests fail because of the system | `5xx` over all, from `http_server_requests_seconds_count`; k6 `http_req_failed`, with the expected `4xx` of each script marked as expected |
| `sli_http_throughput` | Requests per second answered without error, per operation; incidents created per second | The work the system does at that load; with an arrival-rate test, what it could not even receive is `dropped_iterations` | `rate(http_server_requests_seconds_count{status!~"5.."})`; `rate(urbanpulse_incidents_reported_total)`; k6 `http_reqs` |
| `sli_service_availability` | Share of time the service was up and answered its scrape, per service | The proportion of time the service was able to serve requests | `avg_over_time(up[…])` per job, read with `/actuator/health` |
| `sli_dependency_latency_p95` and `sli_dependency_error_ratio` | Latency and failures of each call of the core to another service (S2) | How much of an operation's time, and of its failures, comes from the service it calls | `http_client_requests_seconds` of the core, by `client.name` and `uri` |
| `sli_db_query_latency_p50` and `sli_db_query_latency_p95` | Latency of the repository calls of each service (S6) | Whether a slow operation is slow in the database | `spring_data_repository_invocations_seconds`, with its histogram turned on like `http.server.requests` |
| `sli_db_connections_pending` | Requests waiting for a database connection (S6) | Above 0 for long, the pool is the bottleneck, as in experiment 2 | `hikaricp_connections_pending` |
| `sli_context_data_age` | Age of the newest data of each source (S3) | Data older than its validity is stale, not current | A gauge of the context service, by source, built with [the context service][context-service-task] |
| `sli_audit_outbox_pending` and `sli_audit_outbox_oldest_age` | Audit records waiting to be delivered, and the age of the oldest (S5) | Growing while the audit service is down; back to 0 once it is back | Gauges of the core's outbox, built with [the audit delivery][audit-delivery] |

How the SLIs are read:

- **A `4xx` is not an error of the service:** it is the client's mistake or a rule of the API, so
  it counts for the throughput and not for the error ratio. A `429` of the sign-in limit (QA-3,
  sign-in limit) is shown on its own, because a k6 script that hits it is badly written, not a slow
  service.
- **The mean is never an SLI:** it hides the tail. Experiment 3 shows why: the p50 of a report
  barely moves with 40 users on the map, while its p99 is 8 times higher.
- **Missing metrics:** `sli_context_data_age` and the outbox gauges do not exist yet. They are named
  here so the services build them; the metric under each one is chosen there, under the
  `urbanpulse.` prefix of the existing ones.

**Measurement conditions.** Unless a row says otherwise, every SLI of the baseline and of the
measurement of the services is measured under the conditions of the practice, so that the only
difference between the two measurements is the architecture:

| Condition | Value |
| --- | --- |
| Code | The baseline: the `v0.5.0` release. The measurement of the services: the release with the services. Each records its tag and commit |
| Machine | The same laptop for both, recorded as in RESULTS.md (CPU, memory, operating system, Docker version and the CPUs and memory of its VM, on mains power) |
| Data | The `perf` profile with 100,000 incidents; 1,000 to 1,000,000 for experiment 4. The database (and each service's database) reset to the same rows before each repetition that writes |
| Load | Each experiment of the practice, with its executor and VUs: experiment 1 (each operation alone, 10 VUs, 60 s) for O1 to O9; experiment 2 (the staff mix) for capacity and throughput; experiment 3 (the spike of reports with 40 users on the map) for O1 and O5; experiment 4 for the volume. Plus experiment 5 (section 10) |
| Method | 30 s of unmeasured warm-up, **ten runs per configuration** (`REPETITIONS=10` in `run.sh`; the practice ran three), the mean with the lowest and the highest; sign-in once in `setup()`. With ten runs, one disturbed run moves the mean less, and the range shows the real variability of the laptop. The baseline is measured anew with ten, not taken from the three runs of RESULTS.md |
| Window | k6: the whole measured phase of a run. Prometheus: `rate` over 1 minute on the dashboard; over the measured phase, by the run's `testid`, for the results |
| Reported value | The k6 value for latency, error ratio and throughput; Micrometer to explain it, and for the SLIs k6 cannot see |
| Settings | Second factor off for the scripts (`MFA_REQUIRED_ROLES=`) and the external sources off or replaced by doubles, as in the practice; recorded, because they change what a request does |

#### 7.2.3. The proposed SLOs

> [!IMPORTANT]
> These SLOs are **proposals for the client to validate**, not decisions. The planning of the
> observability environment left SLOs out, while the course texts on design documents and on SLIs
> ask for them next to the monitoring and the alerts; section 11, Q-1, records it.

Each SLO takes its threshold from an existing quality scenario or from a measurement, under the
conditions of 7.2.2:

| SLO | Indicator | Target | Where the threshold comes from | Measured so far |
| --- | --- | --- | --- | --- |
| SLO-1 | `sli_http_latency_p95` of O1 to O9 | ≤ 500 ms, at the load of experiment 1 and up to 100 requests per second of the staff mix | QA-1 (response time) | Met by the operations measured: highest p95 309 ms (O7) in experiment 1; 247 ms at 100 requests per second in experiment 2. O8, O9 and the context read of O3 were never measured: first in the baseline |
| SLO-2 | `sli_http_latency_p50` of O1 to O5, O8 and O9 | ≤ 200 ms, same load | The course's example of a latency SLO, checked against the measurements | Met by the operations measured: highest p50 160 ms (O5); O8 and O9 first in the baseline. O6 and O7 are left out: their aggregates measured 229 and 267 ms at p50, so for them only SLO-1 applies |
| SLO-3 | `sli_http_error_ratio` of O1 to O9 | 0 %, at the same loads | QA-1 (response time: *no errors*) | Met by the operations measured: no error in experiments 1 to 3 at 100,000 incidents |
| SLO-4 | `sli_http_error_ratio` of O1 | 0 % with the context service, the audit service or an external source down, and its p95 within SLO-1 | QA-2 (reporting while a source is down), extended to the services by [the target architecture][target-architecture] | Holds by construction in the monolith (QA-2); measured in experiment 5 |
| SLO-5 | `sli_audit_outbox_pending` | Back to 0 once the audit service is back, with no record lost | [The measurement of the services][services-measurement] (*no lost report or audit record*) and [the resilience tests][resilience-tests] | Not yet: built with [the audit delivery][audit-delivery] |
| SLO-6 | `sli_service_availability` after a start | Each service healthy within 60 s of its start | QA-4 (restarts) | The core: checked by hand (QA-4); each service with [the services scaffold][scaffold] |

**Error budget.** The budget of an SLO is 100 % minus its target. SLO-3 and SLO-4 have a target of
0 % errors, so their budget is zero: any `5xx` breaks them. That is right for a test run with known
load and data. It would not be for a deployment running for months, where some failures are
unavoidable. No SLO of availability over time is proposed (for example 99.9 % a month, about
43 minutes of downtime). The observability only runs during test runs on a laptop, so that
percentage would measure the laptop, not the system. Section 11, Q-2, asks the client whether it
expects one for the deployment.

#### 7.2.4. Monitoring and alerts

Grafana evaluates the rules (6.5 A) and lists them in its alert view; nobody is notified outside it
(N2). They are proposals, provisioned from the repository with the SLI dashboards:

| Indicator | Warning | Critical | Where it comes from |
| --- | --- | --- | --- |
| `sli_http_latency_p95`, per operation | > 500 ms for 5 min | ≥ 3 s for 2 min | Warning: SLO-1. Critical: the course's example of a critical alert, which matches the saturation of experiment 2 (p95 of 3.5 to 4 s) |
| `sli_http_error_ratio`, per operation | > 0 for 5 min | > 0 for 5 min on O1 (reporting) | SLO-3 and SLO-4: reporting is the attribute the team puts right after privacy |
| `sli_service_availability`, per service | — | The service has not answered its scrape for 1 min | SLO-6; experiment 5 must make it fire |
| `sli_db_connections_pending` | > 0 for 5 min | — | Experiment 2: the pool was the bottleneck before the latency grew |
| `sli_audit_outbox_oldest_age` | Older than the last retry of the outbox | — | SLO-5; the retry schedule is set with [the audit delivery][audit-delivery] |

An alert on a secondary metric, such as a peak of CPU, is not proposed: the course text asks for
critical alerts only when the user's SLO is degraded.

### 7.3. Interfaces and contracts

No change to the public API. Each service exposes, besides its own API:

- `/actuator/health`, with its readiness and the dependencies it cannot reach
  ([the services scaffold][scaffold]).
- `/actuator/prometheus` with the latency histograms of `http.server.requests` and
  `spring.data.repository.invocations`, and a common `application` tag set from
  `spring.application.name` (`management.metrics.tags.application`). One dashboard then shows
  every service by that tag.

How the calls between services are observed:

- The core makes them with the `RestClient.Builder` that Spring Boot configures, so Micrometer
  times them (S2). A client built with `RestClient.builder()`, as `NominatimClient` does today,
  records nothing.
- Every call carries `X-Request-ID` (ADR-0030, structured logs).
- The outbox message to the audit service carries the request id of the change, so the
  asynchronous delivery is found by the same query.

### 7.4. Data model and management

- **Prometheus:** the metrics of the services and the k6 runs, in the `prometheus-data` volume of
  the profile, with Prometheus's default retention of 15 days. The SLI dashboards add the recording
  rules of 7.2.2, provisioned from the repository, so a restart of Prometheus brings them back.
- **Loki:** the logs of the application's containers, kept 7 days (ADR-0030, structured logs).
- **The results of the baseline and of the measurement of the services:** each run's k6 summary is
  kept in `results/`, which Git ignores. `tables.py` rebuilds the tables of a versioned results
  document from them, as RESULTS.md does. The dashboards go into that document as screenshots,
  because the Prometheus volume is not a record.

### 7.5. Failures, concurrency and resilience

- Prometheus, Loki, Alloy or Grafana down: the services keep working and writing to stdout. Only
  the observation stops. Nothing in the application calls them.
- A service not scraped: its availability is 0 and its other SLIs show *No data*, never a zero. A
  value that is unknown is not a value that is good (`AGENTS.md`, section 3).
- A service down during a measurement: that is experiment 5, measured on purpose (section 10).
- The load generator saturated: k6 counts `dropped_iterations`, and the results say so, as the
  practice did.

### 7.6. Security, privacy and regulation

**Security**

- The `observability` profile runs only on a developer's machine, with ports on `127.0.0.1`
  (ADR-0023, load tests in Grafana). The deployment Compose runs none of it.
- `/actuator/prometheus` of each service holds counts and timings, and is never routed by nginx
  (ADR-0023, load tests in Grafana; [security guide](../security.md)).
- Alloy reads the Docker socket, acceptable only on a developer's machine (ADR-0030, structured
  logs).

**Privacy**

- What is never logged is the list of ADR-0030 (structured logs); the services adopt it from the
  start ([the services scaffold][scaffold]).
- Metric labels hold the path template (`/api/v1/incidents/{incidentId}`), never an id of an
  incident or a user. A label with one value per request would also multiply the series, as
  ADR-0030 (structured logs) explains for Loki.
- Retention is bounded: 7 days in Loki, 15 in Prometheus, on the developer's machine only.
- The audit, which holds actors and reasons, is read only in the application with the auditor role
  (6.3 A).

**Regulation**

- The `perf` data is generated, and the logs and metrics hold no personal data, so the evaluation
  processes none.
- The licences of the tools are covered in section 5.

### 7.7. Operation and deployment

| Environment | What runs | Observability |
| --- | --- | --- |
| Development | The services and their databases with Compose; the `observability` profile when wanted | Grafana with the SLI dashboard and its alerts, the logs, and the k6 and backend dashboards (ADR-0023, load tests in Grafana) |
| Evaluation (the baseline and the measurement of the services) | The same Compose, on the laptop of 7.2.2, with the `perf` data | The same, plus k6 from the same laptop |
| Deployment | The deployment Compose | JSON logs read with `docker compose logs`, and each service's health. No Prometheus, Loki or Grafana |

One command starts the whole environment:
`docker compose --profile app --profile observability up -d`, documented with the structured logs
and the SLI dashboards.

### 7.8. Logging

The events and fields are those of ADR-0030 (structured logs); this document only adds what the
services need:

- **At start-up:** each service logs its name, its version and the dependencies it reaches or not,
  so a failed start of experiment 5 is told apart from a slow one.
- **On every call to another service:** the service called, the status and the time, with the
  request id; never the body.
- **On every failure of a dependency:** the dependency and the reason (timeout, refused, `5xx`),
  once per retry, never with the data sent.
- **On every outbox delivery that fails:** the record's id and the attempt, never its content.

## 8. Decisions and trade-offs

| Proposed decision | Benefit | Cost or consequence | Needs an ADR? |
| --- | --- | --- | --- |
| SLIs measured in k6 and in Micrometer, k6 reported | The user's view and the cause, per service | Two numbers per SLI; the results say which is reported | No: ADR-0023 (load tests in Grafana) already combines them |
| SLOs taken only from QA-1, QA-2, QA-4 and the measurements | The client validates targets with evidence behind them | No availability target over time (Q-2) | No: they refine the quality scenarios of the architecture overview once accepted |
| Alerts as Grafana rules, nobody notified | A breach is seen during a run, with no new container | Nobody is woken up; acceptable without on-call | No |
| Request id and client metrics instead of distributed tracing | Nothing new to run | No timeline of one request; reconsidered by H-2 | No: ADR-0030 (structured logs) decided it; amended only if H-2 fails |
| The audit shown only in the application; Grafana gets only the outbox counts | Privacy and the auditor role kept | Two places to look | No: DD-003 (audit service) and its ADRs decide the audit |
| The baseline and the refactor on the same laptop | Comparable numbers at zero cost | Absolute figures valid only for that laptop | No |

**Derived architectural decisions:**

- **What it builds on:** [ADR-0023 (load tests in Grafana)](../adr/0023-load-test-observability.md)
  and [ADR-0030 (structured logs)](../adr/0030-structured-logs.md), both accepted.
- **What it would change:** nothing yet. If H-2 fails, ADR-0030 (structured logs) is amended for
  distributed tracing.
- **Once accepted:** the SLOs refine QA-1 to QA-4 in the architecture overview, in the pull request
  that records the client's result.

## 9. Implementation and migration plan

**Milestones**

1. **Wednesday 2026-12-02, the monolith observed and measured:**
   - [The structured logs][logs-task]: the JSON logs of ADR-0030 (structured logs) in the core, Loki and Alloy, and a
     saved query by `requestId`.
   - [The SLI dashboards][dashboards-task]: the recording rules, dashboard and alerts of 7.2 for
     the core, with the `application` tag.
   - [The baseline][baseline] on `v0.5.0`, with the scripts updated to the endpoints of
     [the citizen reports][citizen-reports], [the external photo storage][photo-storage] and
     [the pagination][pagination].
2. **Thursday 2026-12-03, the design validated:** this document presented to the client.
   Section 12 records the result.
3. **Sprint 4, the services observable from their first commit:**
   - [The services scaffold][scaffold]: health, metrics and the log format.
   - [The context service][context-service-task] and [the audit delivery][audit-delivery]: the
     metrics of S3 and S5.
   - [The context read from the context service][context-read]: the client metrics of S2.
4. **Sprint 4, the services measured:** [the measurement of the services][services-measurement],
   the same experiments plus experiment 5, compared with the baseline.

**Dependencies:** ADR-0030 (structured logs, accepted), [DD-001 (target architecture)][dd-001] for
the services and their calls, [DD-003 (audit service)][dd-003] for the audit. **Impact on earlier
versions:** none on the API. The logs of a backend run in a container become JSON (ADR-0030,
structured logs).

## 10. Verification and evaluation strategy

| Requirement | Test or experiment | Environment and data | Metric or threshold | Expected evidence |
| --- | --- | --- | --- | --- |
| QR-1 | A k6 run of experiment 2 with the dashboard open | Evaluation, `perf` 100,000 | Every SLI of 7.2.2 shows data per service; a service not scraped shows *No data* | Screenshot with the SLI dashboards |
| QR-2 | Experiments 1 to 4 of the practice, ten runs each, on `v0.5.0` (the baseline) and on the services | Evaluation, conditions of 7.2.2 | SLO-1 to SLO-3; each SLI of O1 to O9 against the baseline, and each value that gets worse explained as a trade-off | The results documents of the baseline and of the measurement of the services |
| QR-2 | **Experiment 5, a service down:** experiment 3 (spike of reports, 40 users on the map) plus detail and status changes, with the context service stopped and then the audit service stopped, during the load | Evaluation, ten runs of each configuration | SLO-4 and SLO-5; the latency of O3 with the context unavailable; the time to empty the outbox once the audit is back | Results of the measurement of the services; the degraded cases of [the resilience tests][resilience-tests] |
| QR-3 | Search the `traceId` of a failed k6 request in Grafana | Evaluation, during a run | One LogQL query returns every line of that request, in every service | The evaluation of ADR-0030 (structured logs); manual case of the structured logs |
| QR-4 | Stop Loki, then Prometheus, during a run | Development | O1 keeps answering `201`; the logs keep going to stdout | Manual case of the structured logs |
| QR-5 | Sign-in, password change and a report with a photo, then read the logs and the metric labels | CI and development | No value of the *Never logged* list of ADR-0030 (structured logs); no id of a user or incident in a label | The test of the structured logs |
| QR-6 | Open Grafana as a developer | Development | No audit record, actor or reason in any dashboard | Review of the SLI dashboards |
| QR-7 | The saturation of experiment 2 (`ramping-arrival-rate`) and experiment 5 | Evaluation | The p95 warning and critical alerts fire during the saturation; the availability alert fires with the service stopped and resolves once it is back | Screenshots of the alert list |

**What only a real cloud would validate:**

- The absolute latencies with the load generator on another machine.
- The network between services on separate hosts.
- Availability over days instead of a test run.

On one laptop the figures compare the two architectures with each other; they do not predict the
deployment.

## 11. Risks, hypotheses and open questions

### Open problems

| ID | Type | Description | Impact | Action and owner |
| --- | --- | --- | --- | --- |
| Q-1 | Question | The planning of the observability environment and of the SLI dashboards leaves SLOs and alerts out ("the lecturers ask only for the SLIs"), while the course texts on design documents and on SLIs ask for SLOs and their monitoring and alerts | Whether the SLI dashboards build the alert rules, and whether the SLOs refine QA-1 to QA-4 | Proposal: keep them as proposals (7.2.3, 7.2.4), ask the client in class, and update the planning with the answer. Owner: Julian Lemus |
| Q-2 | Question | Does the client expect an availability SLO over time for the deployment, such as 99.9 % a month? | Needs monitoring in the deployment, out of scope of the observability environment | Asked in class |
| Q-3 | Question | Do the baseline and the measurement of the services send the load to the core directly, as the practice did, or through nginx, as the clients do? | With the services, some reads may only be reachable through nginx ([the services scaffold][scaffold]; ADR-0026, communication between services) | Proposal: both through the same entry point. If any operation of O1 to O9 is routed by nginx after the refactor, both go through nginx. Decided with [DD-001 (target architecture)][dd-001] |
| Q-4 | Question | Is experiment 5 (a service down during the load) what the client expects as "the k6 experiments plus one with a service down"? | Changes the measurement of the services | Asked in class |
| R-1 | Risk | The baseline is measured before the client validates the SLIs of this document | An SLI the client asks for may be missing from the baseline | Every run's k6 summary is kept, and Prometheus keeps 15 days, so a new SLI built on the same metrics is recomputed without measuring again. A new metric means measuring `v0.5.0` again. Owner: Julian Lemus |
| R-2 | Risk | k6, the services and up to three databases share one laptop | The figures only compare the two architectures with each other; with three databases instead of one, the CPU available to each changes, and k6 takes CPU from the system | The conditions of 7.2.2 recorded; the results say when the generator saturates. Owner: Julian Lemus |
| R-3 | Risk | `histogram_quantile` interpolates inside a bucket | The server p99 differs from k6's | The reported value is k6's (7.2.2); Micrometer explains it |
| R-4 | Risk | A client not built from Spring's `RestClient.Builder` records no `http.client.requests` | `sli_dependency_*` shows no data for that call | Section 7.3; checked in the review of the context read and of the audit delivery |
| R-5 | Risk | Ten runs per configuration instead of three multiply the measuring time by more than three: experiment 1 alone took about 35 minutes with three runs of eight operations (RESULTS.md), so it takes about two hours with ten runs of nine | The baseline may not fit in the day planned for it | Start the baseline as soon as `v0.5.0` is released, run the experiments unattended with `run.sh`, and record in the results any configuration with fewer than ten runs and why. Owner: Julian Lemus |
| H-1 | Hypothesis | Reading the context from the context service keeps O3 within SLO-1 at the load of experiment 1 | If not, the detail gets slower with the services | Measured with the services; the trade-off explained there |
| H-2 | Hypothesis | The request id and `sli_dependency_*` are enough to know where the time of a slow operation goes | If not, distributed tracing (6.2 B) is needed | If the measurement of the services finds an operation slower than the baseline that S1 and S2 cannot explain, DD-004 is revised and ADR-0030 (structured logs) amended. Owner: Julian Lemus |

### Resolved problems

| ID | Question | Resolution |
| --- | --- | --- |
| P-1 | Is availability the share of requests that succeed, or the share of time the service is up? | The share of time, as the course text on SLIs defines it: `sli_service_availability`. The share of requests that fail is the error ratio, a separate SLI |
| P-2 | Is the mean latency reported? | No: percentiles only (p50, p95, p99), as the course text asks; the mean hides the tail that a chain of services makes worse |
| P-3 | SLAs? | None: there is no external customer, and teams inside one organisation work with SLOs only (N1) |

## 12. Review and result

- **Review comments:** pending.
- **Resolution:** pending.
- **Recorded decisions:** pending.
- **Differences observed after implementing:** pending.

## Glossary

- **SLI** (service level indicator): a measured value of the service, such as the p95 latency of an
  operation.
- **SLO** (service level objective): the target the team sets for an SLI, such as a p95 of at most
  500 ms.
- **SLA** (service level agreement): a contract with a customer that adds penalties to an SLO. None
  here.
- **Error budget:** 100 % minus the target of an SLO: how much failure is allowed before the SLO is
  broken.
- **p50, p95, p99:** the time within which 50, 95 or 99 % of the requests are answered.
- **k6:** the load-testing tool of the practice; a **VU** is one simulated user, and
  **`dropped_iterations`** are the requests k6 could not send because every VU was still waiting.
- **`testid`:** the tag that tells one k6 run from another in Prometheus.
- **Micrometer:** the metrics library of Spring Boot; **Prometheus** scrapes its metrics and stores
  them; a **recording rule** saves a computed SLI as a new series.
- **Scrape:** Prometheus reading a service's metrics, every 5 s here; `up` is 1 when it answered.
- **Loki, Alloy, LogQL:** the log store, the collector that feeds it, and its query language
  (ADR-0030, structured logs).
- **ECS:** the Elastic Common Schema, the field names of the JSON logs.
- **Request id:** the id of one request, in `X-Request-ID`, in every log line and as `traceId` in an
  error body.
- **Outbox:** the table where the core keeps the audit records until the audit service confirms
  them.

## Approval checklist

- [ ] Problem and scope delimited.
- [ ] Drivers and constraints documented, without attributing to the assignment requirements it does not have.
- [ ] At least two alternatives compared, or a justification of why there are no viable alternatives.
- [ ] Diagrams, data and contracts consistent.
- [ ] Failures, security, operation and costs considered in proportion to the change.
- [ ] Verifiable acceptance criteria and a reproducible test plan.
- [ ] Risks and open questions explicit.
- [ ] Technical review done; ADRs linked where they apply.

[this-dd]: https://github.com/Dalibex/urban-incidence-manager/issues/363
[observability-env]: https://github.com/Dalibex/urban-incidence-manager/issues/362
[logs-task]: https://github.com/Dalibex/urban-incidence-manager/issues/365
[dashboards-task]: https://github.com/Dalibex/urban-incidence-manager/issues/366
[baseline]: https://github.com/Dalibex/urban-incidence-manager/issues/371
[services-measurement]: https://github.com/Dalibex/urban-incidence-manager/issues/367
[target-architecture]: https://github.com/Dalibex/urban-incidence-manager/issues/327
[dd-001]: https://github.com/Dalibex/urban-incidence-manager/issues/412
[dd-002]: https://github.com/Dalibex/urban-incidence-manager/issues/347
[dd-003]: https://github.com/Dalibex/urban-incidence-manager/issues/354
[adr-0025]: https://github.com/Dalibex/urban-incidence-manager/issues/329
[adr-0026]: https://github.com/Dalibex/urban-incidence-manager/issues/330
[scaffold]: https://github.com/Dalibex/urban-incidence-manager/issues/331
[resilience-tests]: https://github.com/Dalibex/urban-incidence-manager/issues/332
[context-service]: https://github.com/Dalibex/urban-incidence-manager/issues/346
[context-service-task]: https://github.com/Dalibex/urban-incidence-manager/issues/349
[context-read]: https://github.com/Dalibex/urban-incidence-manager/issues/351
[audit-service]: https://github.com/Dalibex/urban-incidence-manager/issues/353
[auditor-role]: https://github.com/Dalibex/urban-incidence-manager/issues/355
[audit-delivery]: https://github.com/Dalibex/urban-incidence-manager/issues/357
[audit-dashboard]: https://github.com/Dalibex/urban-incidence-manager/issues/358
[citizen-reports]: https://github.com/Dalibex/urban-incidence-manager/issues/336
[photo-storage]: https://github.com/Dalibex/urban-incidence-manager/issues/344
[pagination]: https://github.com/Dalibex/urban-incidence-manager/issues/360
