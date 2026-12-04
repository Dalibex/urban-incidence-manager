# 🐳 Deployment Guide

How to run UrbanPulse in containers: the two Compose files, their configuration and volumes, the
one-off processes, and what to do when something fails. The images are the ones the CI builds and
tests ([ADR-0011](adr/0011-deployment-12factor.md)).

> [!NOTE]
> **For** whoever runs UrbanPulse on a machine. Every section is about the deployment file except
> the last two, which are about the development file; where a task differs in development, the
> section says so. To run the backend from the IDE or the terminal, see the
> [development guide](development.md).

| File | What it is for | Published ports |
| --- | --- | --- |
| `docker-compose.yaml` (repository root) | **Deployment:** the whole system on one machine, behind nginx ([ADR-0017](adr/0017-reverse-proxy.md)). Also the way to try the full system on your machine | Only `web`, on `HTTP_PORT` |
| `backend/docker-compose.yaml` | **Development:** the database for the IDE, the backend image and the base map for the Vite development server. Never used on a server | `127.0.0.1` only |

## 📑 Contents

- **[Deploy the Whole System](#-deploy-the-whole-system)**: start everything from a clean machine, the networks that limit what each service reaches, and what nginx serves.
- **[Configuration](#-configuration)**: every environment variable, in development and in the deployment.
- **[Build the Base Map](#-build-the-base-map)**: build the map of Málaga, once and whenever you want newer data.
- **[Create the First Administrator](#-create-the-first-administrator)**: the one-off process for a deployment with no accounts.
- **[Generate the Missing Thumbnails](#-generate-the-missing-thumbnails)**: the one-off process that gives a small version to the photos that have none.
- **[Move the Photos to Cloudinary](#-move-the-photos-to-cloudinary)**: the storage of the photos, the one-off processes that copy them and clean the files left without a row, and how to go back.
- **[Reset the Second Factor of the Last Administrator](#-reset-the-second-factor-of-the-last-administrator)**: the emergency procedure when no other administrator can do it.
- **[Reach the API from a Phone](#-reach-the-api-from-a-phone)**: the addresses a phone needs with each Compose file.
- **[Volumes](#-volumes)**: where the data lives, and what deletes it.
- **[Back Up and Restore](#-back-up-and-restore)**: copy the database and the photos, and bring them back.
- **[Reset](#-reset)**: start again from an empty database.
- **[Update and Roll Back](#-update-and-roll-back)**: deploy new code, and what going back does not undo.
- **[Restarts and Logs](#-restarts-and-logs)**: what restarts by itself, and where the logs are.
- **[One Backend Replica](#-one-backend-replica)**: why the backend runs as a single container.
- **[If nginx Goes Down](#-if-nginx-goes-down)**: what to check, and what not to do.
- **[Shared Limits](#-shared-limits)**: when several clients share the sign-in limits.
- **[Services of the Development File](#-services-of-the-development-file)**: the services of `backend/docker-compose.yaml` and their profiles.
- **[Run the Backend in Docker](#-run-the-backend-in-docker)**: the backend image in development, without Java.

## 🌐 Deploy the Whole System

You only need Docker Engine (28.0.1 or later on a Linux server, see *Networks*) or Docker Desktop
with Compose v2, and Git: the images compile the
backend and the web app, so the machine needs no Java and no Node. From the repository root:

1. Create `.env` from `.env.example`, which holds no development value and no secret:

   ```bash
   cp .env.example .env
   ```

   Fill in `POSTGRES_PASSWORD`, `JWT_SECRET` (`openssl rand -base64 48`),
   `MFA_ENCRYPTION_KEY` (`openssl rand -base64 32`) and, for step 3,
   `BOOTSTRAP_ADMIN_NAME`, `BOOTSTRAP_ADMIN_EMAIL` and `BOOTSTRAP_ADMIN_PASSWORD`. Set `HTTP_PORT`, and
   `TILES_BASE_URL` to the address the browsers and phones use to reach this machine, plus
   `/tiles`. Every variable is in *Configuration*.
2. Build the images and start the system:

   ```bash
   docker compose up -d --build
   ```

   The first build takes several minutes: it downloads Maven, the Java dependencies and the client
   packages. `docker compose ps` lists `postgres`, `backend`, `egress-proxy` and `web`, and only
   `web` shows a port.
3. Create the first administrator (*Create the First Administrator*):

   ```bash
   docker compose --profile admin run --rm bootstrap-admin
   ```

4. Build the base map (*Build the Base Map*):

   ```bash
   docker compose --profile tiles run --rm tiles-builder
   ```

5. Open `http://<this machine>:<HTTP_PORT>` and sign in with the administrator.

To use the mobile app against it, see *Reach the API from a Phone*.

The web image is built without any `.env` (`frontend/.dockerignore` leaves them out), so the quick
sign-in of the demo (`VITE_QUICK_SIGN_IN`) is always off in it: the demo password never goes into a
deployed build ([twelve-factor](twelve-factor.md#iii-config)). Sign in with the email and password
of each demo user instead ([demo script](demo.md)).

> [!WARNING]
> **HTTPS is not set up yet.** ADR-0017 requires it before the system is reachable from the
> internet: without it, passwords and tokens travel in plain text, and release builds of the mobile
> app refuse plain HTTP. Use this deployment on a machine or a network you trust, such as the demo
> LAN, until the cloud deployment decides the certificate. Without HTTPS the web app opened as
> `http://<your address>` also keeps the session in memory only, so a reload or a new tab asks for
> sign-in again; on `http://localhost:8000`, or once it has HTTPS, it keeps the refresh token in an
> `HttpOnly` cookie and the session lasts across reloads and tabs
> ([ADR-0033](adr/0033-web-refresh-token-in-an-httponly-cookie.md)). The API never sets that cookie
> without `Secure`.

### Networks

Three Compose networks keep each service to what it needs ([ADR-0011](adr/0011-deployment-12factor.md)):

| Network | Services | What it gives |
| --- | --- | --- |
| `edge` | `web`, `tiles-builder` | The published port of `web`, and the internet that `tiles-builder` needs to download the map data |
| `internal` | `web`, `backend`, `postgres`, `egress-proxy`, `bootstrap-admin`, `generate-thumbnails`, `copy-evidence`, `clean-evidence` | nginx reaches the backend, the backend the database and the proxy. No route to the internet, and no address of the host (`isolated`): the host cannot reach these services on it, nor they the host. Fixed subnet `10.203.217.0/28`, with fixed addresses: `web` at `.10`, the only address whose `X-Forwarded-*` headers the backend trusts ([security guide](security.md#rate-limits)); `backend` at `.11`, the client the proxy serves; `egress-proxy` at `.12`; `copy-evidence` and `clean-evidence` at `.13`, so only one of them runs at a time, and `generate-thumbnails` at `.14`, the only other clients of the proxy |
| `egress` | `egress-proxy` | The backend's only route to the internet. No published port, no other service, and containers in it cannot reach each other |

Neither the backend nor the database can reach the internet. The backend calls Open-Meteo
([ADR-0018](adr/0018-weather-and-traffic-providers.md), [ADR-0028](adr/0028-weather-grid-and-malaga-open-data.md)),
Nominatim
([ADR-0002](adr/0002-open-street-map.md)), the Málaga open data portal
([ADR-0028](adr/0028-weather-grid-and-malaga-open-data.md)), Expo push and Brevo email
([ADR-0031](adr/0031-push-and-email-notifications.md)) and, with `STORAGE_PROVIDER=cloudinary`,
Cloudinary ([ADR-0027](adr/0027-evidence-in-an-external-image-service.md)) through `egress-proxy`,
a Squid forward proxy built from `egress-proxy/`: it lets the backend's address, and the addresses
of the processes that read or write the photos (`generate-thumbnails`, `copy-evidence`,
`clean-evidence`), open an HTTPS tunnel to the hosts of `egress-proxy/squid.conf` (today
`api.open-meteo.com`, `nominatim.openstreetmap.org`, `datosabiertos.malaga.eu`,
`api.cloudinary.com`, `res.cloudinary.com`, `exp.host` and `api.brevo.com`) and refuses everything else with `403`.
TLS goes end to end, so the proxy only sees the host name. Its log, in `docker compose logs
egress-proxy`, has one line per tunnel: `TCP_DENIED/403` for a refused one, at once, and
`TCP_TUNNEL/200` for an allowed one when it closes, which can be minutes later because the backend
keeps the connection open to reuse it. A refused tunnel is what to look for if the weather, the
address of new incidents or a notification stops arriving, or if the backend logs that the polygons were not checked. Adding an external source is one more `dstdomain -n` line in
`squid.conf`, in its own pull request. The `lint` job of the CI fails if a service changes networks
or if the addresses below disagree, and the `build` job if the proxy lets anything else out.

`web` and `tiles-builder` do reach the internet through `edge`: Compose can only publish a port on a
network with a route out, and `tiles-builder` downloads the map data. nginx never calls out, but a
flaw that let someone run code in it could; it is an accepted risk in the
[architecture overview](architecture.md#-accepted-risks).

On a Linux server, use Docker Engine 28.0.1 or later: earlier versions let another machine of the
local network reach the unpublished ports of the containers by adding a route to their network
([Docker Engine 28 release notes](https://docs.docker.com/engine/release-notes/28/)). Docker
Desktop is not affected.

The subnet of `internal` is outside Docker's default pools, so it never overlaps a network Docker
creates. If `docker compose up` says that it overlaps a network of the server, choose another
private `/28` and change, together: in `docker-compose.yaml`, the `subnet` and `ip_range` of
`internal`, the `ipv4_address` of `web`, `backend` and `egress-proxy` (outside `ip_range`), and
`SERVER_TOMCAT_REMOTEIP_INTERNALPROXIES` of `backend` (the address of `web`, with its dots
escaped), and the `ipv4_address` of `generate-thumbnails`, `copy-evidence` and `clean-evidence`; in
`egress-proxy/squid.conf`, the addresses of `acl backend` and `acl evidence_processes`. The `lint`
job checks that they agree.

### What nginx Serves

`web` is the image of `frontend/Dockerfile`: an unprivileged nginx (UID 101) with the production
build of the web app and the configuration of `frontend/nginx.conf`.

| Path | What answers |
| --- | --- |
| `/api/` | The backend. The browser calls the API on its own origin, so there is no CORS |
| `/openapi.yml`, `/swagger-ui.html`, `/v3/api-docs` | The API documentation of the backend. It is public in every environment ([security guide](security.md#-permission-matrix)); [the API guide](api.md) says how to turn off Swagger UI |
| `/tiles/` | The base map, from the `tiles` volume, with `Range` requests (`206`) and one hour of cache |
| `/assets/` | The files of the web build, cached for a year: their names change with their content |
| Anything else | The web app. A client route such as `/inbox` gets `index.html`, so reloading it works |

The actuator of the backend is not proxied: `/actuator/health` is only reachable inside the
Compose network.

The limits of nginx:

| Case | Answer |
| --- | --- |
| A request body over 10 MB plus 64 KB, the largest upload the backend accepts (`EVIDENCE_MAX_FILE_SIZE`, [ADR-0013](adr/0013-evidence-storage.md)) | `413`, before it reaches the backend. If you raise `EVIDENCE_MAX_FILE_SIZE`, raise `client_max_body_size` in `nginx.conf` too |
| Sign-up, sign-in, refresh and password change: more than 30 a minute from one address, after a burst of 20 | `429`, without reaching the backend ([security guide](security.md#rate-limits)) |
| The backend does not accept the connection in 5 s, or does not answer for 30 s | `504` |
| The backend is stopped | `502` at once. The web app still loads and shows the error |

nginx looks the backend up on each request, so it starts, and serves the web app, while the
backend is down.

## 🔧 Configuration

Each Compose file reads the `.env` next to it, which is never committed: `backend/.env` for
development, created from `backend/.env.example` as *Create the Local Environment File* in the
[development guide](development.md) explains, and `.env` at the repository root for the
deployment, created from `.env.example`. Write the values without quotes, and leave `$` and `\`
out of them: Compose reads `$` as the start of a variable.

The deployment `.env.example` is the example without secrets: every secret is empty, there is no
sample data and nothing but nginx publishes a port. Its secrets are `POSTGRES_PASSWORD`,
`JWT_SECRET`, `MFA_ENCRYPTION_KEY`, `DEMO_PASSWORD` (only with the `demo` profile), `BOOTSTRAP_ADMIN_PASSWORD` (only
while you create the first administrator), and `EXPO_ACCESS_TOKEN` and `BREVO_API_KEY` (only with their channel on).

| Variable | Development (`backend/.env.example`) | Deployment (`.env.example`) | Secret | Used by | What it is |
| --- | --- | --- | --- | --- | --- |
| `HTTP_PORT` | — | `8000` | | `web` | Port of the entry point on the machine, the only published port. Use `80` on a server |
| `POSTGRES_DB` | `urbanpulse` | `urbanpulse` | | `postgres`, `backend` | Database name |
| `POSTGRES_USER` | `urbanpulse` | `urbanpulse` | | `postgres`, `backend` | Database user |
| `POSTGRES_PASSWORD` | `change_me` | empty | ✓ | `postgres`, `backend` | Database password. PostgreSQL does not start on an empty volume without it |
| `POSTGRES_PORT` | `5432` | — | | `postgres` | Port on your machine, development only |
| `BACKEND_PORT` | `8080` | — | | `backend` | Port on your machine, development only; inside the container the API always listens on 8080 |
| `JWT_SECRET` | empty | empty | ✓ | `backend` | Signs the access tokens, at least 32 bytes ([security guide](security.md)). The backend does not start without it |
| `MFA_ENCRYPTION_KEY` | empty | empty | ✓ | `backend` | Encrypts the TOTP secrets of the second factor: 32 random bytes in Base64 (`openssl rand -base64 32`). The backend does not start without it. Losing or changing it makes every staff user enrol again ([security guide](security.md#-second-factor)) |
| `MFA_REQUIRED_ROLES` | the five staff roles | the five staff roles | | `backend` | Roles that need the second factor, separated by commas. Empty turns it off: only on a developer's machine |
| `MFA_ISSUER` | `UrbanPulse` | `UrbanPulse` | | `backend` | Name the authenticator app shows next to the account |
| `JWT_ACCESS_TOKEN_TTL` | `PT15M` | `PT15M` | | `backend` | Lifetime of an access token |
| `REFRESH_TOKEN_TTL` | `P14D` | `P14D` | | `backend` | Lifetime of a refresh token |
| `REFRESH_TOKEN_RETENTION` | `P30D` | `P30D` | | `backend` | How long an expired refresh token is kept before the daily clean-up deletes it ([security guide](security.md)) |
| `SPRING_PROFILES_ACTIVE` | empty | empty | | `backend` | Data profile: empty (no sample data, as in production), `dev`, `demo` or `perf` ([datasets](datasets.md)) |
| `DEMO_PASSWORD` | empty | empty | ✓ | `backend` | Password of the demo users; required with the `demo` profile |
| `PERF_INCIDENTS` | commented out | — | | `backend` | Incidents the `perf` profile generates, 100000 when it is not set. Leave it commented out rather than empty |
| `BOOTSTRAP_ADMIN_NAME` | empty | empty | | `backend` (development), `bootstrap-admin` (deployment) | Name of the first administrator; only read by its one-off process (see *Create the First Administrator*) |
| `BOOTSTRAP_ADMIN_EMAIL` | empty | empty | | `backend` (development), `bootstrap-admin` (deployment) | Email of the first administrator; only read by its one-off process |
| `BOOTSTRAP_ADMIN_PASSWORD` | empty | empty | ✓ | `backend` (development), `bootstrap-admin` (deployment) | Password of the first administrator, with the rules of sign-up; empty it once the account exists |
| `TILES_BASE_URL` | `http://localhost:5173/tiles` | `http://localhost:8000/tiles` | | `tiles-builder` | Address the clients load the map from, written into `style.json`: the Vite server in development, the entry point in the deployment |
| `STORAGE_PROVIDER` | `local` | `local` | | `backend`, `generate-thumbnails`, `copy-evidence`, `clean-evidence` | Where the photos live ([ADR-0027](adr/0027-evidence-in-an-external-image-service.md)): `local`, the folder of `STORAGE_BASE_PATH`, or `cloudinary`. Any other value stops the start. Switch it only as *Move the Photos to Cloudinary* says: the backend does not move the photos by itself |
| `CLOUDINARY_CLOUD_NAME` | empty | empty | | `backend`, `generate-thumbnails`, `copy-evidence`, `clean-evidence` | The cloud of the Cloudinary account. Only read with `cloudinary`, where an empty one stops the start |
| `CLOUDINARY_API_KEY` | empty | empty | ✓ | `backend`, `generate-thumbnails`, `copy-evidence`, `clean-evidence` | The key of the Cloudinary account |
| `CLOUDINARY_API_SECRET` | empty | empty | ✓ | `backend`, `generate-thumbnails`, `copy-evidence`, `clean-evidence` | The secret of the account: it signs every call and every delivery URL, and reads or deletes every photo. Only the services that read or write the photos get it, never `bootstrap-admin`. Never logged, never in a `VITE_*` or `EXPO_PUBLIC_*` variable; rotate it in the Cloudinary console if it leaks ([security guide](security.md#-evidence-storage)) |
| `CLOUDINARY_PREFIX` | `urbanpulse/development` | `urbanpulse/evidence` | | `backend`, `generate-thumbnails`, `copy-evidence`, `clean-evidence` | The folder of the account under which every photo is stored. One per environment that shares the account, so `clean-evidence` of one never lists the photos of another: development never uses the folder of the deployment. Never change it while photos exist, or their keys point to nothing |
| `CLOUDINARY_PROXY` | empty: the backend calls Cloudinary directly | `http://egress-proxy:3128`, fixed in `docker-compose.yaml`, not in `.env` | | `backend`, `generate-thumbnails`, `copy-evidence`, `clean-evidence` | The forward proxy for the calls to Cloudinary (*Networks*). Same rules as `OPEN_METEO_PROXY` |
| `STORAGE_BASE_PATH` | `./storage` | `/app/storage`, fixed in `docker-compose.yaml`, not in `.env` | | `backend` | Folder for the evidence files of the `local` storage ([ADR-0027](adr/0027-evidence-in-an-external-image-service.md)). Both Compose files fix it to the `evidence_data` volume at `/app/storage`, since any other folder would keep the photos in the container and lose them when it is recreated. Only the backend run from the IDE or `./mvnw` reads it from `backend/.env`: a folder relative to `backend/`, ignored by Git ([development guide](development.md#-create-the-local-environment-file)) |
| `EVIDENCE_MAX_FILE_SIZE` | `10000000B` | `10000000B` | | `backend` | Maximum size of an evidence file; a larger one answers `413`. 10,000,000 bytes and not `10MB` (10,485,760 bytes): Cloudinary does not say in bytes what its limit of 10 MB is, so the backend refuses first. Do not raise it while the storage is Cloudinary Free. It also bounds the upload request (the file plus 64 KB), and so does `client_max_body_size` in `frontend/nginx.conf` |
| `EVIDENCE_MAX_FILES_PER_INCIDENT` | `5` | `5` | | `backend` | Maximum evidence files per incident; one more answers `422` |
| `WEATHER_ENRICHMENT_ENABLED` | `true` | `true` | | `backend` | Turns the weather grid job and the weather worker on or off ([ADR-0018](adr/0018-weather-and-traffic-providers.md), [ADR-0028](adr/0028-weather-grid-and-malaga-open-data.md)). Off, reports are still created and their weather stays `PENDING`; when it is turned on again, the ones older than `WEATHER_MAX_DELAY` become `UNAVAILABLE` |
| `OPEN_METEO_BASE_URL` | `https://api.open-meteo.com` | `https://api.open-meteo.com` | | `backend` | Where Open-Meteo answers. No key is needed; the tests point it to a fake server. It must be `https`, or `http` only on `localhost`, `127.0.0.1` or `[::1]`, with no user, query or fragment: otherwise the backend does not start, so the weather never travels in plain text |
| `OPEN_METEO_PROXY` | empty: the backend calls Open-Meteo directly | `http://egress-proxy:3128`, fixed in `docker-compose.yaml`, not in `.env` | | `backend` | The forward proxy for the calls to Open-Meteo (*Networks*). It must be `http`, with a host and a port and nothing else; the tunnel inside it is still HTTPS. In the deployment the backend has no other way out, so without it the weather stays pending |
| `WEATHER_ENRICHMENT_INTERVAL` | `PT30S` | `PT30S` | | `backend` | Time between two runs of the worker. The worker only reads the database: it takes the weather of the grid for each pending incident. The weather appears up to about 45 minutes after the report, the time the next run of the grid takes (`WEATHER_GRID_INTERVAL`) |
| `WEATHER_ENRICHMENT_BATCH_SIZE` | `20` | `20` | | `backend` | Pending contexts the worker reads per run. It caps no call: the worker calls nothing |
| `OPEN_METEO_TIMEOUT` | `PT2S` | `PT2S` | | `backend` | Connection and read timeout of each call of the grid job to Open-Meteo |
| `WEATHER_GRID_INTERVAL` | `PT30M` | `PT30M` | | `backend` | Time between two runs of the grid job, which sends one request to Open-Meteo with the 20 points of the grid ([ADR-0028](adr/0028-weather-grid-and-malaga-open-data.md)): 48 runs, about 960 calls if each point counts as one, a day. It must be positive. A run also takes place at startup. With a second backend replica, each replica runs the job: two requests per interval |
| `WEATHER_MAX_DELAY` | `PT6H` | `PT6H` | | `backend` | How long a context waits for its weather, how far back a run of the grid makes up missed steps, and how long the grid keeps its readings. From this age of the report on, a context with no reading is `UNAVAILABLE`. An outage of up to about 5 hours 20 minutes costs no weather. It must be longer than `WEATHER_GRID_INTERVAL` plus 7.5 minutes plus `WEATHER_ENRICHMENT_INTERVAL`, and at most `P1D`: otherwise the backend does not start |
| `ADDRESS_ENRICHMENT_ENABLED` | `true` | `true` | | `backend` | Turns the address worker (#375) and the address search of the mobile app (#179) on or off, so that off nothing is sent to OpenStreetMap. Off, reports are still created and their address stays `PENDING`, and `GET /places` answers `503` `GEOCODING_UNAVAILABLE`: the citizen places the pin by hand. When it is turned on again, the pending addresses older than a day become `UNAVAILABLE` |
| `NOMINATIM_PROXY` | empty: the backend calls Nominatim directly | `http://egress-proxy:3128`, fixed in `docker-compose.yaml`, not in `.env` | | `backend` | The forward proxy for the calls to Nominatim (*Networks*). In the deployment, without it the addresses stay pending |
| `NOTIFICATIONS_ENABLED` | `true` | `true` | | `backend` | Turns on or off the two scheduled jobs of the citizen's notifications (#373, [ADR-0031](adr/0031-push-and-email-notifications.md)): the delivery of the pending rows and the check of the push receipts. Off, a status change still creates its rows, which wait undelivered until it is turned on again |
| `NOTIFICATIONS_PUSH_ENABLED` | `false` | `false` | | `backend` | Sends the push notifications through Expo. Off, a status change creates no push rows, and the push rows still waiting from before end `FAILED` without being sent. On, `EXPO_ACCESS_TOKEN` is required, or the backend does not start |
| `EXPO_ACCESS_TOKEN` | empty | empty | ✓ | `backend` | The access token of the Expo account, sent as a bearer token to `exp.host`. Never committed: set it only in `.env` |
| `NOTIFICATIONS_EMAIL_ENABLED` | `false` | `false` | | `backend` | Sends the emails through Brevo. Off, a status change creates no email rows, and the email rows still waiting from before end `FAILED` without being sent. On, `BREVO_API_KEY` and `MAIL_FROM` are required, or the backend does not start |
| `NOTIFICATIONS_LOG_OFF_CHANNELS` | `true` | not set: `false` | | `backend` | Only for a developer machine: a channel that is off still creates its rows, and the delivery job only logs them and ends them `DELIVERED`, so development needs no key. Never set it in a deployment, where it would mark as delivered what nobody sent. `docker-compose.yaml` does not pass it to the backend |
| `BREVO_API_KEY` | empty | empty | ✓ | `backend` | The Brevo API key, sent to `api.brevo.com`. Never committed: set it only in `.env`. Brevo blocks the API calls from an IP address it does not know, and drops an authorized address after 30 days without a call from a new one: check *Authorized IPs* in Brevo before deploying |
| `MAIL_FROM` | empty | empty | | `backend` | The sender address of the emails. It must be a sender verified in Brevo |
| `NOTIFICATIONS_PROXY` | empty: the backend calls Expo and Brevo directly | `http://egress-proxy:3128`, fixed in `docker-compose.yaml`, not in `.env` | | `backend` | The forward proxy for the calls to Expo and Brevo (*Networks*). In the deployment, without it nothing is delivered: each row is attempted three times, a minute and then five minutes apart, and ends `FAILED` |
| `OPEN_DATA_BASE_URL` | `https://datosabiertos.malaga.eu` | `https://datosabiertos.malaga.eu` | | `backend` | Where the Málaga open data portal answers, for the district and neighbourhood polygons ([ADR-0028](adr/0028-weather-grid-and-malaga-open-data.md), [datasets](datasets.md#-district-and-neighbourhood-polygons)). No key is needed; the tests point it to a fake server. The same rules as `OPEN_METEO_BASE_URL`, or the backend does not start. The backend trusts only the root of the FNMT for this host, the one its certificate comes from |
| `OPEN_DATA_PROXY` | empty: the backend downloads directly | `http://egress-proxy:3128`, fixed in `docker-compose.yaml`, not in `.env` | | `backend` | The forward proxy for the downloads of the polygons (*Networks*), with the same rules as `OPEN_METEO_PROXY`. In the deployment, without it the polygons are never loaded |
| `OPEN_DATA_REFRESH_INTERVAL` | `P7D` | `P7D` | | `backend` | How old the last successful check of a file of polygons may be before it is checked again. The backend looks every hour, at startup too, so a file with no copy, or whose check failed, is tried again within the hour |
| `OPEN_DATA_TIMEOUT` | `PT30S` | `PT30S` | | `backend` | Connection and read timeout of each download of the polygons |
| `MERGE_SUGGESTIONS_DISTANCE_METERS` | `50` | `50` | | `backend` | The greatest distance, in metres, between an incident and the ones suggested to merge it into ([ADR-0029](adr/0029-citizen-reports-and-normalized-incidents.md), `listIncidentMergeSuggestions`). More than 0 and at most 1000, or the backend does not start: more would read most of the city for each suggestion |
| `MERGE_SUGGESTIONS_WINDOW` | `P30D` | `P30D` | | `backend` | The greatest time between the two reports, before or after. A positive duration, or the backend does not start |
| `MERGE_SUGGESTIONS_LIMIT` | `5` | `5` | | `backend` | The most incidents suggested, closest first. From 1 to 20, the `maxItems` of the contract, or the backend does not start |
| `SERVER_FORWARD_HEADERS_STRATEGY` | not set | `native`, fixed in `docker-compose.yaml`, not in `.env` | | `backend` | The backend takes the client address and the public address from the `X-Forwarded-*` headers that nginx writes, only from nginx's fixed address (`SERVER_TOMCAT_REMOTEIP_INTERNALPROXIES`; [security guide](security.md#rate-limits)). Never set it in development, where clients reach the backend directly and could forge them |
| `SERVER_TOMCAT_REMOTEIP_INTERNALPROXIES` | not set | `10\.203\.217\.10`, fixed in `docker-compose.yaml`, not in `.env` | | `backend` | The only peer whose `X-Forwarded-*` headers the backend takes: the address of `web` on `internal`, as a regular expression with its dots escaped (*Networks*). Any other peer keeps its own address. The `lint` job fails if it is not the `ipv4_address` of `web`. Not needed in development, where the backend reads no forwarded header |
| `LOGGING_STRUCTURED_FORMAT_CONSOLE` | not set from the IDE or `./mvnw`: plain text; `ecs`, fixed in `backend/docker-compose.yaml` | `ecs`, fixed in `docker-compose.yaml`, not in `.env` | | `backend` | Format of the backend's log on stdout. `ecs` writes one JSON object per line, with `requestId` and `incidentId` ([ADR-0030](adr/0030-structured-logs.md)), which Alloy sends to Loki in the `observability` profile; not set, Spring Boot writes plain text, easier to read in a terminal |
| `GRAFANA_ADMIN_PASSWORD` | empty | — | ✓ | `grafana` | Password of the `admin` user of Grafana, only with `--profile observability`. Empty, Grafana starts with `admin`/`admin` and asks to change it at the first sign-in |
| `GRAFANA_PORT` | `3000` | — | | `grafana` | Port of Grafana on your machine |
| `PROMETHEUS_PORT` | `9090` | — | | `prometheus` | Port of Prometheus on your machine |

The backend does not start when an evidence limit is zero or negative.

Both Compose files give PostgreSQL 256 MB of shared memory (`shm_size`) instead of Docker's 64 MB:
with a million incidents, concurrent aggregates such as the map, the dashboard and the reports
failed with `could not resize shared memory segment` (experiment 4 in the
[datasets guide](datasets.md#quality-attribute-experiments-176)).

PostgreSQL applies `POSTGRES_DB`, `POSTGRES_USER` and `POSTGRES_PASSWORD` only when it initializes
an empty volume. To change them later, reset the database (see *Reset*).

The backend image has no Docker Compose support: inside the container it gets the database
connection from `SPRING_DATASOURCE_URL`, `SPRING_DATASOURCE_USERNAME` and
`SPRING_DATASOURCE_PASSWORD`, which both Compose files build from the variables above.

## 🌍 Build the Base Map

The maps use our own OpenStreetMap vector tiles of the province of Málaga, not a tile provider
([ADR-0016](adr/0016-self-hosted-osm-base-map.md)). They are never committed: the `tiles-builder`
service builds them as a one-off admin process (Twelve-Factor XII).

In the deployment, from the repository root:

```bash
docker compose --profile tiles run --rm tiles-builder
```

It writes the files into the `tiles` volume, and nginx serves them at `<TILES_BASE_URL>/`
at once, with no restart. Until it has run once, the web app works without its base map.

In development, from `backend/`, with Docker running:

```bash
docker compose --profile tiles run --rm tiles-builder
```

It writes these files to `frontend/apps/web/public/tiles/`, a folder that Git ignores, and the web
development server (`pnpm dev:web`) serves them at `http://localhost:5173/tiles/`:

- `malaga.pmtiles`: the vector tiles, zoom 0 to 14, in the OpenMapTiles schema.
- `style.json`: the map style (OSM Bright), with its sprites and `fonts/`. A map loads it from
  `http://localhost:5173/tiles/style.json`; it references no external host and needs no key.
  The web map loads it from the same origin by default (`/tiles/style.json`); set
  `VITE_MAP_STYLE_URL` in `frontend/apps/web/.env` only to load it from elsewhere.

How it behaves, with either file:

- The first run downloads about 1.5 GB (the Andalucía extract from Geofabrik, water polygons and
  Natural Earth) into the `tiles-sources` volume. Later runs download only what changed, so run it
  again whenever you want newer OpenStreetMap data.
- The new tiles replace the old ones only if the build succeeds, `pmtiles verify` accepts the file
  and it is not suspiciously small. Otherwise the previous files stay as they were and the command
  exits with an error; the last `tiles-builder: ERROR` line of the log says which step failed.
- `TILES_BASE_URL` is the address written into `style.json`. A phone cannot reach `localhost`: to
  load the map on a phone, set the address of your machine in the local network (in development,
  also start the web app with `pnpm dev:web --host`) and run the builder again.
- Every version is pinned in `tiles/Dockerfile` (Planetiler, the style, the fonts and the images).
  To update one, change its version and its checksum together.
- `docker volume rm <project>_tiles-sources` frees the downloaded sources. The next run downloads
  them again.

## 🔑 Create the First Administrator

Sign-up only creates citizens, and staff accounts are created by an administrator, so a database
without the `dev` or `demo` dataset has no account that can manage the others. A one-off admin
process (#126, Twelve-Factor XII) creates the first administrator with the same image and
configuration as the backend. The rules it follows are in the
[security guide](security.md#-first-administrator).

1. Set `BOOTSTRAP_ADMIN_NAME`, `BOOTSTRAP_ADMIN_EMAIL` and `BOOTSTRAP_ADMIN_PASSWORD` in `.env`,
   or in the environment of the shell. The values follow the rules of sign-up: the password needs
   8 characters or more. Leave `$` and `\` out of it: Compose reads `$` in `.env` as the start of a
   variable and the IDE reads `\` as an escape, so the account would get a password you did not
   type.
2. With Docker running, in the deployment, from the repository root:

   ```bash
   docker compose --profile admin run --rm bootstrap-admin
   ```

   `bootstrap-admin` is the backend image with the same settings, as a one-off service: it runs the
   image that the last `docker compose up -d --build` built (one tag, `urbanpulse-deploy-backend`),
   it works with the backend running, and it is the only service that receives the
   `BOOTSTRAP_ADMIN_*` variables. In development, from `backend/`:

   ```bash
   docker compose --profile app run --rm backend --spring.profiles.include=bootstrap-admin
   ```

3. Sign in on the web with that email and password. A staff account needs its second factor, so
   the first sign-in shows a QR code to scan with an authenticator app and asks for a code
   ([security guide](security.md#-second-factor)).

> [!IMPORTANT]
> Then empty `BOOTSTRAP_ADMIN_PASSWORD` in `.env`, so the password does not stay on the disk of the
> server. In the deployment no running container holds it: only `bootstrap-admin` receives it, and
> `--rm` removes that container when it ends. In development, the `app` profile still passes it to
> the backend container; recreate it with `docker compose --profile app up -d` after emptying it.

How it behaves (what it checks, and why, is in the [security guide](security.md#-first-administrator)):

- No web server and no scheduled job start. Flyway applies the pending migrations, the account is
  created and the process ends with exit code `0`. The log says whether it created the account or
  found an enabled administrator; when it fails, the log says why.
- Running it again is safe, also with the password already emptied. Further staff accounts are
  created by that administrator (#40).
- Run it once at a time: two runs at the same moment with different emails could create two
  administrators.
- If the administrator forgot the password (there is no recovery by email), disable the account in
  the database (`UPDATE users SET enabled = false WHERE email = '...'`) and run the process again
  with another email: the old one stays with the disabled account and cannot be used again.
- `--spring.profiles.include` adds `bootstrap-admin` to `SPRING_PROFILES_ACTIVE`, so a database that
  loaded a dataset keeps its data profile and Flyway still validates it
  ([datasets](datasets.md)). `--spring.profiles.active` would replace it. `bootstrap-admin` is not
  a data profile: it loads no data and goes with any of them.
- From the IDE, add `bootstrap-admin` to the **Active profiles** of the run configuration, next to
  the data profile of your database if it has one. From the terminal, that option sets every
  active profile, so list the data profile too:
  `./mvnw spring-boot:run "-Dspring-boot.run.profiles=bootstrap-admin"` on an empty database,
  `"-Dspring-boot.run.profiles=dev,bootstrap-admin"` on one that loaded `dev`.

## 📷 Generate the Missing Thumbnails

Each JPEG or PNG photo gets a small version of at most 256 px when it is uploaded, which the
thumbnails of *My reports* download instead of the whole photo (#423). The photos uploaded before
that, and a photo whose thumbnail could not be stored when it was uploaded, have none: the API
answers the whole photo for them. A one-off admin process (Twelve-Factor XII) generates the missing
ones with the same image, configuration and evidence volume as the backend. With
`STORAGE_PROVIDER=cloudinary` it reaches Cloudinary through `egress-proxy`, from its own fixed address
(*Networks*).

Run it once after deploying the version that adds the thumbnails, with Docker running, from the
repository root:

```bash
docker compose --profile admin run --rm generate-thumbnails
```

In development, from `backend/`:

```bash
docker compose --profile app run --rm backend --spring.profiles.include=generate-thumbnails
```

How it behaves:

- No web server and no scheduled job start, so the address and weather workers only run in the
  backend. Flyway applies the pending migrations, the process walks the JPEG and PNG photos without
  a thumbnail, stores each thumbnail in the evidence storage, and ends. The log ends
  with how many thumbnails it generated, skipped and failed.
- It works with the backend running, and running it again is safe: a photo that already has a
  thumbnail is never visited, and two runs at the same time keep one thumbnail per photo.
- *Skipped* is a photo that cannot have a thumbnail (an image over 25 megapixels, or one it cannot
  read); the API keeps answering the whole photo for it. WebP photos are never visited.
- *Failed* is a photo whose file could not be read, or whose thumbnail could not be stored. The
  process then ends with exit code `1` once every other photo is done; run it again after fixing
  the cause. The `dev` and `perf` datasets hold photos without a file behind them, so on those
  databases every one of them fails.
- `--spring.profiles.include` keeps the data profile of the database, as with
  [the first administrator](#-create-the-first-administrator). `generate-thumbnails` is not a data
  profile.

The thumbnails live in the `evidence_data` volume with the photos, so [backing up the photos](#-back-up-and-restore)
also backs them up.

## 📤 Move the Photos to Cloudinary

The photos live where `STORAGE_PROVIDER` says: `local`, the `evidence_data` volume, or
`cloudinary` ([ADR-0027](adr/0027-evidence-in-an-external-image-service.md)). Either way the
backend checks the permission and sends the bytes itself; no Cloudinary URL reaches a client, and
the API and the apps do not change. Each file keeps its key in every storage, so moving the photos
is a copy, never a change in the database.

> [!WARNING]
> While the account is Cloudinary Free, the photos are stored in the US under the terms of a free
> plan: upload only test photos, never a real citizen's. The plan has 25 credits a month, and every
> stored and every viewed photo spends them: no load test and no automated test runs against it.
> Check the usage in the Cloudinary console before each demo.

Set up the account once: in `.env`, fill `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` and
`CLOUDINARY_API_SECRET`, from *Settings → API Keys* of the console. The account holds only
UrbanPulse and has multi-factor sign-in.

### Copy the Photos

The `copy-evidence` one-off process (Twelve-Factor XII) copies every photo and thumbnail the
database references from one storage to another, with the backend running:

```bash
docker compose --profile admin run --rm copy-evidence --from=local --to=cloudinary
```

- It lists the target once and skips every key it already has, so running it again, or after it
  was cut halfway, copies only what is left. A second run over a finished copy copies nothing.
- It reads each copied file back from the target and compares its SHA-256 with the file read from
  the source, which for a photo it compared with its row first. A copy
  that does not match, or that cannot be read back, is deleted from the target and named as
  failed, so the next run copies it again instead of counting it as already there. If it cannot
  delete it either, the log says so: delete it by hand before the next run.
- A row whose key no storage generates, such as one of the `perf` dataset, is named as failed and
  the copy goes on.
- The log ends with how many files it copied, how many were already there, and how many are
  missing in the source or failed, each one named by its key and its attachment. A file it cannot
  copy stays where it was and the copy goes on with the rest; the process then ends with exit code
  `1`. Run it again after fixing the cause: a file refused by Cloudinary, such as a photo over 25
  megapixels uploaded before the backend refused them, is named again on every run until the team
  decides what to do with it.
- It reaches Cloudinary through `egress-proxy`, from the address it shares with `clean-evidence`:
  run one of the two at a time.

### Switch the Storage

1. Run the copy until its log names no file, or the team has decided about each one it names.
2. Set `STORAGE_PROVIDER=cloudinary` in `.env` and recreate the backend: `docker compose up -d backend`.
3. Upload a test photo from the app and see it in the web.
4. Run the copy once more: it copies the photos uploaded to the volume between step 1 and step 2.

To go back, copy the other way, `--from=cloudinary --to=local`, then set `STORAGE_PROVIDER=local`
and recreate the backend. The same copy to `local` is the backup of the Cloudinary photos (see
*Back Up and Restore*), and the move to another provider later.

If Cloudinary is down, slow or limiting the calls, reports are still created; a photo upload or
download answers `503` `STORAGE_UNAVAILABLE` and the app asks to try again. `/actuator/health` does
not depend on it, so the backend is never restarted for it.

### Clean the Files Without a Row

A photo is stored before its row is written, so a backend that dies between both steps leaves a
file no row references. `clean-evidence` lists the files of a storage that no row references, as a
photo or as a thumbnail, and that are older than an hour:

```bash
docker compose --profile admin run --rm clean-evidence --storage=cloudinary
docker compose --profile admin run --rm clean-evidence --storage=cloudinary --delete
```

Without `--delete` it only lists them. With it, it deletes them, unless there are more than
`--max-deletions` (100 by default): then it deletes none and ends with an error, since that many
usually means the database is not the one of that storage. For the same reason it deletes none
when the database references no file of that storage. Each environment keeps its photos in its own
folder of the account (`CLOUDINARY_PREFIX`), so a cleanup run from development, whose folder is
`urbanpulse/development`, never lists the photos of the demo. A file younger than an hour is never
listed, because its upload may still be writing its row.

In development, from `backend/`, the same processes run with
`docker compose --profile app run --rm backend --spring.profiles.include=copy-evidence --from=local --to=cloudinary`,
and `clean-evidence` likewise.

## 🆘 Reset the Second Factor of the Last Administrator

An administrator who lost their phone, or whose code step is locked after too many consecutive
wrong codes (`MFA_LOCKED`, #435), gets their second factor reset by another administrator, on the
*Users* screen. When no other enabled administrator exists, the maintainer resets it in the
database, as [ADR-0021](adr/0021-multi-factor-authentication.md) asks: one transaction that clears
the secret and the count of wrong codes, ends the open sign-ins and sessions of the account, and
records who did it and why in the audit trail. With the deployment running, from the repository
root:

```bash
docker compose exec -T postgres psql -U urbanpulse -d urbanpulse -v ON_ERROR_STOP=1   -v email='admin@example.com' -v reason='Lost phone; reset by <maintainer> on <date>' <<'SQL'
BEGIN;
SELECT id AS uid FROM users WHERE email = :'email' AND role = 'ADMINISTRATOR' \gset
UPDATE users SET mfa_secret = NULL, mfa_last_time_step = NULL, mfa_failed_codes = 0 WHERE id = :'uid';
UPDATE mfa_challenges SET spent_at = now() WHERE user_id = :'uid' AND spent_at IS NULL;
UPDATE refresh_token SET revoked_at = COALESCE(revoked_at, now()), expires_at = now()
  WHERE user_id = :'uid' AND expires_at > now();
INSERT INTO audit_log (actor_id, instant, action, target_id, target_type, details)
  VALUES (:'uid', now(), 'RESET_MFA', :'uid', 'USER',
          jsonb_build_object('before', '{}'::jsonb,
                             'after', jsonb_build_object('reason', :'reason', 'origin', 'EMERGENCY')));
COMMIT;
SQL
```

- Use the user and database of your `.env` (`POSTGRES_USER`, `POSTGRES_DB`).
- If the email is not an administrator, `\gset` sets nothing and the script stops before any change.
- The entry has the administrator as its own actor, because `actor_id` must be an account and the
  maintainer has none; `"origin": "EMERGENCY"` and the reason, with the maintainer's name, say who
  did it. Write no other personal data in the reason: the entry can never be deleted.
- The administrator enrols again on the next sign-in. Do it soon: until then, whoever knows the
  password could enrol their own phone (trust on first use, in the
  [security guide](security.md#-second-factor)).

## 📱 Reach the API from a Phone

**With the deployment Compose**, a phone in the same network reaches everything through nginx, at
`http://<this machine>:<HTTP_PORT>`: the API at `/api/v1` and the base map at `/tiles/`. Build the
base map with that address in `TILES_BASE_URL`, and allow the port on private networks if the
Windows firewall asks. The values of `frontend/apps/mobile/.env` for each case are in *Which `.env`
each way of running reads* in the [development guide](development.md).

**With the development Compose**, the ports are published on `127.0.0.1` on purpose ([ADR-0011](adr/0011-deployment-12factor.md)):
the database and the API are not open to your local network. So the backend in Docker answers:

- the web app and `curl` on your machine, at `http://localhost:8080`;
- the Android emulator, at `http://10.0.2.2:8080`.

A physical phone cannot reach it. To try the mobile app on a phone, stop the `backend` container
and run the backend from the IDE or the terminal, which listens on every interface (see the
[development guide](development.md)). The database can stay in Docker. Set the address of your
machine in the local network in `frontend/apps/mobile/.env`, and allow Java on private networks if
the Windows firewall asks.

## 💾 Volumes

Each volume name starts with its Compose project: `urbanpulse` for the development file,
`urbanpulse-deploy` for the deployment one.

| Volume | Mounted in | Holds | Deleted by |
| --- | --- | --- | --- |
| `<project>_postgres-data` | `postgres`, `/var/lib/postgresql` | Every table: users, incidents, history | `docker compose down -v` |
| `<project>_evidence_data` | `backend`, `copy-evidence`, `clean-evidence`, `generate-thumbnails`, `/app/storage` | Evidence files of the `local` storage ([ADR-0027](adr/0027-evidence-in-an-external-image-service.md)); with `cloudinary`, only the photos the copy left behind | `docker compose down -v` |
| `<project>_tiles-sources` | `tiles-builder`, `/data/sources` | OpenStreetMap downloads for the base map | `docker compose down -v` |
| `urbanpulse-deploy_tiles` | `tiles-builder`, `/tiles`, and `web`, `/srv/tiles` (read-only) | The base map nginx serves. Deployment only | `docker compose down -v` |
| `urbanpulse_prometheus-data` | `prometheus`, `/prometheus` | The load test results and the backend's metrics. Development only | `docker compose --profile observability down -v` |
| `urbanpulse_grafana-data` | `grafana`, `/var/lib/grafana` | Grafana's own database; the dashboards come from `backend/observability/`. Development only | `docker compose --profile observability down -v` |
| `urbanpulse_loki-data` | `loki`, `/loki` | The backend's logs of the last 7 days. Development only | `docker compose --profile observability down -v` |

In development the base map is not in a volume: the builder writes it to
`frontend/apps/web/public/tiles/` (see *Build the Base Map*).

The backend and nginx keep nothing on the container's own filesystem: removing or rebuilding a
container loses no data. `docker compose restart`, and `down` followed by `up`, keep every volume.

## 💽 Back Up and Restore

The data that cannot be rebuilt is the database and the evidence files; the base map is built again
with `tiles-builder`. The evidence files are named by the database, so back up both at the same
moment and restore them together. Run these commands from the repository root, against the
deployment file.

> [!WARNING]
> On Windows, run them in PowerShell, not in Git Bash: Git Bash rewrites paths such as `/tmp/...`
> before Docker sees them.

### Back up

```bash
docker compose exec postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -N tiger -N tiger_data -N topology -f /tmp/urbanpulse.dump'
docker compose cp postgres:/tmp/urbanpulse.dump ./urbanpulse.dump
docker compose exec postgres rm /tmp/urbanpulse.dump
docker compose cp backend:/app/storage ./evidence
```

This gives `urbanpulse.dump` and an `evidence/` folder, which must not exist before. Keep them off
this machine. With `STORAGE_PROVIDER=cloudinary`, first copy the photos to the volume with
`docker compose --profile admin run --rm copy-evidence --from=cloudinary --to=local` (see *Move
the Photos to Cloudinary*), then run the commands above; to restore them, copy them back with
`--from=local --to=cloudinary` after the restore. The `tiger`
and `topology` schemas are left out because the PostGIS image creates them in every new database.

### Restore

On empty volumes, for example on a new machine or after `docker compose down -v`.

> [!IMPORTANT]
> The backend must not start before the database is restored: on an empty database it would apply
> the migrations itself, and the restore would then conflict with them.

```bash
docker compose up -d --wait postgres
docker compose cp ./urbanpulse.dump postgres:/tmp/urbanpulse.dump
docker compose exec postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner /tmp/urbanpulse.dump && rm /tmp/urbanpulse.dump'
docker compose up -d
docker compose cp ./evidence/. backend:/app/storage
docker compose exec -u root backend chown -R urbanpulse:urbanpulse /app/storage
```

The last command gives the files back to the user of the backend, because `docker compose cp`
writes them as root. Sign in and open an incident with photos to check the restore.

## 🧹 Reset

`docker compose down` stops the containers and keeps the volumes. `-v` also deletes the volumes of
that Compose file, so the next start begins with an empty database.

> [!CAUTION]
> In the deployment, `docker compose down -v` deletes the database, every photo and the base map of
> that machine, with no undo. Back up first (*Back Up and Restore*).

- **In the deployment,** from the repository root, `docker compose down -v`; then build the base map
  again.
- **In development,** from `backend/`, `docker compose --profile app down -v`. `--profile app` also
  removes the backend container, if you started it. It deletes the database, the evidence and the
  base map downloads, but not the map files already built in `frontend/apps/web/public/tiles/`.

Reset the database when:

- you change `POSTGRES_DB`, `POSTGRES_USER` or `POSTGRES_PASSWORD`;
- you want to leave a data profile, or switch from one to another ([datasets](datasets.md));
- you edit a migration that only exists on your branch ([database guide](database.md)).

To delete only the database and keep the rest, stop the containers with `docker compose down`
(`docker compose --profile app down` in development) and remove its volume:
`docker volume rm urbanpulse-deploy_postgres-data` in the deployment, or
`docker volume rm urbanpulse_postgres-data` in development.

## 🔄 Update and Roll Back

- To run new code, pull it and start again with `--build`. In the deployment, from the repository
  root: `git pull`, then `docker compose up -d --build`. Compose recreates only the containers whose
  image changed, and Flyway applies the new migrations when the backend starts
  ([database guide](database.md)). Back up first (*Back Up and Restore*) when the update brings
  migrations.
- Going back to an older `web` image is always safe: nginx has no migrations and keeps no data.
- Read the *Upgrade step* lines of the [CHANGELOG](../CHANGELOG.md) for every version you pass.
  Your `.env` keeps its old values: a new default in `.env.example` does not reach it.

> [!WARNING]
> Updating to the first version after v0.3.0: add `AUDITOR` to `MFA_REQUIRED_ROLES` in your `.env`
> (for example `MUNICIPAL_OPERATOR,TECHNICIAN,ADMINISTRATOR,ANALYST,AUDITOR`). A list copied from an
> older `.env.example` leaves it out, and the auditor then signs in without the second factor. The
> backend warns at start while a staff role is missing.

> [!IMPORTANT]
> Going back to an older backend image does not undo its migrations: the database keeps the newer
> schema, and an older backend may not start on it. Locally, reset the database; anywhere else, roll
> forward with a new migration, or restore the backup taken before the update.

> [!WARNING]
> Before you roll back to v0.3.0 or older, change the role of every auditor: those versions cannot
> read the role `AUDITOR`.

## 🛟 Restarts and Logs

- Every service has `restart: unless-stopped`: when a process ends, Docker starts it again, also
  after the machine reboots. A container you stop yourself stays stopped.
- `restart` only acts when the process ends. A process that hangs without dying has to be restarted
  by hand.
- Docker keeps at most three log files of 10 MB per container, so the logs cannot fill the disk.
  `docker compose logs --tail=100 <service>` reads them.
- The backend writes one JSON object per line ([ADR-0030](adr/0030-structured-logs.md)), with
  `requestId`, the `traceId` of an error answer, and `incidentId` on the requests under
  `/incidents/{incidentId}` and in the jobs that enrich one incident.
  `docker compose logs backend | grep <traceId>` finds the lines of one request. Passwords, tokens,
  emails, names, addresses and coordinates are never written.
- `docker compose stop` sends each process its stop signal and waits: 30 s for the backend, which
  lets the requests in progress finish, 10 s for the others. Its log ends with `Graceful shutdown
  complete`.

## 🔁 One Backend Replica

The deployment runs one backend container, and it must stay one ([ADR-0011](adr/0011-deployment-12factor.md)):

- the sign-up and sign-in limits (`AttemptLimiter`) count in the memory of the process. With two
  replicas each one would allow the full limit, so an attacker would get twice the attempts
  ([security guide](security.md#rate-limits));
- the daily clean-up of refresh tokens would run once per replica.

A second replica needs those counters in a shared store, which is one of the triggers of
[ADR-0022](adr/0022-redis-from-measurements.md) for Redis. A restart of the backend resets the
counters.

## 🚨 If nginx Goes Down

nginx is the single entry point, so if it stops, the web app, the API and the base map stop for
everyone. **No data is lost:** nginx keeps no state, and the backend and the database keep running.
The team accepts this risk for now (#159): on one machine a second nginx would add nothing, because
if the machine falls, both fall.

1. `docker compose ps`, to see which containers are alive.
2. `docker compose logs --tail=100 web`, to read why it fell.
3. `docker compose restart web`.
4. If the new version is what is broken, deploy the previous image (see *Update and Roll Back*). It
   is safe, because nginx has no migrations.

> [!CAUTION]
> **Do not publish the port of the backend as a shortcut:** it would be exposed without the limits
> of nginx, and anyone who reached it could forge the client address it trusts behind nginx.

## 👥 Shared Limits

The sign-up and sign-in limits, of the backend and of nginx, count per client address. nginx passes
the real address to the backend (`SERVER_FORWARD_HEADERS_STRATEGY`, see *Configuration*), so each
client gets its own limits, except when several clients arrive with one address: on Docker Desktop,
over IPv6, or behind a shared network such as a university wifi. Why each case happens is in
*Rate limits* in the [security guide](security.md#rate-limits).

What to do about it:

- Run the deployment on a Linux machine, not Docker Desktop, when several devices must sign in.
- Give the clients the IPv4 address of the server.
- For a demo, create the users beforehand with the `demo` dataset ([demo script](demo.md)) instead
  of signing them up during the demo.

## 🧩 Services of the Development File

This section and the next are about `backend/docker-compose.yaml`, the file of development. Its
Compose project is always called `urbanpulse`, so the volumes
keep their names if the folder moves. The deployment file is the project `urbanpulse-deploy`, so
the two never share a container or a volume on the same machine.

| Service | Image | Profile | Port on your machine | Purpose |
| --- | --- | --- | --- | --- |
| `postgres` | `postgis/postgis` | — | `127.0.0.1:5432` (`POSTGRES_PORT`) | PostgreSQL with PostGIS ([ADR-0001](adr/0001-database.md), [ADR-0003](adr/0003-geospatial-data-management.md)) |
| `backend` | built from `backend/Dockerfile` | `app` | `127.0.0.1:8080` (`BACKEND_PORT`) | The Spring Boot API |
| `tiles-builder` | built from `tiles/Dockerfile` | `tiles` | — | One-off process that builds the base map (see *Build the Base Map*) |
| `prometheus` | `prom/prometheus` | `observability` | `127.0.0.1:9090` (`PROMETHEUS_PORT`) | Stores the k6 results (remote write) and the backend's metrics (`/actuator/prometheus`) of the load tests ([ADR-0023](adr/0023-load-test-observability.md)), and computes the SLIs with the recording rules of `backend/observability/sli-rules.yml` (#366) |
| `grafana` | `grafana/grafana` | `observability` | `127.0.0.1:3000` (`GRAFANA_PORT`) | The dashboards of the load tests, of the SLIs and of the logs, provisioned from `backend/observability/` |
| `loki` | `grafana/loki` | `observability` | — | Stores the backend's structured logs for 7 days ([ADR-0030](adr/0030-structured-logs.md)) |
| `alloy` | `grafana/alloy` | `observability` | — | Sends the stdout of the `backend` container to Loki. It reads the Docker socket, so it only runs on a developer's machine |

A profile keeps a service out of a plain `docker compose up`:

- Without a profile, only `postgres` starts. This is what Spring Boot does when the backend runs
  from the IDE or `./mvnw`: it starts this file and gets only the database.
- `--profile app` adds the backend.
- `--profile tiles` is only for `docker compose run`: the base map builder runs once and exits.
- `--profile observability` adds Prometheus, Grafana, Loki and Alloy, for the load tests and the
  logs: with `--profile app` as well, so they have a backend to read. How to run the tests with
  them is in [`backend/load-tests/practice`](../backend/load-tests/practice/README.md). The
  deployment file does not have them.

Every port is published on `127.0.0.1`, so only your machine reaches them. A physical phone cannot;
see *Reach the API from a Phone*.

## 🚀 Run the Backend in Docker

Use it to check that the backend works outside your IDE, or when you work on the clients and only
need the API. You do not need Java or Maven: the image compiles the jar. From `backend/`, with
`.env` created:

```bash
docker compose --profile app up --build
```

This starts the database and the backend. Check that the API is up:

Linux or macOS:

```bash
curl http://localhost:8080/actuator/health
```

Windows PowerShell (`curl.exe`, because in Windows PowerShell `curl` is an alias of
`Invoke-WebRequest`):

```powershell
curl.exe http://localhost:8080/actuator/health
```

- `--build` rebuilds the image with your current code. Without it, Compose reuses the last image it
  built. The first build takes a few minutes because it downloads Maven and the dependencies; later
  builds reuse them.
- Do not run the backend from the IDE and in Docker at the same time: both use port 8080.
- With `-d` (in the background), follow the logs with `docker compose logs -f backend`. The backend
  writes its logs to stdout, one JSON object per line; there are no log files in the container. To
  search them, add `--profile observability` and open the *UrbanPulse logs (Loki)* dashboard in
  Grafana.
- Stop everything with `Ctrl+C`, or with `docker compose --profile app down` if you started it with
  `-d`. The data stays in the volumes.

The image runs as an unprivileged user and stops cleanly on `SIGTERM`; the `build` CI job checks
both ([CI guide](ci.md#build--one-artifact-per-commit-and-smoke-test)).

### Build cache

The image downloads and its layers stay in Docker's build cache, which grows with every build that
changes something. `docker system df` shows its size (the *Build Cache* line). To free the space,
run `docker builder prune`: it does not touch images, containers or volumes, but the next build
takes as long as the first one.
