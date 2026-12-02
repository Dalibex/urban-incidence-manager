# Quality-attribute and observability practice

Load tests with [k6](https://grafana.com/docs/k6/latest/) for the four experiments of the course
practice, with their results seen in Grafana next to the backend's own metrics (Micrometer). The
measurements and their analysis are in [RESULTS.md](RESULTS.md).

| Experiment | Script | Question |
| --- | --- | --- |
| 1 | `exp1-operations.js` | Which operations are slowest? Each one alone, 10 VUs, one minute |
| 2 | `exp2-capacity.js` | What is the capacity? `ramping-vus` 10→100, `ramping-arrival-rate` and `constant-arrival-rate` |
| 3 | `exp3-spike.js` | What happens in an urban emergency? A spike of reports, with and without users on the map |
| 4 | `exp4-volume.js` | How does the volume of data change the queries? 1,000 to 1,000,000 incidents |

`lib.js` holds what they share: one sign-in per role in `setup()` (only failed sign-ins count
towards the backend's limit), the perf users and a position inside Málaga for every report.

## Stack

From `backend/`, with `.env` created from `.env.example` (set `GRAFANA_ADMIN_PASSWORD`,
`SPRING_PROFILES_ACTIVE=perf`, `WEATHER_ENRICHMENT_ENABLED=false`,
`ADDRESS_ENRICHMENT_ENABLED=false` and an empty `MFA_REQUIRED_ROLES=`, because the scripts sign
staff in without the code of the second factor):

```bash
docker compose -p qaobs --profile app --profile observability up -d --build
```

| Service | Address | What it does |
| --- | --- | --- |
| `backend` | `http://localhost:8080` (`BACKEND_PORT`) | The API on the `perf` dataset; `/actuator/prometheus` gives its Micrometer metrics |
| `prometheus` | `http://localhost:9090` | Scrapes the backend every 5 s, receives the k6 results by remote write and computes the SLIs (`observability/sli-rules.yml`) |
| `grafana` | `http://localhost:3000` | Four provisioned dashboards: *k6 load tests*, *UrbanPulse SLIs*, *UrbanPulse backend (Micrometer)* and *UrbanPulse logs (Loki)* |
| `loki` | — | Keeps the backend's structured logs for 7 days ([ADR-0030](../../../docs/adr/0030-structured-logs.md)) |
| `alloy` | — | Sends the stdout of the `backend` container to Loki |

Every port is published on `127.0.0.1` only. Nothing of the profile starts with a plain `up`, and
the deployment Compose at the repository root does not include it. `run.sh` and `lib.js` read
`BACKEND_PORT` from `.env`, so a different port only needs changing there.

`-p qaobs` keeps this stack apart from the development one: its volumes are `qaobs_postgres-data`,
`qaobs_prometheus-data`, `qaobs_grafana-data` and `qaobs_loki-data` instead of the `urbanpulse_*`
of the [deployment guide](../../../docs/deployment.md), so `run.sh` can reset the database between
repetitions without touching the development data. Remove them with
`docker compose -p qaobs --profile app --profile observability down -v`.

## Reading the SLIs

The *UrbanPulse SLIs* dashboard shows the SLIs of
[DD-004](../../../docs/design/DD-004-observability-and-slis.md) per service. Prometheus computes them
with the recording rules of `observability/sli-rules.yml`, provisioned with the stack like the
dashboards, so a restart brings them back with no manual step. Each one is named as the design
document names it, so a query in Prometheus uses the same name:

| SLI | Panel | How to read it |
| --- | --- | --- |
| `sli_service_availability` | *Availability* | Share of the time the service answered its scrape. 0 while it is down |
| `sli_http_latency_p50`, `_p95`, `_p99` | *Latency p50/p95/p99* | Per operation (method and URI): the typical request, and the tail that a slow service shows first |
| `sli_http_error_ratio` | *Error ratio (5xx)* | Share of the requests answered `5xx`. A `4xx` is not an error of the service; the `429` of the rate limits have their own panel |
| `sli_http_throughput` | *Throughput* | Requests per second answered without a `5xx`; next to it, the incidents created per second |
| `sli_dependency_latency_p95`, `sli_dependency_error_ratio` | *Calls to other services* | The calls of one service to another. No data in the monolith, which calls none |
| `sli_db_query_latency_p50`, `_p95` | *Repository calls* | Per repository method: whether a slow operation is slow in the database |
| `sli_db_connections_pending` | *Requests waiting for a connection* | Above 0 for long, the connection pool is the bottleneck, as in experiment 2 |

- The *Service* and *Operation (URI)* variables at the top filter every panel.
- Every panel uses a 1-minute window, so the effect of a load change shows within a minute, except
  *Availability over the time range*, which averages the whole range chosen at the top. The
  *k6 virtual users* panel shows the load of the run in progress next to the SLIs.
- A zero is measured, and *No data* means there is nothing to measure:
  - An operation with no requests in the last minute has no latency and no error ratio, since a
    percentile or a share of nothing does not exist. Its throughput reads 0 req/s, and the requests
    waiting for a connection read 0: both are the real value while the service is up. An operation
    not called since the service started has no throughput yet, since Micrometer counts it from its
    first request.
  - A service that is not scraped has *No data* in every SLI but the availability, which reads 0.
- The numbers of a run are reported from k6, as DD-004 says. The dashboard explains them per
  service, and shows what k6 cannot see, such as the database.
- The age of the context data and the audit outbox are SLIs of the services that do not exist yet
  (Planned: #349, #357).

## Running the experiments

`run.sh` runs each configuration three times, resets the database to the same `perf` rows before
every repetition that creates incidents, and warms the backend up for 30 s before measuring. When
it recreates the backend it starts it with `WEATHER_ENRICHMENT_ENABLED=false` and
`ADDRESS_ENRICHMENT_ENABLED=false`, and `exp2-constant`, which does not recreate it, relies on the
same values in `.env`, so the reports of a load test never call the real Open-Meteo
([ADR-0018](../../../docs/adr/0018-weather-and-traffic-providers.md)) or the public Nominatim
([ADR-0002](../../../docs/adr/0002-open-street-map.md)):

```bash
./run.sh exp1
./run.sh exp2
./run.sh exp2-constant 300
./run.sh exp3
./run.sh exp4 1000      # and 10000, 100000, 1000000
```

Each run is tagged `testid=<run>` in Prometheus (choose it in the *Run* variable of the k6
dashboard) and writes its k6 summary to `results/<run>.json`, which Git ignores. `python tables.py` turns the summaries
into the tables of RESULTS.md: the mean of the three runs with the lowest and highest value.

A single run by hand, with the k6 web dashboard and an HTML report instead of Grafana:

```bash
K6_WEB_DASHBOARD=true K6_WEB_DASHBOARD_EXPORT=report.html k6 run exp1-operations.js
```
