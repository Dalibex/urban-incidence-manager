# DD-002 — Context service: the open data, the weather and how they are kept up to date

| Field | Value |
| --- | --- |
| Status | Draft |
| Authors | Dalibex (owner of #347), UrbanPulse team |
| Date of last revision | 2026-12-02 |
| Iteration | Sprint 4, *Refactor*: the context microservice of the final delivery (#346) |
| Reviewers | Two team members, on the pull request; then the client (the lecturers), in class |
| Links | #347 (this document), #346 (feature), #349 (the service and the weather), #351 (the core uses the service), #352 (tests), #374 (urban assets); DD-001 (#412), ADR-0025 (#329), ADR-0026 (#330), scaffold #331; [ADR-0028](../adr/0028-weather-grid-and-malaga-open-data.md), [ADR-0024](../adr/0024-traffic-provider.md) (*Proposed*), [ADR-0018](../adr/0018-weather-and-traffic-providers.md), [ADR-0009](../adr/0009-urban-data-source.md), [ADR-0010](../adr/0010-modular-monolith.md); [C4 model](../architecture/workspace.dsl); [OpenAPI](../api/openapi.yml) |

How to read it: every fact carries its source (a file and line, an ADR, an issue, or a check of
an external source with its date). Everything else is a **proposal** of this document, and the
questions only the client can answer are in [section 11](#11-risks-hypotheses-and-open-questions).
Sections 7.2 and 7.4 depend on DD-001 (#412), which owns the mechanism between services and is
not written yet: this document says what the context flow needs from it, and its preference.

## 1. Executive summary

The final delivery asks for a microservice that extracts, normalizes and manages external data in
its own database, kept up to date. Today that work is the `urbancontext` module of the core, in
the shared schema: the weather on a grid of Open-Meteo every 30 minutes and the district and
neighbourhood polygons of the Málaga open data portal, both decided in ADR-0028 and built. The
proposal moves the module into a **context service** with its own PostGIS database, keyed by the
incident's UUID: the core hands it each new incident and reads the context through it, and the
service extracts the polygons, which the core keeps as a read-only copy so the district is still
resolved inside the report. As proposals the client may keep or drop, it adds the **traffic cuts**
of the portal and **TomTom** traffic. The main reason is that the report must keep working with
the service down (RF26); the main risk is the new distributed failure modes: an incident that
reaches the service late or twice, and a context read while the service is down.

## 2. Context and problem

- **Verifiable current situation.**
  - **Report.** In one transaction, the core looks up the district in its local copy of the
    polygons ([`IncidentReportService.java:115-123`](../../backend/src/main/java/es/uma/urbanpulse/incidents/service/IncidentReportService.java#L115-L123))
    and inserts a `PENDING` context
    ([`:143-146`](../../backend/src/main/java/es/uma/urbanpulse/incidents/service/IncidentReportService.java#L143-L146)).
    It calls no external source (RF26, [requirements](../requirements.md), row RF26).
  - **Weather.** A job asks Open-Meteo once every `WEATHER_GRID_INTERVAL` (30 minutes) for 20 fixed
    points ([`WeatherGridJob.java:49-77`](../../backend/src/main/java/es/uma/urbanpulse/urbancontext/service/WeatherGridJob.java#L49-L77),
    [`application.yaml:117`](../../backend/src/main/resources/application.yaml#L117)). A worker gives
    each `PENDING` context the reading of its nearest point and step, or `UNAVAILABLE` after
    `WEATHER_MAX_DELAY` (6 hours), farther than 6 km, or with an unknown code
    ([`WeatherEnrichmentWorker.java:89-156`](../../backend/src/main/java/es/uma/urbanpulse/urbancontext/service/WeatherEnrichmentWorker.java#L89-L156)).
    The rules and their measurements are in [ADR-0028](../adr/0028-weather-grid-and-malaga-open-data.md).
  - **Polygons.** A job checks the two GeoJSON files of the portal every hour and downloads them,
    with `If-None-Match`, when the last successful check is older than
    `OPEN_DATA_REFRESH_INTERVAL` (7 days). It rejects a file that is not valid or has fewer than half
    the polygons of the copy in use, replaces the copy in one transaction, and then resolves the
    `PENDING` districts ([`BoundaryRefreshJob.java:57-144`](../../backend/src/main/java/es/uma/urbanpulse/urbancontext/service/BoundaryRefreshJob.java#L57-L144),
    [`BoundaryFileReader.java`](../../backend/src/main/java/es/uma/urbanpulse/urbancontext/client/BoundaryFileReader.java),
    [`LocationDistrictRepository.java:82-107`](../../backend/src/main/java/es/uma/urbanpulse/geospatial/repository/LocationDistrictRepository.java#L82-L107)).
    The download is in `urbancontext`; the tables `boundary_file` and `boundary` are in `geospatial`
    ([`V29`](../../backend/src/main/resources/db/migration/V29__geospatial_create_boundary_tables.sql)).
  - **Read.** Staff read `GET /api/v1/incidents/{incidentId}/urban-context`
    ([`UrbanContextController.java:18-32`](../../backend/src/main/java/es/uma/urbanpulse/urbancontext/controller/UrbanContextController.java#L18-L32)):
    operators, technicians and administrators
    ([`ApiAuthorizationRules.java:89`](../../backend/src/main/java/es/uma/urbanpulse/shared/security/ApiAuthorizationRules.java#L89)),
    and only for an incident they may see; otherwise `404`
    ([`UrbanContextQueryService.java:32-37`](../../backend/src/main/java/es/uma/urbanpulse/urbancontext/service/UrbanContextQueryService.java#L32-L37)).
  - **Tables.** `urban_context` has a foreign key to `incident`
    ([`V25:335-337`](../../backend/src/main/resources/db/migration/V25__database_use_numeric_keys.sql#L335-L337)),
    which cannot cross two databases. Of what V4 created, `urban_asset`, `incident_asset` and
    `data_source_config` have no code that writes them, and neither have the columns
    `urban_context.traffic_status` and `event` or `external_observation.quality` and
    `expiration_date`; `PARTIAL` and `ERROR` are never written either
    ([`UrbanContextStatus.java:4-8`](../../backend/src/main/java/es/uma/urbanpulse/urbancontext/entity/UrbanContextStatus.java#L4-L8),
    [database](../database.md)).
  - **Exit to the internet.** In the deployment the backend reaches only the hosts of
    `egress-proxy`, among them `api.open-meteo.com` and `datosabiertos.malaga.eu`
    ([`squid.conf:24-28`](../../egress-proxy/squid.conf#L24-L28)).
  - **Traffic.** Not built: TomTom is only proposed ([ADR-0024](../adr/0024-traffic-provider.md)),
    and RF24 lists traffic as not built ([requirements](../requirements.md), row RF24).
- **Problem.** The final delivery asks for "a microservice for extracting, normalizing and managing
  external data to give context to the incidents", with chosen open data, the weather, **its own
  independent database** and a periodic refresh (requirements of the final delivery, #326). Under
  [ADR-0010](../adr/0010-modular-monolith.md) there is one deployable and one schema, so the
  context shares the core's database and fails with it.
- **Motivation.** It is a requirement of the final delivery, and #349 and #351 wait for this design.
  The version plan puts it after the complete monolith: v0.5.0 (#393) takes the refactor decisions,
  v0.6.0 (#394) builds the context service.

## 3. Goals, non-goals and scope

**Goals**

- G1. The context of each incident lives in the context service, keyed by the incident's UUID
  (#369), with source, observation and ingestion instants, unit and status for each value.
- G2. The service extracts every external source on its own schedule and says how old each
  dataset is; data that is too old is shown as stale, never as current.
- G3. No external source, and not the context service itself, being down prevents or slows a
  report (RF26), and the district is still set inside the report (RF21).
- G4. The core keeps no context table once #351 is done; it keeps only the read-only copy of the
  polygons it needs to resolve the district.
- G5. Each source taken is reasoned against at least one alternative, with its licence, quota and
  failure modes, so the client can keep or drop each one.

**Non-goals**

- N1. The mechanism between services, the service credential and the scaffold: DD-001 (#412),
  ADR-0025 (#329), ADR-0026 (#330), #331. This document states what the context flow needs from
  them (sections 7.2, 7.4, 7.5).
- N2. The normalized address of the location: it stays in the core with its Nominatim worker,
  because it is part of the report the citizen makes, not context
  ([`AddressEnrichmentWorker.java`](../../backend/src/main/java/es/uma/urbanpulse/geospatial/service/AddressEnrichmentWorker.java)).
- N3. Urban assets confirmed by the operator (RF22, #374) and historical correlation (RF25).
- N4. A cache: no measurement asks for one ([ADR-0022](../adr/0022-redis-from-measurements.md)).

**In scope:** the new context service and its database; the weather grid, the polygons and their
refresh moved into it; the traffic cuts and TomTom as proposals (section 6.3); the contract the
core uses to hand over an incident and to read its context; the move of the existing data; the
read-only copy of the polygons in the core.
**Out of scope:** the audit service (DD-003, #354); the SLIs of the whole system (DD-004, #363),
of which this document only names those of the context.

## 4. Requirements and architectural drivers

| ID | Type | Need or scenario | Acceptance criterion and evidence | Priority |
| --- | --- | --- | --- | --- |
| FR-1 | Functional | A context microservice with its own independent database (final delivery) | Its own container and PostGIS database; no context table in the core after #351 | High |
| FR-2 | Functional | Chosen open data of Málaga, extracted and refreshed periodically (final delivery) | The polygons (and the traffic cuts, if kept) are checked on their schedule; a changed file is reloaded, an unchanged one is not (#352 T2, T7) | High |
| FR-3 | Functional | The weather of each incident (final delivery; source in Q-1) | The context of an incident inside Málaga gets the reading of its nearest grid point and step (#352 T1) | High |
| FR-4 | Functional | RF21: district and neighbourhood from the location, set inside the report | `districtStatus` stays as built: `AVAILABLE`, `OUTSIDE_AREA` or `PENDING` (#352 T3) | High |
| FR-5 | Functional | RF23–RF24: the operator sees the context of the incident, with its source and dates | The detail shows each part with its status, source and instants (#352 T4) | High |
| FR-6 | Functional | The incident's UUID traces it across services (final delivery) | The service stores and is read by `incidentUuid` only; no numeric id of the core crosses (#369) | High |
| QR-1 | Availability | A citizen reports while the context service, Open-Meteo, the portal or TomTom is down | The report is created and its p95 grows by less than 10 % against the baseline #371, with the service stopped; the context says why it is missing (#352 T6–T8 for the sources, a new case for the service stopped, #367) | High |
| QR-2 | Reliability | The core hands an incident over twice, late, or while the service restarts | One context per incident; none lost after a restart of either side (#352 T9, T10) | High |
| QR-3 | Freshness | The weather of an incident appears soon after the report | At least 90 % of the incidents inside Málaga `COMPLETE` within 45 minutes, while Open-Meteo answers (threshold of ADR-0028) | Medium |
| QR-4 | Freshness | Old open data is never shown as current | The age of each dataset is exposed; the polygons are never older than the refresh interval plus one day without a log entry saying why (ADR-0028) | Medium |
| QR-5 | Availability | Staff open the detail while the service is down | The detail answers within the timeout plus the core's own time, and says the context is not available right now (#351) | Medium |
| CR-1 | Constraint | Licences and attribution of every source | Open-Meteo CC BY 4.0, the portal "CC BY 4.0" linking CC BY-SA 4.0 (ADR-0028); TomTom terms read before any of it is stored (R-3) | High |
| CR-2 | Constraint | Free quotas: Open-Meteo, TomTom | Calls per source and day exposed as metrics, under the limits of section 7.6 | High |
| CR-3 | Constraint | The weather "from AEMET" in the wording of the final delivery | Answered by the client (Q-1); ADR-0028 chose Open-Meteo after #372 | High |

The thresholds of QR-3 and QR-4 are those of the accepted ADR-0028; the 10 % of QR-1 is the one
ADR-0028 already uses for the district query in the report. None is invented here; the client may
change them (Q-5).

## 5. Current architecture and dependencies

- **C4 context and containers:** [workspace.dsl](../architecture/workspace.dsl): one backend
  container with the `urbancontext` and `geospatial` components, Open-Meteo and Open Data Málaga
  as external systems.
- **Current flow:** section 2. In short: the report writes the location with its district and a
  `PENDING` context in one transaction; two jobs and a worker of `urbancontext` fill the rest from
  the database; the core serves the read.
- **Dependencies and constraints:**
  - DD-001 (#412), ADR-0025 (#329) and ADR-0026 (#330): the services, the mechanism between them,
    the service credential and the resilience rules. #331: the scaffold the lecturers will provide.
  - #369 (built): numeric keys inside each database, and the UUID as the only id shared between
    services.
  - #351: the core reads the context through the service and `urbancontext` leaves the core.
  - #374 (open): if it is built in the core first, its tables move with the rest.
  - Course material that frames the choices: *Patrones de diseño para microservicios* (the
    availability of a chain of synchronous calls is the product of each one's), *Arquitecturas
    orientadas a eventos* and *Transactional Outbox Pattern* (dual writes, idempotent consumers),
    *Resiliencia en microservicios* (retry, circuit breaker, rate limiter, bulkhead) and *Cachés*.

## 6. Alternatives considered

**Comparison criteria**, in this order: the report never waits or fails (RF26); the district is
there with the report (RF21, its filter and its reports); it meets the final delivery; the value
at the incident's place and time; cost in calls and quotas; behaviour when a source or the
service is down; work for the team now.

### 6.1. The weather: source and how it is taken

Decided and built by [ADR-0028](../adr/0028-weather-grid-and-malaga-open-data.md), after the
comparison of #372 (2026-11-21) and the grid measurement of 2026-11-29. The service takes it over
as it is.

| Alternative | Description | Advantages | Drawbacks and risks | Available evidence |
| --- | --- | --- | --- | --- |
| A | AEMET alone | Official; the name in the final delivery's wording | No value at a point (nearest station about 8 km from the centre); the sky only in the municipal forecast; two requests per value; a key that expires; unexpected `429` | #372 |
| B | AEMET first, Open-Meteo as fallback | Follows the wording | Two sources whose values mean different things, two mappings, two hosts | #372 |
| C | **Open-Meteo, a grid of 20 points every 30 minutes** | One request per run, no key, about 960 calls a day whatever the reports; an outage of up to about 5 h 20 min is made up | The value of the nearest point, not of the exact position; up to about 45 minutes of wait | ADR-0028 (*Accepted*), measured |

**Proposed choice:** C, as built. Q-1 asks the client to confirm it in writing, because the final
delivery names AEMET and the earlier answer in class was not recorded with its date.

### 6.2. The district and neighbourhood polygons after the split

| Alternative | Description | Advantages | Drawbacks and risks | Available evidence |
| --- | --- | --- | --- | --- |
| A | Everything stays in the core, as built | No change for the report, the filters or the reports | The extraction of the open data is outside the microservice the final delivery asks for; #351 step 4 moves it out | ADR-0028; #351 |
| B | **The service extracts; the core keeps a read-only copy** | The service owns the download, the checks and the refresh; the report still resolves the district locally, with the service down (RF26); the core reuses its store, its checks and the resolution of pending districts behind a small new client (section 7.3) | The polygons are stored twice; a copy in the core may be one version behind (boundaries changed last on 2026-10-08) | ADR-0028; the polygons are reference data, not per-incident context |
| C | Only in the service, which resolves the district with the context | One copy | The district arrives after the report; with the service down, new incidents miss the district filter and the reports by district (RF07, RF19); the service has to write into the core's location | [requirements](../requirements.md), rows RF07, RF19, RF21 |

**Proposed choice:** B, for the team to review and the client to validate (Q-2). The data that
must be there with the report stays local; the work the requirement describes (extract, check,
refresh) moves. This is the "copy of another service's data" the course calls a read model built
from the owner's data (CQRS in *Patrones de diseño para microservicios*), kept by version, not by
event.

### 6.3. Open data and traffic beyond the polygons

The final delivery asks the team to choose the open data. The team asked for every option to be
reasoned, so each one can be kept or dropped (2026-12-02); none is decided until the client
answers Q-3.

| Alternative | Description | Advantages | Drawbacks and risks | Available evidence |
| --- | --- | --- | --- | --- |
| T0 | The polygons only | Built and measured; nothing new to operate | The context of an incident has only the weather; RF24 stays without traffic | ADR-0028 |
| T1 | **T0 plus the traffic cuts of the portal** (`cortes-de-trafico`) | Open data of the Ayuntamiento itself; tells the operator that works or a closed street lie next to the incident, which helps judge it (a pothole beside a works area) and send the technician; small file; the same download path as the polygons | Points without a radius of effect; 11 of 116 cuts without readable dates; the file drops cuts that ended, so the service keeps its own history; the radius that counts as "next to" is a guess (H-2) | Checked on 2026-12-02 (below) |
| T2 | T1 plus **TomTom Flow Segment Data** for each new incident | The congestion at the point (current against free-flow speed, `roadClosure`, `confidence` as the quality); 20,000 free requests a month; fills `traffic_status` of ADR-0024 | Not open data; a key; real-time only: an incident that reaches the service late gets no value; terms on storing results not verified (R-3) | TomTom docs read on 2026-12-02 |
| T3 | T2 plus **TomTom Traffic Incidents** for the whole of Málaga every 20 minutes | Accidents and jams with their delay in seconds, between the portal's daily files | 2,500 free requests a month: every 20 minutes is about 2,232 in a 31-day month, 89 % of the allowance, with no room for a second environment with the same key; storing them needs the terms of R-3 | TomTom docs read on 2026-12-02 |

**Checked on 2026-12-02:**
- **Traffic cuts.** The CKAN record (`/api/3/action/package_show?id=cortes-de-trafico`) still says
  2025-12-10, but the GeoJSON in EPSG:4326 (`da_cortesTrafico-4326.geojson`) came with
  `Last-Modified: Wed, 02 Dec 2026 04:21:42 GMT` and an `ETag`. That is the case ADR-0028 found:
  the CKAN date does not follow the files.
  - The file holds 116 points with `ID`, `TIPOCORTE` (101 *Obras*), `TIPOAFECTACION` (58
    *Ocupación de calzada*, 37 *Corte*), `DESCRIPCION`, `DIRECCION`, `DESDE` and `HASTA` (local
    time, `dd/MM/yyyy HH:mm`).
  - On that day 96 cuts were in progress, 9 had not started, none had ended, and 11 had no dates
    that can be read.
  - The licence is labelled "CC BY 4.0", the same ambiguity as the polygons.
  - How often the file changes was seen once only: H-3.
- **TomTom.** The free allowance is monthly and counted per API: "Free monthly requests per API,
  no credit card needed" ([pricing](https://docs.tomtom.com/pricing)).
  - Traffic Incidents Details v5 takes a `bbox` of at most 10,000 km² and returns, when asked,
    `startTime`, `endTime`, `delay` in seconds, `magnitudeOfDelay` and `lastReportTime`.
  - Flow Segment Data v4 takes a `point` and returns `currentSpeed`, `freeFlowSpeed`, `confidence`
    and `roadClosure`.
  - What happens past the free allowance is not on the page; neither is any rule on storing
    results (the terms page shows no clause text). That is R-3.

**Proposed choice:** T1 for the delivery, because it is open data, it is cheap, and it answers a
question the operator asks; T2 as the option to add if the client wants congestion and R-3 is
cleared; T3 not now, because of its quota. Whatever is kept goes into its own ADR: a new one for
the traffic cuts (ADR-0028 says each new dataset comes with its own decision), and ADR-0024
accepted or rejected for TomTom. ADR-0024 was written for the monolith: before it is accepted, it
needs the call made in the service and the part statuses of section 7.2 instead of `PARTIAL`.

### 6.4. How the context reaches the incident, and how the core reads it

The mechanism is DD-001's (#412). These are the options for this flow, with the preference of this
document.

| Alternative | Description | Advantages | Drawbacks and risks | Available evidence |
| --- | --- | --- | --- | --- |
| H-A | The core calls the service in the report | Simple | The report fails or waits with the service down: breaks RF26 and QR-1; the availability of the report becomes the product of both (course) | RF26 |
| H-B | Direct call after the commit | No wait in the report | Lost if the service is down or the core stops between commit and call (a dual write) | Course, *Transactional Outbox* |
| H-C | **Transactional outbox in the core**, delivered to an idempotent endpoint of the service, or to a queue | Atomic with the report; survives either side down; at-least-once | A table and a publisher; duplicates (handled by the UUID) | Course, *Transactional Outbox*; #330 option A/B |
| H-D | The service polls the core for new incidents | No outbox | The service depends on a read of the core, the reverse direction; a cursor to keep | — |

For the **read** of the detail:

| Alternative | Description | Advantages | Drawbacks and risks |
| --- | --- | --- | --- |
| R-A | **The core reads the service** behind its current endpoint, with a timeout and a circuit breaker | One permission check, in the core, as today; the clients do not change their URL | The detail depends on the service for this section; answered as "not available right now" when it is down |
| R-B | The clients call the service through nginx | One hop less | The service has to check who may see each incident: it would need the core's assignment rules |
| R-C | The service pushes each finished context to the core, which keeps a copy | The detail never depends on the service | The context lives twice; the core keeps tables again, against G4 |

**Proposed choice:** H-C and R-A, as #351 plans, except that the core answers `503` when the
service does not, instead of `UNAVAILABLE` (section 7.2). Whether H-C delivers over HTTP or through
RabbitMQ is DD-001's choice; the context flow works with either (section 7.2). A queue alone
(H-B through a broker) does not remove the dual write, so H-C still needs the outbox.

### 6.5. The service's database

| Alternative | Description | Advantages | Drawbacks and risks |
| --- | --- | --- | --- |
| A | **Its own PostGIS container** | Independent as the final delivery says: it fails, backs up and restores alone | One more container and volume to back up |
| B | Another database inside the core's PostgreSQL | One server | It fails and restarts with the core's; "independent" only in name |

**Proposed choice:** A, with the same image as the core (`postgis/postgis:18-3.6`, the spatial
queries need PostGIS). The layout comes from the scaffold (#331).

## 7. Proposed design

### 7.1. Overview and C4 diagrams

- **Context (L1):** no new actor. New external system only if T2/T3 are kept: TomTom Traffic.
- **Containers (L2):** the core backend and a new `context-service` with its own `context-db`.
  Only the context service leaves through `egress-proxy` to Open-Meteo, the portal and TomTom.
- **Components (L3):** inside the service, one adapter per source (`OpenMeteoClient`,
  `OpenDataMalagaClient`, and `TomTomClient` if kept), one scheduled job per source, the worker of
  the contexts, the inbox of incidents and the read API. Inside the core, `urbancontext` is
  replaced by a small client of the service and the outbox.

```mermaid
flowchart LR
  staff[Staff web app] --> nginx
  citizen[Citizen mobile app] --> nginx
  nginx --> core[Core backend]
  core --> coredb[(core-db: incidents, location, boundary copy, outbox)]
  core -- "incident reported (outbox, DD-001)" --> ctx[context-service]
  core -- "GET context by UUID, timeout + circuit breaker" --> ctx
  core -- "GET polygons, If-None-Match" --> ctx
  ctx --> ctxdb[(context-db: contexts, observations, grid, polygons, traffic cuts)]
  ctx -- egress-proxy --> om[Open-Meteo]
  ctx -- egress-proxy --> portal[datosabiertos.malaga.eu]
  ctx -. "if T2/T3 kept" .-> tomtom[TomTom Traffic]
```

**A new incident:**

```mermaid
sequenceDiagram
  participant C as Citizen
  participant Core
  participant Ctx as context-service
  C->>Core: POST /incidents
  Core->>Core: one transaction: incident, location with district (local copy), outbox row
  Core-->>C: 201 (no call to the service)
  Core->>Ctx: incident reported: eventId, incidentUuid, position, reportedAt (retried until acknowledged)
  Ctx->>Ctx: insert context PENDING if absent (UUID unique)
  Ctx-->>Core: acknowledged, also when already known
  Note over Ctx: grid job every 30 min, worker completes weather, cuts and flow from its own tables
```

The C4 model (`workspace.dsl`) is updated by the pull request that builds the service, as the
architecture of the repository asks; not by this document.

### 7.2. Interfaces and contracts

Contract first, in an OpenAPI file of the service ([ADR-0008](../adr/0008-backend.md)), keyed only by
the incident's UUID. Field names are a proposal.

- **Incident reported** (core → service; over HTTP `PUT /contexts/{incidentUuid}` or as a message,
  as DD-001 decides):
  `{ "eventId": UUID, "incidentUuid": UUID, "position": { "latitude", "longitude" } (WGS84), "accuracy": metres or null, "reportedAt": UTC instant }`.
  - No category, no text, no user: the context needs none of them, so only the position, which
    is potentially sensitive, crosses ([`AGENTS.md`](../../AGENTS.md), section 8).
  - **Idempotent by `incidentUuid`:** the same UUID with the same body answers as the first time.
    The same UUID with any field different (position, accuracy, `reportedAt`) is a `409` and a log
    entry, because none of them changes after the report (the API has no endpoint that changes
    them, [openapi.yml](../api/openapi.yml)). `eventId` only traces the delivery in the logs.
  - **Order does not matter:** it is the only event of the flow, so each entry of the outbox is
    delivered on its own and one stuck entry never holds back the others.
  - **Delivery rules of the core's publisher** (*Resiliencia en microservicios*):
    - A `2xx` acknowledges the entry.
    - Retried with backoff and jitter: a timeout, a `5xx`, and the answers that depend on the
      moment rather than on the entry: `401` and `403` (a wrong or rotated service credential),
      `408` and `429`. A metric alerts while they last.
    - Parked: `400`, `409` and `422`, which would fail the same way again. The entry is logged
      and counted, and that metric alerts. Once the cause is fixed, a one-off command re-sends
      the parked entries: for a `400` or `422`, a fix deployed in either service; for a `409`, a
      person corrects or deletes the service's row for that UUID first, because the service
      already holds it with a different position.
    - Acknowledged entries are deleted after 7 days.
- **Import of the existing data** (one-off, core → service):
  `PUT /contexts/{incidentUuid}/import` with the old status, `captured_at` and the observations.
  It only inserts when the service has no context for that UUID. The statuses map as follows:
  - `COMPLETE` stays `COMPLETE`, with its values.
  - `UNAVAILABLE` stays `UNAVAILABLE`.
  - `ERROR` becomes `UNAVAILABLE`, with `unavailableReason` `SOURCE_ERROR`.
  - `PARTIAL` (only in the `dev` dataset) becomes `COMPLETE` or `UNAVAILABLE`, per value.
  - `PENDING` is sent through the normal hand-over, so the service completes it.
- **Read** (core → service): `GET /contexts/{incidentUuid}` → `200` with one part per source, or
  `404` if the service has never received it.
  - Each part has its `status` (`PENDING`, `COMPLETE`, `STALE`, `UNAVAILABLE`, with an
    `unavailableReason`), its `source` with the attribution, `observedAt`, `ingestedAt` and its
    values with their unit.
  - The weather part keeps today's values (`WeatherCondition`, wind in km/h, precipitation in mm).
  - The traffic-cut part lists each cut within the radius that is active at `reportedAt`, plus
    those within the radius whose period is unknown, marked so. Each one has its type,
    description, address, period, distance, and the date of the copy of the dataset it came from.
    - An empty list with `COMPLETE` means no cut there. It is given only when the last successful
      check of the cuts before `reportedAt` was no older than the staleness threshold (H-3). It
      is judged from the history of checks of 7.3, not from the latest one, so a portal that
      recovers after the report does not turn an unknown into "no cut".
    - With an older copy, the part is `STALE`, with that copy's date.
    - With no copy at all, it is `UNAVAILABLE`, so unknown never reads as zero.
- **Polygons** (core → service): `GET /boundaries/{kind}` returns the same GeoJSON the service
  accepted from the portal, with an `ETag` (its SHA-256), and `304` to `If-None-Match`.
- **The core's public read** keeps its path, `GET /api/v1/incidents/{incidentId}/urban-context`,
  and its permission check. Its body grows contract-first, with the parts above, and the overall
  `status` stays for the clients of today.
  - **Service down.** When the service does not answer within the timeout, or the circuit is
    open, the core answers `503` with a new error code `CONTEXT_UNAVAILABLE` (a row in
    [api.md](../api.md), *Errors*, like `STORAGE_UNAVAILABLE`) and `Retry-After`. That is how the
    web tells "not available right now" from "there is no weather" (`UNAVAILABLE`).
  - This changes what #351 step 2 and #330 plan (a `200` with `UNAVAILABLE`): that answer hides a
    transient fault as missing data.
  - **Service `404`.** The public read keeps "never `404`" for an incident the user may see
    ([openapi.yml](../api/openapi.yml), `getIncidentUrbanContext`). The answer depends only on the
    report's instant, so it holds over HTTP or a queue:
    - Reported at or after the switch-over instant T (section 7.3), and less than a bound ago
      (a variable; proposal 24 hours): `PENDING`, because it is still on its way.
    - Reported at or after T, past that bound: `UNAVAILABLE` with `unavailableReason`
      `NOT_DELIVERED`. A parked or lost entry ends there, and the outbox alert says why. Unlike
      the other reasons it is not final: if the entry is delivered later (a credential fixed after
      a weekend, a parked entry re-sent), the context becomes `PENDING` or `COMPLETE`.
    - Reported before T: `UNAVAILABLE`, as today for an incident reported before the enrichment
      existed.
- **Versions.** `/api/v1` in the service as in the core; an incompatible change is a new version.

### 7.3. Data model and management

**What moves to `context-db`** (the service's Flyway migrations, from V1; the core's are not edited,
[ADR-0014](../adr/0014-database-migrations-flyway.md)):

| Today in the core | In the service | Why |
| --- | --- | --- |
| `urban_context` (FK to `incident`) | `incident_context`: `incident_uuid` unique, position, accuracy, `reported_at`, `received_at`, and one status per part | The FK cannot cross databases; the UUID is the only shared key (#369) |
| `external_observation` | `observation`: part, source, measurement type, value, unit, `observed_at`, `ingested_at`, status, and `quality` only where a source gives it (TomTom `confidence`) | The provenance rules of [`AGENTS.md`](../../AGENTS.md), section 8 |
| `weather_grid_point`, `weather_grid_reading` | The same | As built (V30) |
| `boundary_file`, `boundary` | The same, as the source copy; `boundary_file` becomes `source_file`, one row per file of the portal, plus `source_check`, one row per successful check (file, instant, hash) | One record of URL, `ETag`, `Last-Modified` and hash for every dataset, and the history needed to say how fresh a dataset was at a past instant |
| — | `traffic_cut` (if T1): portal `ID`, type, affectation, description, address, `starts_at`, `ends_at` (the portal's local time, read as Europe/Madrid and stored in UTC), point, `first_seen_at`, `last_seen_at` | The file drops ended cuts; the service keeps them to answer for a past instant. Checked every hour with `If-None-Match` (a variable of its own, proposal `PT1H`). A file goes through the structural checks of the polygons, but not the half rule, because the number of cuts really does drop; a drop of more than half is logged and counted instead |
| — | `incident_traffic_cut` (if T1): the cuts used for one context, with their distance | The context does not change when the dataset does |
| `urban_asset`, `incident_asset` | Only if #374 builds them first | Nothing writes them today |
| `data_source_config`; `traffic_status`, `event`; `PARTIAL`, `ERROR` | Not moved | Nothing writes them; the per-part status replaces `PARTIAL` |

**What the core keeps:** `location` with the district (as built), and its copy of `boundary_file`
and `boundary`, now filled from the service.
- A small client in `geospatial` checks the service every hour with `If-None-Match` (a variable of
  its own; proposal `PT1H`). It sends the service credential.
- It reuses what is built: the checks of
  [`BoundaryFileReader.java`](../../backend/src/main/java/es/uma/urbanpulse/urbancontext/client/BoundaryFileReader.java)
  (moved from `urbancontext` to `geospatial`, since the first leaves the core), the half rule,
  the single transaction of `BoundaryStore` and the resolution of `PENDING` districts
  ([`BoundaryRefreshJob.java:72-144`](../../backend/src/main/java/es/uma/urbanpulse/urbancontext/service/BoundaryRefreshJob.java#L72-L144)).
- Today's portal client cannot just be pointed at the service: it builds the portal's file paths
  and trusts only the certificate of the portal ([deployment](../deployment.md),
  `OPEN_DATA_BASE_URL`), and it leaves the core with `urbancontext`.

The core also gets its outbox table if DD-001 chooses H-C.

**Ownership and consistency.** The service owns every context value; the core owns the incident,
the location and the district.
- The service's polygons are at most `OPEN_DATA_REFRESH_INTERVAL` (7 days) behind the portal, as
  today.
- The core's copy is at most its own check interval (1 hour) behind the service.
- QR-4 is measured on both: the age of the service's last successful check of the portal, and the
  age of the core's last successful check of the service.

**Retention and the wait for the weather.** Grid readings are kept for 7 days instead of
`WEATHER_MAX_DELAY` (today they are deleted as soon as no context could need them,
[`WeatherGridJob.java:61`](../../backend/src/main/java/es/uma/urbanpulse/urbancontext/service/WeatherGridJob.java#L61)).
The wait of a context is counted from `received_at`, when the service got the incident, not from
`reportedAt`: today the worker ends every context reported more than 6 hours ago before it reads
any reading
([`WeatherEnrichmentWorker.java:91`](../../backend/src/main/java/es/uma/urbanpulse/urbancontext/service/WeatherEnrichmentWorker.java#L91)).
- With two processes, an incident can reach the service hours late, for example while the core's
  publisher was stopped. It still gets the reading of the step of its report, if one is stored.
- It is `UNAVAILABLE` at once when no reading of its step is stored and none can come any more:
  the step is older than the oldest reading kept, or older than `WEATHER_MAX_DELAY`, the furthest
  back a run of the grid fills
  ([`WeatherGridJob.java:58-59`](../../backend/src/main/java/es/uma/urbanpulse/urbancontext/service/WeatherGridJob.java#L58-L59)).
- The cost is 20 points × 96 steps × 7 days, about 13,440 rows.
- Traffic cuts are kept for the life of the contexts that cite them.

**Moving the existing data.** It is a one-off process in the core, as the evidence copy of
ADR-0027.
1. The hand-over starts at an instant T: from then on, every new incident goes through the outbox.
2. The process sends every context of an incident reported before T, with its observations,
   through the import endpoint of 7.2. It compares counts per status on both sides, after the
   mapping of 7.2.
3. Only then does the read switch to the service, once the outbox has delivered the `PENDING`
   contexts of step 2: until then, the core would answer `UNAVAILABLE` for them, because they
   were reported before T.
4. A later core migration drops the moved tables, once the read through the service is verified
   (expand, migrate, contract).

**Privacy.** The service stores a position and an instant per incident, and no user. A location is
still potentially sensitive ([`AGENTS.md`](../../AGENTS.md), section 8), so only the core can
reach the service (7.5). Its backups follow those of the core ([deployment](../deployment.md)).

### 7.4. Failures, concurrency and resilience

| What fails | What the citizen sees | What staff see | What is retried | Recovery |
| --- | --- | --- | --- | --- |
| Context service down | Nothing: the report is created | Detail: the context section says "not available right now" (`503`); district as usual | The outbox keeps the incident until the service acknowledges it | Delivered after the restart, once (idempotent) |
| Core down | The app cannot report (as today) | — | The service keeps extracting | — |
| Context DB down | Nothing | As the service down | As above | As above |
| Open-Meteo down or `429`/`5xx` | Nothing | Weather `PENDING`, then `UNAVAILABLE` after 6 h | The next run of the grid, every 30 min; no retry within a run (ADR-0028) | Up to about 5 h 20 min made up |
| Portal down or a broken file | Nothing | Polygons and cuts from the last good copy; cuts `STALE` when the copy is older than the threshold | The hourly check | The next good file replaces the copy in one transaction |
| TomTom down, `429` or quota spent (T2) | Nothing | Flow `UNAVAILABLE` with its reason | Not retried: a later value is not the traffic of the report | — |
| The incident arrives late | Nothing | Weather from the stored readings of its step (up to 7 days old), with the wait counted from its arrival; flow `UNAVAILABLE` past its window (H-4) | — | — |
| The service rejects an entry (`400`, `409`, `422`) | Nothing | `PENDING` for the bound of 7.2 (24 h), then `UNAVAILABLE` with `NOT_DELIVERED` | Not retried: parked, logged, and alerted by its metric | A person fixes the cause and re-sends the parked entries; the other entries are not held back |
| Wrong or rotated service credential (`401`, `403`) | Nothing | As the service down | Retried with backoff, with an alert | Delivered once the credential is fixed |

- **Timeouts.** The core's read of the service gets a short timeout (proposal: 2 s, as
  `OPEN_METEO_TIMEOUT`, [`application.yaml:115`](../../backend/src/main/resources/application.yaml#L115)).
  The external calls keep theirs.
- **Circuit breaker on the core's read** (Resilience4j, as the course shows). When the service
  keeps failing, the detail answers at once instead of waiting a timeout per request (QR-5), so
  the requests of the detail do not pile up on a service that is down.
- **Rate limiter.** It goes on the TomTom calls (T2), as a monthly budget. A dependency of its own
  is ADR-0026's decision.
- **Duplicates.** One context per `incident_uuid` (a unique constraint, not a check-then-insert),
  and one reading per point and step (as built,
  [`WeatherGridReadingRepository.java:20-43`](../../backend/src/main/java/es/uma/urbanpulse/urbancontext/repository/WeatherGridReadingRepository.java#L20-L43)).
- **Two runs at once.** Today only the polygons take an advisory lock
  ([`BoundaryRepository.java:33-38`](../../backend/src/main/java/es/uma/urbanpulse/geospatial/repository/BoundaryRepository.java#L33-L38));
  the grid stores one reading per point and step, but two replicas would each call Open-Meteo.
  In the service, every job (grid, cuts, TomTom) first tries a session-level advisory lock
  (`pg_try_advisory_lock`), with no database transaction open during the external call
  ([`AGENTS.md`](../../AGENTS.md), section 6).
  - The run holds one dedicated connection from the lock to the unlock, and unlocks in a
    `finally`, so a failed run never leaves the lock held on a pooled connection.
  - A run that does not get the lock skips its turn.
  - The one that gets it reads again what is stored before calling its source.
  - So two replicas or two runs make one call and leave one copy.
- **Restart.** Every job is idempotent and resumes from what is stored. No state lives only in
  memory.
- **Start-up without network.** The service starts and reports which source it cannot reach in its
  health. The jobs wait for their next run.

### 7.5. Security

- **Callers.** Only the core calls the service, with the service credential of ADR-0026. nginx
  does not route to the service: no client reaches it ([ADR-0017](../adr/0017-reverse-proxy.md)).
  Without the credential, every endpoint answers `401`; with it but from another service, `403`
  (#349).
- **Users' permissions** stay in the core: who may read the context of which incident is checked
  where the incident and its assignments are (R-A in 6.4).
- **Secrets.** Open-Meteo and the portal need none. `TOMTOM_API_KEY` (T2/T3) comes from the
  environment of the service only, never from the database, Git or the logs
  ([ADR-0011](../adr/0011-deployment-12factor.md)).
- **Exit to the internet.** The allowlist of `egress-proxy` gives `api.open-meteo.com` and
  `datosabiertos.malaga.eu` (and `api.tomtom.com` if kept) to the service. The core keeps
  `nominatim.openstreetmap.org` and the Cloudinary hosts, and loses the other two once #351 is done.
- **Untrusted data.** Portal texts (`DESCRIPCION`, `DIRECCION`) are data shown as text, never
  markup or instructions ([`AGENTS.md`](../../AGENTS.md), section 8). Every file goes through the
  checks of today before it is used.
- **Auditing.** Context values are not decisions of a person, so they are not audited. A change of
  the district by an operator is out of scope.

### 7.6. Operation and deployment

- **Topology.** Two more Compose services, `context-service` and `context-db`, with a volume and
  its backup. The same image is promoted between environments; configuration comes from
  variables (ADR-0011).
- **Variables.** The weather and open-data variables of today move to the service with the same
  names and defaults ([deployment](../deployment.md)).
  - New in the core: the URL of the service, the timeout of its read, and the check interval of
    its copy of the polygons.
  - If T1: the check interval of the cuts, the radius of a cut and the age that makes the cuts
    stale.
  - If T2: `TOMTOM_API_KEY` and the monthly budget.
- **Observability.** The metrics of today move with their names
  (`urbanpulse_open_meteo_calls_total`, `urbanpulse_weather_contexts_total`,
  `urbanpulse_weather_delay_seconds`, [datasets](../datasets.md)), plus:
  - the age of each dataset since its last successful check;
  - the calls to the portal and to TomTom by outcome;
  - the outbox backlog and its oldest entry, in the core;
  - the state of the circuit breaker on the core's read.

  Logs go in the structured format of [ADR-0030](../adr/0030-structured-logs.md), with the incident
  UUID and the request id.
- **Quotas.**
  - Open-Meteo: about 960 calls a day (ADR-0028).
  - Portal: the polygons as today, one conditional download per file every 7 days; the cuts (T1),
    24 conditional checks a day.
  - During the migration, steps 1–4 of section 9, the core and the service each run a grid. That
    is 1,920 calls a day: above the 1,500 of ADR-0028, about 19 % of Open-Meteo's free limit. It
    is accepted for those days only, and it ends at step 5.
  - TomTom (T2): one call per incident, capped at 90 % of 20,000 a month. If the cap is reached,
    the flow is `UNAVAILABLE` with its reason, never a guess.
- **Rollback.**
  - Until step 5, a variable switches the read back to the core's own tables. The core keeps its
    grid and its exit to Open-Meteo, so its contexts stay complete; from step 4 its polygons come
    from the service, and switching their client back to the portal is one variable too.
  - After the core drops its tables, rolling back the image does not bring them back.
    - A new forward migration would have to create them again
      ([ADR-0014](../adr/0014-database-migrations-flyway.md)).
    - Then a one-off process would refill `urban_context` from the service's read, by UUID.
    - The weather comes back, but the traffic cuts do not: the old tables have no place for them.
- **Cost.** One container and one database more; no paid service unless T2/T3 grows past its free
  allowance.

## 8. Decisions and trade-offs

| Proposed decision | Benefit | Cost or consequence | Needs an ADR? |
| --- | --- | --- | --- |
| A context service with its own PostGIS database (6.5) | Meets the final delivery; fails alone | One container, database and backup more | Yes, ADR-0025 (#329), with the audit service |
| The core hands over each incident through an outbox, idempotent by UUID (6.4) | No report waits or fails; nothing lost | Eventual consistency; an outbox to operate | Yes, ADR-0026 (#330), from DD-001 |
| The core reads the context through the service, with a timeout, a circuit breaker and a `503` (6.4, 7.2) | One permission check; explicit degraded mode | The section depends on the service | ADR-0026 (#330) |
| The service extracts the polygons; the core keeps a read-only copy (6.2) | District inside the report, with the service down | Two copies, at most one check apart | Yes: a new ADR amending ADR-0028 |
| Per-part status and grid readings kept 7 days (7.3) | "Weather missing, cuts there" is a real case; late incidents keep their weather | A contract change, contract-first | Recorded in the new ADR |
| Traffic cuts of the portal (T1) | Open data that helps judge an incident | A dataset to keep, with its own history | Yes: a new ADR (ADR-0028 asks for one per dataset) |
| TomTom Flow per incident (T2) | Congestion at the point | A key, a quota, terms to clear | Yes: ADR-0024, accepted or rejected |

Accepted today: ADR-0009, ADR-0010, ADR-0018 and ADR-0028. ADR-0024 is *Proposed*, and ADR-0025
and ADR-0026 are not written. Nothing in this document is a decision until the client validates it
and those ADRs are accepted.

## 9. Implementation and migration plan

1. **The service on the scaffold** (#331, then #349): its OpenAPI, its Flyway V1 with the tables of
   7.3, health, metrics and logs. The weather grid and the worker move in, receiving incidents by
   UUID. The core still enriches its own contexts.
2. **Hand-over** (#351 step 1): the outbox in the core and its publisher, from an instant T. Both
   sides compute the weather; the counts are compared.
3. **Import, then read switch** (#351 steps 3 and 2): the one-off import of every context reported
   before T, with its count check. Then the core's endpoint reads the service, behind a variable,
   with the new parts in the contract and the web's *Context* section.
4. **Polygons** (#351 step 4): the service downloads them, and the core's new client copies them
   from the service. The core's portal job stops in the same step, so the two never write
   `boundary_file` in turn.
5. **Clean** (#351 steps 4–5): the core's grid, its portal client and its egress hosts to
   Open-Meteo and the portal are removed, and a core migration drops the context tables and the
   module. Then the documents and the C4 model.
6. **Traffic** (if the client keeps it): the cuts (T1) with their ADR, then TomTom (T2) once R-3 is
   cleared.

**Dependencies:** DD-001 and ADR-0025/0026 accepted; the scaffold (#331); the baseline #371
measured before step 1. If the client validates this design, two issues change with it: #351
step 2 (a `503` instead of `UNAVAILABLE`, section 7.2) and #352 T3 (the district stays in the
core, not in the context).

**Impact on earlier versions:** none for the clients until step 3. Contexts stored before the move
keep their values, with the status mapping of section 7.2 (`ERROR` becomes `UNAVAILABLE` with
`SOURCE_ERROR`).

## 10. Verification and evaluation strategy

| Requirement | Test or experiment | Environment and data | Metric or threshold | Expected evidence |
| --- | --- | --- | --- | --- |
| FR-2, FR-3 | #352 T1, T2 | Testcontainers; fake Open-Meteo, fake portal (as `FakeOpenMeteo`, `FakeOpenDataPortal` today) | Values with source and instants; a `304` loads nothing | CI test |
| FR-4 | #352 T3; today's `DistrictLookupApiIT`, with the core's copy filled from a fake service | Testcontainers | District inside the report; `PENDING` before the first copy | CI test |
| FR-5, QR-5 | #352 T4; the core with the service stopped | Testcontainers, the service as a fake that hangs | `503` within the timeout; the circuit opens and closes | CI test |
| QR-1 | #352 T6–T8 for the sources, a new case for the service stopped; k6 spike of reports (`exp3-spike.js`) with the service stopped | Compose on the demo machine, the `demo` dataset | Report p95 within 10 % of #371 | Grafana, k6 report (#367) |
| QR-2 | #352 T9, T10: the same incident twice, two publishers, a restart mid-delivery | Testcontainers | One context per UUID; none lost | CI test |
| QR-3, QR-4 | ADR-0028's measurement, repeated after the move | Demo machine, real Open-Meteo and portal | 90 % `COMPLETE` within 45 min; dataset age under its limit | Metrics, one month |
| FR-6 | Contract tests of the service's OpenAPI, as `ApiContractTest` today | CI | No numeric id in any body | CI `contract` |
| T1 (if kept) | A cut active, ended, future or without dates at the report's instant | Fixture of the 2026-12-02 file | Only active cuts within the radius; no dates → listed as "period unknown" | CI test |

**What only the real deployment can show:** the real delay between the report and the context
across two processes; how often the portal regenerates its files (H-3); the real calls TomTom
counts; and whether the outbox backlog stays empty under the spike.

## 11. Risks, hypotheses and open questions

| ID | Type | Description | Impact | Action and owner |
| --- | --- | --- | --- | --- |
| Q-1 | Question | The final delivery says the weather "from AEMET". Do you accept Open-Meteo, as ADR-0028 chose with the comparison of #372? | Section 6.1; a second source if not | The client; record the answer and date in section 12 |
| Q-2 | Question | Does it count as the microservice managing the open data if it extracts the polygons and the core keeps a read-only copy to set the district inside the report? | Section 6.2 | The client |
| Q-3 | Question | Which traffic context do you expect: none (T0), the portal's cuts (T1, proposed), TomTom congestion (T2), TomTom incidents (T3)? | Section 6.3; one ADR per source kept | The client |
| Q-4 | Question | Is the transport between the core and the service free, or do you expect a message queue (RabbitMQ, Kafka)? | Section 6.4; asked with DD-001 | The client, in the DD-001 meeting |
| Q-5 | Question | Are the thresholds of ADR-0028 acceptable as SLOs (90 % with weather within 45 min; data age), and how old may the traffic cuts be? | QR-3, QR-4; DD-004 | The client, with DD-004 (#363) |
| H-1 | Hypothesis | The polygons may lag the portal by up to 7 days in the service, plus 1 hour in the core's copy, without harm: boundaries changed last on 2026-10-08 | 6.2 | Measure both ages (7.3) |
| H-2 | Hypothesis | A cut within 150 m of the incident is "next to it" | T1 | Ask the operators; a variable |
| H-3 | Hypothesis | The cuts file is regenerated every day (seen once: `Last-Modified` 2026-12-02 04:21 GMT) | T1 staleness threshold (proposal: 26 h without a successful check) | Record `Last-Modified` for two weeks |
| H-4 | Hypothesis | TomTom flow taken within 15 minutes of the report stands for the traffic of the report | T2 | Compare with TomTom incidents on a sample |
| R-1 | Risk | A new distributed failure: an incident handed over late or twice, or a read while the service is down | QR-1, QR-2 | Outbox, idempotent `PUT`, circuit breaker; tests T6–T10 |
| R-2 | Risk | The portal labels its licence "CC BY 4.0" and links CC BY-SA 4.0 | Attribution | As ADR-0028: credit the source, do not republish the files; the core's copy is internal |
| R-3 | Risk | TomTom's terms on storing results, the attribution and what happens past the free allowance were not readable (2026-12-02) | T2/T3 cannot be built | Read the terms before ADR-0024 is accepted; drop T2/T3 if they forbid storing |
| R-4 | Risk | The scaffold of the lecturers (#331) may impose a layout or a transport | 7.1, 7.6 | Adapt sections 7.1 and 7.6 when it arrives; the contract of 7.2 does not depend on it |

**For the client meeting**, in order of impact: Q-1, Q-3, Q-2, Q-5 (Q-4 goes with DD-001). For each
one the team shows what is built and measured first, then the question, then its proposal.

## 12. Review and result

- **Review comments:** pending; two team members review the pull request first.
- **Resolution:** pending: to be presented to the client in class.
- **Recorded decisions:** pending: ADR-0025, ADR-0026, a new ADR for the polygons and the per-part
  context, and one per traffic source kept, once the client validates this document.
- **Differences observed after implementing:** none yet.

## Approval checklist

- [ ] Problem and scope delimited.
- [ ] Drivers and constraints documented, without attributing to the assignment requirements it does not have.
- [ ] At least two alternatives compared, or a justification of why there are no viable alternatives.
- [ ] Diagrams, data and contracts consistent.
- [ ] Failures, security, operation and costs considered in proportion to the change.
- [ ] Verifiable acceptance criteria and a reproducible test plan.
- [ ] Risks and open questions explicit.
- [ ] Technical review done; ADRs linked where they apply.
