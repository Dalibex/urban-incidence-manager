# 🧩 Twelve-Factor Traceability

How UrbanPulse applies each principle of the [Twelve-Factor App](https://12factor.net/), a
methodology for building apps that run well in the cloud: what each factor asks, how the project
applies it, what would break it, and how to check it.

> [!NOTE]
> **For** anyone who needs the evidence that UrbanPulse follows Twelve-Factor. It describes what the
> repository shows today; what is not built says `Planned: #N`. The deployment decision behind most
> factors is [ADR-0011](adr/0011-deployment-12factor.md).

| Status | Meaning |
| --- | --- |
| Done | Built, and a CI job or a command shows it |
| Partial | Built for part of the system; the factor says what is missing |
| Planned | Not built; an open issue covers it |
| Accepted limit | Not built, and no issue plans it: the team accepts it for now |

> [!TIP]
> The commands run from `backend/`, with Docker running and `backend/.env` created from
> `.env.example` ([development guide](development.md)), unless the factor says otherwise.

## 📑 Contents

| Factor | What it asks | Status | Issues |
| --- | --- | --- | --- |
| [I. Codebase](#i-codebase) | One repository, many deploys | Done | |
| [II. Dependencies](#ii-dependencies) | Declared and isolated dependencies | Done | |
| [III. Config](#iii-config) | Configuration in the environment | Done | Done: #200 |
| [IV. Backing services](#iv-backing-services) | Services as attached resources | Done | |
| [V. Build, release, run](#v-build-release-run) | Separate build, release and run | Partial | Done: #199 |
| [VI. Processes](#vi-processes) | Stateless processes | Partial | Done: #192 |
| [VII. Port binding](#vii-port-binding) | Self-contained, served on a port | Done | Done: #199 |
| [VIII. Concurrency](#viii-concurrency) | Scale out with processes | Accepted limit | |
| [IX. Disposability](#ix-disposability) | Fast start, graceful stop | Partial | |
| [X. Dev/prod parity](#x-devprod-parity) | Development like production | Done | Done: #90, #199, #200 |
| [XI. Logs](#xi-logs) | Logs as a stream to stdout | Done | |
| [XII. Admin processes](#xii-admin-processes) | Admin tasks as one-off processes | Done | Done: #8, #34, #38, #54, #83, #84, #126, #423 |

And at the end, [🔄 Keeping It Current](#-keeping-it-current): when this annex changes.

## I. Codebase

> **The principle** ([12factor.net/codebase](https://12factor.net/codebase)): One codebase in version control, deployed many times.

**Done.** One repository holds the backend, the web and mobile clients, the base map builder and
the documentation. Every change reaches `main` through a pull request (GitHub Flow,
[contributing guide](../CONTRIBUTING.md)), and a release is a tag of `main` (`v0.0.1`, `v0.1.0`,
`v0.2.0`, `v0.3.0`).

- **It would break if:** each environment had its own copy of the code, or a long-lived branch.
- **Check:** `git tag` lists the releases, all of them commits of `main`.

## II. Dependencies

> **The principle** ([12factor.net/dependencies](https://12factor.net/dependencies)): Declare every dependency explicitly and isolate it; never rely on something installed on the machine.

**Done.** Every dependency is declared and pinned:

- Backend: `backend/pom.xml` and the Maven Wrapper (`mvnw`), so Maven is not installed.
- Clients: `frontend/pnpm-lock.yaml`, pnpm pinned in `packageManager` of `frontend/package.json`
  and installed by Corepack, Node in `frontend/.nvmrc`.
- Images: pinned by tag in `backend/Dockerfile` (`eclipse-temurin:25.0.4.1_1-*`) and Compose
  (`postgis/postgis:18-3.6`).

Only the toolchain is installed by hand: Java 25, Docker and Node 24
([development guide](development.md#-prerequisites)).

- **It would break if:** the README asked to install a library, or a build used a version that is
  not in a lockfile.
- **Check:** the `frontend` job installs with `pnpm install --frozen-lockfile`, which fails if
  `package.json` and the lockfile disagree.
- **Limit:** images are pinned by tag, not by digest.

## III. Config

> **The principle** ([12factor.net/config](https://12factor.net/config)): Keep what changes between environments in environment variables, never in the code.

**Done.** Every value that changes between environments is an environment variable:
`application.yaml` reads them, both Compose files pass them to the containers, and the
[deployment guide](deployment.md) lists each one, secrets marked. `.env.example`,
`backend/.env.example`, `frontend/apps/web/.env.example` and `frontend/apps/mobile/.env.example` are
versioned; every `.env` is ignored. The backend does not start without `JWT_SECRET` and
`MFA_ENCRYPTION_KEY`.

The clients read their configuration when they are built: the web calls the relative `/api/v1` by
default (`VITE_API_BASE_URL`) and loads the map style from the relative `/tiles/style.json`
(`VITE_MAP_STYLE_URL`), so one bundle works on any host; the mobile app gets
`EXPO_PUBLIC_API_BASE_URL` and `EXPO_PUBLIC_MAP_STYLE_URL`, which end up inside the app, so they
never hold a secret. The one
exception is the quick sign-in of the demo (`VITE_QUICK_SIGN_IN`, `EXPO_PUBLIC_QUICK_SIGN_IN`):
with the flag on, the demo password goes into the build, so that build is local only and never
deployed ([demo script](demo.md)).

- **It would break if:** a credential were committed, or the code asked which environment it runs
  in.
- **Check:** from the repository root, `git ls-files | grep -E '(^|/)\.env$'` prints nothing. The
  `lint` job fails if a `.env` is versioned or if Compose is not valid with `.env.example`.
- **Trusting a proxy is configuration:** `SERVER_FORWARD_HEADERS_STRATEGY=native` is set only in
  the deployment Compose, where nginx is in front of the backend (#200). Development runs the same
  code without it, so a client there cannot forge its address with `X-Forwarded-For`.

## IV. Backing services

> **The principle** ([12factor.net/backing-services](https://12factor.net/backing-services)): Treat databases, queues and other services as attached resources, swapped by changing the configuration.

**Done.** PostgreSQL is an attached resource: the backend gets it from `SPRING_DATASOURCE_URL` and
its credentials (locally, Spring Boot infers them from Compose). The storage of the photos is
another one, swapped by `STORAGE_PROVIDER`: the folder of `STORAGE_BASE_PATH`, or the Cloudinary
account of `CLOUDINARY_*`, behind the same `StorageService`, so no other code changes and the tests
point it to a fake server ([ADR-0027](adr/0027-evidence-in-an-external-image-service.md), #344).
Open-Meteo, the source of the weather, is attached the same way: `OPEN_METEO_BASE_URL` says where it answers, so the tests point it to a fake server
with no change to the code ([ADR-0018](adr/0018-weather-and-traffic-providers.md)). The Málaga open
data portal, the source of the district and neighbourhood polygons, is attached the same way through
`OPEN_DATA_BASE_URL` ([ADR-0028](adr/0028-weather-grid-and-malaga-open-data.md)). Redis enters
only when a measurement or a second replica asks for it
([ADR-0022](adr/0022-redis-from-measurements.md)).

- **It would break if:** moving to another database host meant changing code.
- **Check:** the smoke test of the `build` job ([CI guide](ci.md), *`build`*) starts the image
  against a database container named `smoke-db`, set only through those variables.

## V. Build, release, run

> **The principle** ([12factor.net/build-release-run](https://12factor.net/build-release-run)): Keep three separate stages: build the code once, combine it with a configuration into a release, run it.

**Partial.**

- **Build:** `backend/Dockerfile` compiles one jar inside the image, and fails if there is more
  than one. The `build` job tags the image with the commit SHA, smoke-tests it and publishes the
  jar copied from that image (`urbanpulse-<sha>.jar`). `frontend/Dockerfile` builds the web bundle
  inside the nginx image, which the same job smoke-tests.
- **Release:** the images plus the variables of `.env`, put together by Compose.
- **Run:** `docker compose up -d` with the deployment `docker-compose.yaml` at the repository root
  ([deployment guide](deployment.md)), or `docker compose --profile app up` from `backend/` in
  development. The migrations run when the backend starts.
- **Rollback:** going back to an older image does not undo its migrations
  ([deployment guide](deployment.md), *Update and Roll Back*).

- **It would break if:** the server built the code with `git pull`, or the deployed artifact were
  not the one that passed the CI.
- **Check:** the summary of a `build` run on `main` in GitHub Actions names the artifact of that
  commit.
- **Missing:** the image is not pushed to any registry, and there is no server environment to
  release to. The deployment Compose exists (#199); no issue plans the registry yet.

## VI. Processes

> **The principle** ([12factor.net/processes](https://12factor.net/processes)): Run the app as stateless processes; anything that must last goes to a backing service.

**Partial.** The backend keeps no data in the process or on the container's filesystem: access
tokens are stateless JWT, refresh tokens and every domain record are in PostgreSQL, and two
concurrent edits of the same incident are detected by optimistic locking in the database
([ADR-0020](adr/0020-incident-lifecycle-transitions.md)). Uploaded photos are written to the
storage of `STORAGE_PROVIDER`, a volume or Cloudinary ([deployment guide](deployment.md),
*Volumes*), never to the container (#192, #344).

- **It would break if:** user data or files were kept in memory or in the container.
- **Missing:** the sign-up and sign-in rate-limit counters live in the process, so a restart resets
  them ([security guide](security.md)). Accepted limit, until a second replica moves them to Redis
  (ADR-0022).

## VII. Port binding

> **The principle** ([12factor.net/port-binding](https://12factor.net/port-binding)): The app serves itself on a port, without being injected into an external web server.

**Done.** The backend is a self-contained jar with its own web server, and listens on
`SERVER_PORT` (8080 by default). The web app is served by its own image, nginx on port 8080, which
is the only port the deployment publishes (`HTTP_PORT`, [ADR-0017](adr/0017-reverse-proxy.md)).

- **It would break if:** the port were fixed in the code, or the app needed a server installed on
  the machine.
- **Check:** the smoke test of the `build` job starts the image with `SERVER_PORT=9090` and waits
  for `/actuator/health` on that port, and starts the web image and loads `/inbox` from it. The
  `lint` job fails if a service other than `web` publishes a port in the deployment Compose.

## VIII. Concurrency

> **The principle** ([12factor.net/concurrency](https://12factor.net/concurrency)): Scale out by running more processes, not by making one process bigger.

**Accepted limit.** The system runs one backend replica (ADR-0011). Nothing in the domain stops a
second one, because the state is in PostgreSQL (see VI), but the rate-limit counters would not be
shared, and the weather grid jobs of both replicas would each call Open-Meteo every interval, two requests
instead of one: the database keeps one reading per point and step, so the data stay right, but the
calls would double ([ADR-0028](adr/0028-weather-grid-and-malaga-open-data.md)). The weather worker
only reads the database. A second replica is one of the triggers of
[ADR-0022](adr/0022-redis-from-measurements.md) for Redis. The load test of QA-1
(`backend/load-tests`, [architecture overview](architecture.md)) measures a single replica.

## IX. Disposability

> **The principle** ([12factor.net/disposability](https://12factor.net/disposability)): Start fast and stop gracefully, so processes can be started or stopped at any moment.

**Partial.** `java` is PID 1 in the image (exec form of `ENTRYPOINT`), so it receives the
`SIGTERM` of `docker stop`. On it, Spring Boot's graceful shutdown stops taking requests, lets the
ones in progress finish and closes the database pool; its log ends with `Graceful shutdown
complete` and `HikariPool-1 - Shutdown completed`. Start-up takes about 5 s on a developer laptop
(`Started UrbanpulseApplication in ...` in the log).

- **It would break if:** the process were killed instead of stopping, or took minutes to start.
- **Check:** the `build` job fails if the container is still running 30 s after `docker stop`.
  Locally: `docker compose --profile app up -d --build`, then `docker compose stop backend` and
  `docker compose ps -a backend`: it shows `Exited (143)`, stopped by `SIGTERM`; `137` would mean
  it was killed.
- **Not checked:** no test sends a request while the backend stops, and start-up time is not
  measured on the demo machine.

## X. Dev/prod parity

> **The principle** ([12factor.net/dev-prod-parity](https://12factor.net/dev-prod-parity)): Keep development, staging and production as similar as possible.

**Done.** The same backend image runs locally (`--profile app`), in the deployment Compose and
in the CI (#90), with the same PostGIS image in both Compose files, in the Testcontainers tests and
in the CI. The Java version is the
same in `ci.yml`, `pom.xml` and the two Temurin tags of the Dockerfile ([CI guide](ci.md)).

- **It would break if:** development used another database or other versions.
- **Check:** the `lint` job fails if the two Compose files, `TestcontainersConfiguration.java` and
  the CI do not use the same PostGIS image. The Java version is aligned by hand: no job checks it.
- **Difference:** the web app and the base map are served by Vite in development and by nginx in
  the deployment (#199). Both put the API on the same origin, at `/api`, so the clients do not
  change ([development guide](development.md)).
- **Difference:** only the deployment Compose trusts the `X-Forwarded-*` headers
  (`SERVER_FORWARD_HEADERS_STRATEGY`, #200), because only there nginx stands in front of the
  backend. The code is the same; in development a client reaches the backend directly.

## XI. Logs

> **The principle** ([12factor.net/logs](https://12factor.net/logs)): Write logs as an event stream to stdout; the environment collects and routes them.

**Done.** The backend writes its log to stdout and keeps no log file. In a container each line is
one JSON object in the ECS format ([ADR-0030](adr/0030-structured-logs.md),
`LOGGING_STRUCTURED_FORMAT_CONSOLE=ecs`); run from the IDE it stays plain text. Every line of a
request carries its request id (`requestId`, from `RequestIdFilter` and `X-Request-ID`), the same as
the `traceId` of its error body ([API guide](api.md)), and, under `/incidents/{incidentId}` and in
the jobs that enrich one incident, that incident (`incidentId`), so a user's report leads to its
lines. nginx writes its access and error logs to stdout and stderr too. Collecting them is the job
of the environment, not of the application: the deployment Compose keeps at most three files of
10 MB per container, and the `observability` profile of the development Compose sends the backend's
stdout to Loki with Grafana Alloy.

- **It would break if:** the application wrote and rotated its own log files, or sent its lines to
  Loki itself, so a Loki outage could slow it down.
- **Check:** `docker compose --profile app logs backend` shows the application log, one JSON object
  per line; with `--profile observability`, the *UrbanPulse logs (Loki)* dashboard of Grafana shows
  the same lines.

## XII. Admin processes

> **The principle** ([12factor.net/admin-processes](https://12factor.net/admin-processes)): Run admin and maintenance tasks as one-off processes, with the same code and configuration as the app.

**Done.** Admin tasks run with the same code and configuration as the application:

- The schema and the reference data are Flyway migrations, run when the backend starts
  ([ADR-0014](adr/0014-database-migrations-flyway.md), [database guide](database.md)): #8, #34.
- The `dev`, `demo` and `perf` datasets are repeatable migrations behind their profiles: #83, #54,
  #84 ([datasets](datasets.md)).
- The first administrator is created by a one-off run of the backend image: #126. In the
  deployment it is the `bootstrap-admin` service, which shares the backend's image and settings.
- The base map is built by the one-off `tiles-builder` service of the same Compose file: #38.
- The thumbnails of the photos uploaded before #423 are generated by the one-off
  `generate-thumbnails` service, with the backend's image, settings and evidence volume, and it is
  safe to run again: #423.
- The photos move from one storage to another with the one-off `copy-evidence` service, under the
  same keys and safe to run again, and the files left without a row are listed or deleted by
  `clean-evidence`, both with the backend's image and settings
  ([ADR-0027](adr/0027-evidence-in-an-external-image-service.md)): #344.

- **It would break if:** someone changed the schema or the data by hand on a shared database.
- **Check:** `docker compose --profile admin run --rm bootstrap-admin` in the deployment, or
  `docker compose --profile app run --rm backend --spring.profiles.include=bootstrap-admin` in
  development, creates the first administrator and exits ([deployment guide](deployment.md),
  *Create the First Administrator*).

## 🔄 Keeping It Current

The pull request that changes how a factor is applied updates its section and its row in the
summary, in the same pull request. The 12F issue form asks for it (*12-factor traceability annex
updated*); issues of other types that touch a factor, such as #200, update it too. A section only
claims what the repository shows when its pull request is merged.
