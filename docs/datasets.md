# 📊 Datasets and Measurements

The sample data UrbanPulse loads for the demo and for the measurements, the measurements taken
with it, and the open data of Málaga the backend keeps up to date.

> [!NOTE]
> **For** anyone who gives the demo or measures performance. The development dataset is in the
> [development guide](development.md#-development-dataset); how every data profile is loaded,
> reloaded and changed, in *Data Profiles* in the [database guide](database.md#-data-profiles).

| Profile | Purpose | Where |
| --- | --- | --- |
| `dev` | Try the API and the clients while developing | [Development guide](development.md#-development-dataset) |
| `demo` | Show the system working, with sample data that simulates real use | *Demo Dataset* below and the [demo script](demo.md) |
| `perf` | Measure the quality attributes on a large, repeatable volume | *Performance Dataset* below |

## 📑 Contents

- **[Demo Dataset](#-demo-dataset)**: the sample data of the demo, and how it is loaded.
- **[Performance Dataset](#-performance-dataset)**: the large dataset for the measurements: what it generates and how to check it.
- **[District and Neighbourhood Polygons](#-district-and-neighbourhood-polygons)**: the two files of the Málaga open data portal the backend keeps, with their source, licence, frequency and size.
- **[Measurements](#-measurements)**: the query plans of the indexes, the audit statistics, the load test of QA-1, the quality-attribute experiments, the metrics of the weather enrichment, the migration to numeric keys and the district lookup.

## 🎬 Demo Dataset

The `demo` Spring profile loads the sample data of the demo (#54): one user per role and sixteen
incidents in Málaga covering every status, each with a history allowed by
[ADR-0020](adr/0020-incident-lifecycle-transitions.md). Each incident has the report that opened
it, with the citizen's photos ([ADR-0029](adr/0029-citizen-reports-and-normalized-incidents.md));
the sixteenth, a second report of the pothole on Avenida de Andalucía, was merged into it by the
operator, so that incident has two reports and the merged one is `MERGED` (#336). The [demo script](demo.md) lists its users
and incidents and how to walk through them. It is separate from the development dataset: the
development data keeps the cases developers need (several citizens and technicians, an urban context
of each status, assets, notifications); the demo data is small and easy to follow in front of an
audience, and stores the weather and the address of its incidents as the workers
([ADR-0018](adr/0018-weather-and-traffic-providers.md), #375) would, so its incidents need no call
to Open-Meteo or Nominatim. Their district and neighbourhood are `PENDING`: the backend resolves
them from the official boundaries once it has loaded them, at its first start with access to the
portal (#59).

It follows the pattern of every data profile (*Data Profiles* in the
[database guide](database.md)):
`application-demo.yaml` adds `classpath:db/demo-data` to the Flyway locations,
`db/demo-data/R__demo_data.sql` is a repeatable migration, and `DemoDatasetIT` loads it on its own
PostGIS container.

- Activate it on an empty database, as *Start the Demo* in the [demo script](demo.md) explains: on
  the deployment, or in development like the `dev` profile, with `demo` instead of `dev`.
- Every demo user signs in with the password in the `DEMO_PASSWORD` environment variable (the
  `.env` at the repository root for the deployment, `backend/.env` in development). The backend
  does not start with the `demo` profile without it. Flyway passes it to the script as the `demo_password` placeholder and
  PostgreSQL hashes it with bcrypt (the `pgcrypto` extension, which the script enables), so no
  password or hash is in the repository. To change the password, reset the database and start
  again with the new value.
- Restarting keeps what was created during the demo; only a change to `R__demo_data.sql` or a
  reset inserts the demo data again.
- Each demo incident has its weather (`urban_context` `COMPLETE`, with its three observations): the
  real values of Open-Meteo for its position and the 15-minute step of its report, taken once
  from Open-Meteo's historical data, so the demo needs no call to Open-Meteo. The data is licensed
  CC BY 4.0, and wherever the weather is shown it says "Weather data by Open-Meteo.com"
  ([ADR-0018](adr/0018-weather-and-traffic-providers.md)). A report made during the demo gets its
  weather from the grid of Open-Meteo ([ADR-0028](adr/0028-weather-grid-and-malaga-open-data.md)), which
  needs internet, up to about 45 minutes after the report.
- Each demo incident with an address has it `AVAILABLE`, from `OpenStreetMap`, stored 30 seconds
  after its report; the first one has none and shows *Not available*. A report made during the
  demo gets its address from Nominatim some seconds later, which needs internet too
  ([ADR-0002](adr/0002-open-street-map.md)).

## 📈 Performance Dataset

The `perf` Spring profile loads a large dataset for the quality attribute measurements (#84), so
every team member measures against exactly the same rows instead of the ten incidents of `dev`,
where every query is fast. It is the *data* part of the measurement conditions: record the
operation, load and environment of each measurement as *Measurements* below describes.

`application-perf.yaml` adds `classpath:db/perf-data` to the Flyway locations, like the other data
profiles (*Data Profiles* in the [database guide](database.md)), but `db/perf-data/R__perf_data.sql`
does not store the rows: it generates them inside PostgreSQL with `generate_series`, so the script
stays small and the volume can change without rewriting it. `PerformanceDatasetIT` generates 400 incidents on its own PostGIS container to check
the script against the schema and the lifecycle rules; CI never loads the full volume.

### What it generates

With the default volume of 100,000 incidents:

| Table | Rows | Distribution |
| --- | --- | --- |
| `users` | 5,055 | 5,000 citizens (one per twenty incidents) and a fixed staff of 10 operators, 40 technicians, 2 administrators and 3 analysts. A few citizens report many incidents: the top tenth reports about half of them. |
| `incident` | 100,000 | Reported between November 2025 and mid-October 2026. Older incidents are mostly closed (about 59% closed, 10% rejected overall), recent ones still in progress. About 0.5% of the older incidents and 3% of the recent ones are `MERGED` into an earlier incident of the same category when there is one ([ADR-0029](adr/0029-citizen-reports-and-normalized-incidents.md)); a merge that finds no incident it could join stays `REPORTED`. Categories in realistic proportions; a quarter of the unvalidated incidents have none. |
| `report` | 100,000 | The report that opened each incident, with what its citizen sent. The reports of a merged incident belong to the one it joined, which then has several. |
| `location` | 100,000 | Clustered around twelve places of Málaga, the city centre the busiest. About 8% without address (`UNAVAILABLE`), and 5% without accuracy ("not available"). The rest have their address `AVAILABLE`, stored 30 seconds after the report, so the address worker has nothing pending. Every district and neighbourhood is `PENDING` until the backend resolves them from the official boundaries (#59), about 24 s after it loads them (*District Lookup* in *Measurements*). |
| `status_change` | about 487,000 | The history of each incident, only transitions of [ADR-0020](adr/0020-incident-lifecycle-transitions.md); 12% include an information request. Each merge writes two: `MERGED` on the merged incident, and an internal `REPORTS_MERGED` entry on the one it joined. |
| `assignment`, `comment`, `attachment`, `notification` | about 80,000, 30,000, 40,000 and 94,000 | One assignment per assigned incident, a comment on 30% of the incidents, attachment metadata on 40%, and a notification of the last change. |

Every user signs in with the password `urbanpulse-perf`, with emails such as
`perf.citizen1@example.com` (the most active citizen), `perf.operator1@example.com`,
`perf.technician1@example.com`, `perf.admin1@example.com` and `perf.analyst1@example.com`.

### Activate it

- Activate it as the `dev` profile (see *Activate it* in the [development guide](development.md)),
  with `perf` instead of `dev`, on an empty database: reset it first (*Reset* in the
  [deployment guide](deployment.md)). Never activate it together with `dev` or `demo`: each one
  empties the incident data of the others.
- Loading is a slow admin process, which is why it stays out of `dev`: the default volume took
  about 36 seconds of Flyway on a developer laptop (PostgreSQL 18 in Docker), and the whole start
  about a minute. Later starts do not load it again.
- The volume is the `PERF_INCIDENTS` environment variable (`backend/.env`, or the environment of the
  container), 100,000 when it is not set. Flyway passes it to the script as the `perf_incidents`
  placeholder. To change it, reset the database and start again with the new value.

### Determinism

The script fixes the random seed (`SELECT setseed(0.84)`) and draws every random value once per
incident, in order; public ids come from row numbers and the password hash from a fixed salt.
Two loads with the same volume give exactly the same rows on any machine. The query compares
the rows by their public ids, since the numeric keys (#369) are not part of the data. To check it (T2 of #84), run this
query after each load and compare the results:

```sql
SELECT 'incident' AS rows, count(*) AS total, md5(string_agg(i.public_id::text || i.status
    || coalesce(i.priority, '') || coalesce(c.public_id::text, '')
    || extract(epoch FROM i.reported_at) || extract(epoch FROM i.updated_at),
    ',' ORDER BY i.public_id)) AS checksum
  FROM incident i LEFT JOIN category c ON c.id = i.category_id
UNION ALL
SELECT 'status_change', count(*), md5(string_agg(s.public_id::text || s.new_status
    || u.public_id::text || extract(epoch FROM s.instant), ',' ORDER BY s.public_id))
  FROM status_change s JOIN users u ON u.id = s.actor_id
UNION ALL
SELECT 'location', count(*), md5(string_agg(i.public_id::text
    || ST_AsText(l.coordinates::geometry) || coalesce(l.address, ''), ',' ORDER BY i.public_id))
  FROM location l JOIN incident i ON i.id = l.incident_id
UNION ALL
SELECT 'users', count(*), md5(string_agg(public_id::text || email || password_hash, ','
    ORDER BY public_id))
  FROM users WHERE public_id::text LIKE 'f0000000-%'
ORDER BY 1;
```

From `backend/`, with the database running:
`docker compose exec postgres psql -U urbanpulse -d urbanpulse`, then paste the query.
`PerformanceDatasetIT` runs the same comparison on every build.

### Change the dataset

The rules of every dataset apply (*Change a dataset* in the [database guide](database.md)). On top
of them:

- When a migration changes a table the dataset fills, update `R__perf_data.sql` in the same pull
  request; `PerformanceDatasetIT` fails if it no longer fits the schema or the lifecycle rules.
- Draw new random values only as new columns of `perf_draw`, after the existing ones: a value drawn
  anywhere else, or in another order, changes every row that follows and the checksums with them.
- Apart from `${perf_incidents}`, do not write `${` in the file.

## 🧭 District and Neighbourhood Polygons

The backend keeps a copy of two files of the Málaga open data portal in PostGIS, in the tables
`boundary_file` and `boundary` (#350, [ADR-0028](adr/0028-weather-grid-and-malaga-open-data.md)).
The report looks up the district and neighbourhood of its position in them (#59); no report ever
waits for the portal, and a report made before the first load is resolved after it. Unlike the
profiles above, they are real data, the same in every environment, and no profile turns them on:
the backend downloads them by itself.

| File | Source | Polygons | Size | Properties kept |
| --- | --- | --- | --- | --- |
| Districts | Dataset *Distrito Municipal* (`sistema-de-informacion-cartografica-distrito-municipal`), resource `da_cartografiaDistritoMunicipal-4326.geojson` | 11 | 560 KB | `NUMERO` and `NOMBRE` |
| Neighbourhoods | Dataset *Barrio* (`sistema-de-informacion-cartografica-barrio`), resource `da_cartografiaBarrio-4326.geojson` | 419 | 1.8 MB | `NUMBARRIO` and `NOMBARRIO` |

Both files are under `https://datosabiertos.malaga.eu/recursos/urbanismoEInfraestructura/planimetria/callejero/`,
as GeoJSON in EPSG:4326 and UTF-8 (counted and measured on 2026-11-30; last changed by the portal on
2026-10-08).

- **Licence.** The portal labels both datasets CC BY 4.0, and the same entry links CC BY-SA 4.0. The
  backend follows the stricter of the two: the apps credit "Ayuntamiento de Málaga,
  datosabiertos.malaga.eu" where they show a district or a neighbourhood (#59), and the polygons are
  never published.
- **Frequency.** The backend checks each file at startup and then every hour, and downloads it only
  when it has no copy or its last successful check is older than `OPEN_DATA_REFRESH_INTERVAL` (7 days,
  [deployment guide](deployment.md#-configuration)). Each check is a `GET` with `If-None-Match`: a
  `304`, or the same content under a new `ETag`, changes no polygon and only records the check.
- **What changes in the copy.** The names are trimmed of the trailing spaces the portal adds, and
  every geometry is stored as a two-dimensional `MultiPolygon`: the portal mixes `Polygon` and
  `MultiPolygon` and adds a third coordinate. `ID_DISMUNI`, `ID_BARRIO` and `NOMCOMUNBAR` are not
  kept.
- **A file that is not used.** A download that fails, or a file that is not a `FeatureCollection` in
  EPSG:4326 of closed `Polygon` or `MultiPolygon` features each with its number and name, or that has
  fewer than half the polygons of the copy in use, never replaces it. The backend logs the cause as
  `The district polygons ...` or `The neighbourhood polygons ...`, and tries again an hour later.
- **Only one of the two files.** While the backend has a copy of the districts but not of the
  neighbourhoods (or the other way round), every new incident stays `PENDING`, even inside a known
  district. This is on purpose: a district that is resolved never changes, and the boundary job only
  resolves `PENDING` locations, so a district resolved without the neighbourhoods would keep its
  neighbourhood empty for ever, also after they load. Waiting for both keeps them together
  (`DistrictLookupApiIT.withOnlyTheDistrictsLoadedAReportStaysPending`).
- **A district the portal renames.** The incidents keep the name they were resolved with, because a
  resolved district never changes. `GET /districts` lists only the names of the copy in use, so the
  old name leaves the district filter of the website, and those incidents are only found by it from
  an old link or the API (`district=<old name>`), or under that name in the report by district. It
  is a known limit ([accepted risks](architecture.md#-accepted-risks)).
- **Certificate.** The portal's certificate comes from the root of the FNMT, which the JDK does not
  trust. The backend trusts it for this host alone (`backend/src/main/resources/tls/ac-raiz-fnmt-rcm.pem`,
  valid until 2030-01-01); a portal that changes its certificate authority makes every check fail with a
  certificate error in the log (`SunCertPathBuilderException`), and the copy in use stays.

To see the copy in use:

```sql
SELECT f.kind, count(b.id) AS polygons, f.etag, f.last_modified, f.loaded_at, f.checked_at
FROM boundary_file f LEFT JOIN boundary b ON b.boundary_file_id = f.id
GROUP BY f.id ORDER BY f.kind;
```

## 📏 Measurements

Results of the quality attribute measurements. A number without its conditions cannot be compared
or repeated, so every measurement records:

| Field | Example |
| --- | --- |
| Operation | `GET /incidents?page=0&size=20` as an operator |
| Data | Profile and volume |
| Load | Concurrent users or requests per second, and duration |
| Environment | Machine, Docker resources, versions of the backend and the database |
| Result | Percentiles (p50, p95, p99), never only the average |
| Date and commit | When and on which commit it was measured |

Three kinds are recorded below: the query plans that justify each index, the load test of QA-1, and
the quality-attribute experiments. Then come the metrics that will measure the weather enrichment,
which has no measurement yet, the time V25 takes to change the keys of a large database, and the
cost of looking up the district of an incident.

### Query plans of the indexes

Each index of the [database guide](database.md#-indexes) that serves a query has its measurement
here: the query, its plan and time before and after the index, and what the measurement decided.

#### Main Queries

`V10__incidents_index_main_queries.sql` (#132) adds one index for each main query of the incidents
module. The queries are the SQL Hibernate generates for the listing, the count of its page, the
detail and the history (`IncidentQueryService`), captured with `spring.jpa.show-sql`.

| Query | Index | Before | After |
| --- | --- | --- | --- |
| *My reports*: a citizen's page of 20, newest first | `ix_incident_reporter_reported_at` | 17.6 ms, seq scan of `incident` | 0.5 ms, index scan |
| *My reports*: its count | `ix_incident_reporter_reported_at` | 21.1 ms, seq scan | 1.6 ms, index-only scan |
| Operator inbox, every status, page of 20 | `ix_incident_reported_at` | 111.3 ms, seq scans of `incident` and `location` and a sort | 0.5 ms, index scan |
| Operator inbox, one status, page of 20 | `ix_incident_status_reported_at` | 15.5 ms, seq scan | 0.4 ms, index scan |
| Operator inbox, one status, count | `ix_incident_status_reported_at` | 18.1 ms, seq scan | 1.5 ms, index-only scan |
| Technician list, page of 20 | `ix_assignment_active_technician` (and `ix_incident_reported_at`) | 20.7 ms, seq scans of `incident` and `assignment` | 8.1 ms, index scans |
| Technician list, count | `ix_assignment_active_technician` | 11.0 ms, seq scan of `assignment` | 8.0 ms, index-only scan |
| Technician detail of one incident | `ix_assignment_active_technician` | 5.1 ms, seq scan of `assignment` | 0.1 ms, index-only scan |
| History of one incident | `ix_status_change_incident_id` | 25.3 ms, seq scan of `status_change` | 0.1 ms, bitmap index scan |

`V12__incidents_index_assignment_incident.sql` (#184) adds one more, measured in the same way on
2026-11-05, on commit `e29d3d6` with the perf dataset loaded by `0.1.0`:

| Query | Index | Before | After |
| --- | --- | --- | --- |
| Assignments of one incident: the active one of the staff detail, and the one a reassignment deactivates | `ix_assignment_incident_id` | 4.4 ms, seq scan of `assignment` | 0.06 ms, index scan |

It takes 2.5 MB with 80,000 assignments.

Conditions:

- Data: `perf` profile with the default volume, 100,000 incidents, about 487,000 history entries
  and 80,000 assignments. The citizen is `perf.citizen1@example.com`, the one with the most
  incidents (5,901); the technician has 2,089 active assignments; the status is `REPORTED` (6,512
  incidents); the incident of the history has 6 entries.
- Method: `EXPLAIN (ANALYZE, BUFFERS)` of each query, run six times after `VACUUM ANALYZE`; the
  table gives the median of the last five, with the cache warm. Execution time only, without the
  network or the backend.
- Environment: PostgreSQL 18.6 with PostGIS 3.6 (`postgis/postgis:18-3.6`) in Docker, 4 CPUs and
  16 GB of memory, on commit `2bd35be` plus this migration, on 2026-11-02.

What the measurements decided:

- The technician's queries gain the least: there is no index that gives both "assigned to me" and
  "newest first", so PostgreSQL walks the newest incidents and checks each one's assignment. With
  2,000 incidents per technician it stays under 10 ms.
- Filtering by several statuses at once uses `ix_incident_reported_at` and filters as it walks:
  0.5 ms for `REPORTED`, `REOPENED` and `VALIDATED`.
- The history index is on `incident_id` alone. The wider `(incident_id, instant, id)`, which also
  gives the order, measured the same time (0.06 ms against 0.08 ms) and was four times larger
  (27 MB against 6.6 MB), because PostgreSQL only deduplicates repeated keys.
- The indexes take 25 MB in total with this volume, against 33 MB of the `incident` table.

To repeat a measurement, load the `perf` dataset, open `psql` (*Determinism* above) and run the
query with `EXPLAIN (ANALYZE, BUFFERS)`, for example:

```sql
EXPLAIN (ANALYZE, BUFFERS)
SELECT i.id, i.title, i.status, i.reported_at, l.address
  FROM incident i
  LEFT JOIN category c ON c.id = i.category_id
  LEFT JOIN location l ON l.incident_id = i.id
 WHERE i.reporter_id = 'f0000000-0000-4000-8000-000000000001'
 ORDER BY i.reported_at DESC, i.id
 OFFSET 0 ROWS FETCH FIRST 20 ROWS ONLY;
```

When a new query or filter is added, measure it the same way and add its index, with its row in a
table here and the index in a new migration ([database guide](database.md)).

#### Staff Filters

`V11__incidents_index_staff_filters.sql` (#182) adds the indexes the filters of the incident list
need. The queries are those of the operator, who sees every incident, so nothing else narrows them.

| Query | Index | Before | After |
| --- | --- | --- | --- |
| Department with 7,058 active assignments, page of 20 | `ix_assignment_active_department` | 22.6 ms, scans of `ix_assignment_active_technician` for each incident | 1.7 ms, index-only scan |
| Department with 30,997 active assignments, page of 20 | `ix_assignment_active_department` | 4.4 ms, the same scans | 0.6 ms, index-only scan |
| Every incident sorted by `updatedAt`, page of 20 | `ix_incident_updated_at` | 10.9 ms, seq scan of `incident` and a sort | 0.1 ms, index scan |
| `REPORTED` sorted by `updatedAt`, page of 20 | `ix_incident_updated_at` | 5.0 ms, bitmap scan and a sort | 1.2 ms, index scan |

Conditions: the same data and method as *Main Queries* above, on PostgreSQL 18.6 with PostGIS 3.6 in
Docker Desktop (16 CPUs, 15.2 GB), on commit `284142a` plus this change, on 2026-11-05.

What the measurements decided:

- The category, priority and date filters need no index: their pages take under 1.1 ms with
  `ix_incident_reported_at`, which PostgreSQL walks newest first until it has 20 rows. A week of
  incidents also counts in 0.2 ms with it.
- Their counts read the whole `incident` table, about 13 ms for one category or one priority. An
  index per filter would only serve that count, so they are left as they are.
- The count of a department does not improve: 10 and 15 ms with the index, against 10 and 13 ms
  without it, because it still checks every incident. Only its page does.
- The two indexes take 8 MB in total with this volume.

#### Classification Changes

`V14__identity_index_audit_log_target.sql` (#47) adds `ix_audit_log_target_id`, for the
classification changes of one incident (`listIncidentClassificationChanges`), which reads its
`CLASSIFY_INCIDENT` entries of `audit_log` by `target_id`:

| Query | Index | Before | After |
| --- | --- | --- | --- |
| Classification changes of one incident, page of 20 | `ix_audit_log_target_id` | 9.7 ms, parallel seq scan of `audit_log` | 0.1 ms, index scan |
| Its count | `ix_audit_log_target_id` | 8.3 ms, parallel seq scan | 0.03 ms, index scan |

The `perf` dataset has no audit entries, so for this measurement two `CLASSIFY_INCIDENT` entries
were added to each of its 100,000 incidents (200,000 entries) with an `INSERT ... SELECT` over
`incident`, followed by `VACUUM ANALYZE audit_log`. Measured once each with the cache warm, on
PostgreSQL 18.6 with PostGIS 3.6 in Docker on Linux (4 CPUs, 15 GB), on commit `284142a` plus this
change, on 2026-11-05. The index takes 4.9 MB.

#### Audit View

`V28__identity_create_audit_entry_view.sql` (#355) adds the view `audit_entry`, which `GET /audit-entries`
reads, and four indexes: `ix_audit_log_instant`, `ix_status_change_instant`, `ix_comment_created_at`
and `ix_comment_incident_id`. The page is the query of the listing (newest first, the public id as
the last criterion, an inner join with `users` for the actor) with `LIMIT 20`; the count is the one of
the listing, without the join:

| Filter | Page of 20 | Count | Plan |
| --- | --- | --- | --- |
| None | 936 ms (974 ms cold) | 245 ms | Parallel sequential scan of the four branches (measured before the information-request branch, the fifth), top-N sort; no index used |
| `action=ASSIGN_INCIDENT` | 209 ms | 98 ms | Only the assignment branch and `audit_log` are read, the other branches are left out before they are read; sequential scan of 79,859 rows |
| `incidentId` of one incident (8 entries) | 0.34 ms | 0.12 ms | Index scans: `ix_audit_log_target_id`, `uq_incident_public_id` with `ix_status_change_incident_id`, and `ix_comment_incident_id` |
| One day of `from` and `to` (2,315 entries) | 41 ms | not measured | Bitmap scans of `ix_status_change_instant` and `ix_comment_created_at`, and a backward scan of `ix_audit_log_instant` |

- The first two rows read every row they match before the sort: with no filter the page costs about
  1 second on 717,049 entries. A narrow period or an `incidentId` makes it fast. Indexes on
  `(instant DESC, public_id)` of the three tables did not change the plan of the unfiltered page
  (914 ms), so they were not added. A faster unfiltered page needs another design, such as a
  materialised table of entries, and only with an observed need.
- Data: `perf` profile with the default volume, 100,000 incidents, 486,871 status changes, 30,178
  comments, plus 200,000 `CLASSIFY_INCIDENT` entries (two per incident) added with an
  `INSERT ... SELECT` over `incident`, as in *Classification Changes*, followed by `VACUUM ANALYZE`.
  Total 717,049 entries.
- Measured once each with the cache warm (`EXPLAIN (ANALYZE, BUFFERS)`), on PostgreSQL 18 with PostGIS
  3.6 in Docker on Windows, on commit `24799a3` plus this change, on 2026-11-30. The migrations and
  `R__perf_data.sql` ran with `psql` on an empty database, not through Flyway.

#### Audit Statistics

`GET /audit-statistics` (#358) runs five queries of `AuditStatisticsQueries` in one transaction, each
over the entries of `audit_entry` that match the filters: the total, the days, the actors, the
rejected and reopened incidents, and the time in each status. The last one reads, before its window
(`LEAD`), only the status changes of the incidents that have a matching change, so a narrow filter
never sorts the whole history. No index was added.

| Filter | Entries | All five | Time in each status | Plan of the time in each status |
| --- | --- | --- | --- | --- |
| None | 717,049 | 4,079 ms | 2,694 ms | Sequential scans of the branches; the sort before the percentiles spills to disk (15 MB, `work_mem` 4 MB) |
| 30 days of `from` and `to` (the default period of the web) | 66,019 | 983 ms | 518 ms | Bitmap scans of the instant indexes, then the window over the changes of the incidents found |
| One day of `from` and `to` | 2,377 | 107 ms | 35 ms | The same, on a few thousand rows |
| `incidentId` of one incident | 6 | 2.3 ms | 0.6 ms | Index scans, as in *Audit View* |
| `action=ASSIGN_INCIDENT` | 79,859 | 1,274 ms | 1,038 ms | Only the assignment branch is read, but the window reads every change of 79,859 incidents |

- With no period the dashboard takes about 4 seconds on this volume, four times the unfiltered page
  of the list. The web opens it with the last 30 days, about 1 second here, and the perf dataset
  is denser than the real use (66,019 entries in 30 days). A faster unfiltered dashboard needs
  another design, such as a table of stays kept up to date, and only with an observed need.
- Data and conditions: the same as *Audit View* (717,049 entries), loaded with `psql` in a
  container of its own. Each query measured twice with `EXPLAIN (ANALYZE, BUFFERS)`, keeping the
  second run (cache warm), on PostgreSQL 18 with PostGIS 3.6 in Docker on Windows, on commit
  `be54603` plus this change, on 2026-12-02.

#### Text Search

`V21__incidents_index_text_search.sql` (#266) adds `ix_incident_title_search` and
`ix_incident_description_search`, trigram GIN indexes (`pg_trgm`) on `search_text(title)` and
`search_text(description)`, for the text search `q` of the list, the map and the dashboard. Both
sides of `LIKE` go through `search_text`, `lower(unaccent(...))` declared `IMMUTABLE`, so the indexes
serve it; `unaccent` alone is only `STABLE` and cannot be indexed. The query is the condition the
backend adds, `search_text(title) LIKE search_pattern('text') OR search_text(description) LIKE ...`,
run as the operator, who sees every incident. `search_pattern` folds the text the same way and only
then escapes `%`, `_` and `\`, because `unaccent` turns the full-width `％ ＿ ＼` into them.

| Query | Index | Before | After |
| --- | --- | --- | --- |
| Count of `ledesma` (9,266 matches) | both, a `BitmapOr` of the two | 115 ms, parallel seq scan of `incident` | 30 ms, bitmap scan |
| Count of `street light off` (17,303 matches) | both | 115 ms, the same seq scan | 50 ms, bitmap scan |
| Count of a text no incident has | both | 115 ms, the same seq scan | 0.07 ms, bitmap scan |
| First page of 20 of `ledesma`, newest first | `ix_incident_reported_at` | 115 ms, the same seq scan and a sort | 4 ms, index scan that checks each incident |

Conditions: the same data and method as *Main Queries* above, on PostgreSQL 18.6 with PostGIS 3.6 in
Docker Desktop (16 CPUs, 7.4 GB), on commit `a8af182` plus this change, on 2026-11-22.

What the measurements decided:

- Without the indexes every search reads the whole table, and one page of the list runs it twice
  (its rows and its count); the map and its dashboard run it twice more.
- The text is a bound parameter, and a search plans its statements for their values
  (`plan_cache_mode = force_custom_plan`, only in its own transaction). Once the JDBC driver
  prepares a statement, PostgreSQL may switch to a generic plan, which cannot see the text: a page
  of a text no incident has then walks the whole `ix_incident_reported_at`, 401 ms, against 0.2 ms
  planned for the text, which reads the trigram indexes. Writing the text into the SQL as a
  literal would give the same plans, but its safety would depend on `standard_conforming_strings`.
- A text with no letter or digit, such as `---`, gives the trigram indexes nothing to look up: it
  reads the whole table, about 360 ms. It is accepted: nobody searches an incident that way, and
  the map runs it only while such a search is applied.
- One index per column, not one on the title and the description joined: the same times, but a
  joined text would let a search match across the end of the title and the start of the description.
- The two indexes take 22 MB with this volume (7.5 MB the title, 14 MB the description), against
  30 MB of the `incident` table.

#### Status and Priority

`V16__incidents_index_status_priority.sql` (#176) adds `ix_incident_status_priority_reported_at`
(`status, priority, reported_at DESC, id`), for the staff lists filtered by status and priority. The
page of 20 already took 7 ms through `ix_incident_reported_at`; its count did not:

| Query | Index | Before | After |
| --- | --- | --- | --- |
| Count of `REPORTED` and `VALIDATED` with priority `HIGH` (8,075 of 1,000,000) | `ix_incident_status_priority_reported_at` | 254 ms, bitmap scan of `ix_incident_status_reported_at` that reads 106,232 incidents and drops 98,157 of other priorities | 3.7 ms, index-only scan |

Under load, with 10 virtual users, the filtered inbox went from a p95 of 741 ms and 22 requests per
second to 16 ms and 827 requests per second (experiment 4 below).

Conditions: `perf` profile with `PERF_INCIDENTS=1000000`, `EXPLAIN (ANALYZE)` run once after
`VACUUM ANALYZE` with the cache warm, on PostgreSQL 18.6 with PostGIS 3.6 in Docker Desktop (12 CPUs,
8 GB) on a developer laptop, on commit `b618646` plus this change, on 2026-11-13. With the default
100,000 incidents the same filtered page took 28 ms at p95 without the index, so the index matters
from about a million incidents on.

#### Address worker

`V19__incidents_add_address_status.sql` (#375) adds `ix_location_address_pending`, a partial index
on `location (incident_id) WHERE address_status = 'PENDING'`, for the two queries the address worker
runs every 30 seconds (`LocationAddressRepository`): the next batch of 10 pending addresses, oldest
report first, and the expiry of the ones still pending a day after the report.

| Query | Index | Before | After |
| --- | --- | --- | --- |
| The next batch: 10 pending locations, oldest report first | `ix_location_address_pending` | 7.8 ms, seq scan of `location` that drops 99,980 rows | 0.4 ms, bitmap index scan |
| The expiry of the pending addresses reported more than a day ago | `ix_location_address_pending` | 6.7 ms, the same seq scan | 0.2 ms, bitmap index scan |

The index holds only the pending locations, so it stays small whatever the number of incidents: 16
kB here. The `perf` dataset stores every address as resolved or unavailable, so for this measurement
the locations of the 20 newest incidents were set back to `PENDING`, as the worker finds them
between two runs, followed by `VACUUM ANALYZE`.

Conditions: the same data and method as *Main Queries* above (the SQL equivalent of each JPQL
query, the expiry inside a transaction rolled back), on PostgreSQL 18.6 with PostGIS 3.6
(`postgis/postgis:18-3.6`) in Docker Desktop, limited to 4 CPUs and 8 GB, on commit `e6a8ce0` plus
this change, on 2026-11-22.

#### Map Area

`V26__incidents_index_location_geometry.sql` (#360) adds `ix_location_coordinates_geometry`, a GiST
index on `coordinates::geometry`, for the bounding box of the map positions. The web map reads up to
ten pages of 100 positions of the part of the map on screen, each page with its count, every 15
seconds. The box compared `ST_X` and `ST_Y` of the position with the limits, which no index serves,
so each page and each count read every location. It now asks whether the bounding box of the
position overlaps the envelope of the limits, `geometry(coordinates) && ST_MakeEnvelope(...)`, which
the new index serves; `ix_location_coordinates` is on the geography, whose edges are great circles.
JPA cannot write `&&`, so `BoundingBoxOverlapFunction` registers it as a Hibernate function. The box
of a point is the point, so a position on an edge is inside, as the API documents.

The queries are the operator's: *City* is the box of the whole city (36.62 to 36.82, -4.62 to -4.22)
with the default filters of the map (every status but `REJECTED` and `CLOSED`, 31,532 incidents, all
inside); *Screen* is the box the map reports at its first zoom in an 800 by 600 window (36.684 to
36.756, -4.456 to -4.384) without filters, which holds 73,847 incidents; *District* is a box of about
900 by 650 metres in the centre (36.717 to 36.723, -4.425 to -4.415) with the default filters, which
holds 4,224.

| Query | Before | `ST_Intersects` | `&&` |
| --- | --- | --- | --- |
| *City*, page 10 of 100 | 221 ms, parallel seq scan of `location`, 100,000 probes of `incident` and a sort of 31,532 rows | 17 ms, walks `incident_pkey` and checks each location | the same plan |
| *City*, its count | 102 ms, the same seq scan | 58 ms, seq scan of `incident` and a probe of each location | 40 ms |
| *Screen*, its count | the same seq scan | 189 ms, the exact test on each of the 73,847 points | 40 ms |
| *District*, page 10 of 100 | the same seq scan | 16 ms, walks `incident_pkey` | the same plan |
| *District*, its count | the same seq scan | 61 ms, bitmap scan of the new index | 10 ms |
| The ten pages of *City* over HTTP, each with its count | 4.6 s, 411 to 486 ms a page, measured in the browser on the pull request | 0.95 s | 0.40 s, 40 ms a page |
| The ten pages of *Screen* over HTTP | — | 2.3 s in the browser, 196 to 323 ms a page | 0.44 s; 41 to 44 ms a page in the browser |
| The ten pages of *District* over HTTP | — | 0.58 s | 0.23 s |

Conditions: the same data as *Main Queries* above, `EXPLAIN (ANALYZE)` with the cache warm, and the
HTTP times from a script that reads the ten pages twice against the backend on the same machine,
with the second run given, and from the browser's network timings for *Screen*; on PostgreSQL 18.6
with PostGIS 3.6 in Docker Desktop, on commit `c42b3c6` plus this change, on 2026-11-30.

What the measurements decided:

- `&&` and `ST_Intersects` return the same positions for a point and an envelope (checked on the
  100,000 locations), but `ST_Intersects` adds an exact test of each row on top of the index, which
  costs most in the counts of large areas.
- The page is now fast; most of each request is its count. The same pages without a box take about
  12 ms each over HTTP.
- The planner needs the statistics of the indexed expression: without them it takes any box for a
  few rows, reads the new index and sorts every location again, about 350 ms a page. `ANALYZE`
  gathers them, so V26 runs it after creating the index instead of waiting for autovacuum.
- The index takes 4 MB with 100,000 locations.

#### Merge Suggestions

The merge suggestions of [ADR-0029](adr/0029-citizen-reports-and-normalized-incidents.md) (#337,
`listIncidentMergeSuggestions`) need no new index: `ST_DWithin` on the geography of `location` is
served by `ix_location_coordinates` of V3, which reads only the positions near the incident that
asks. The query is the one of `IncidentRepository.findMergeCandidates` with the defaults of the ADR
(50 m, 30 days, 5 candidates), run with `EXPLAIN (ANALYZE, BUFFERS)` on the `perf` dataset of
100,000 incidents, after `ANALYZE`. *Busiest* is the `REPORTED` incident with the most positions
within 50 m (514 in the box of the index, 332 within 50 m, 26 candidates in the window); *Recent* is
the newest `REPORTED` incident (134 within 50 m, 8 candidates).

| Query | Without indexes (`enable_indexscan` and `enable_bitmapscan` off) | With `ix_location_coordinates` |
| --- | --- | --- |
| *Busiest* | 126 ms, parallel seq scans of `incident` and `location` and a hash join | 2.2 ms, bitmap index scan of `ix_location_coordinates`, then `incident_pkey` for each position |
| *Recent* | 82 ms, the same plan | 0.9 ms, the same plan as *Busiest* |

The defaults were kept: of the 9,508 incidents that can be merged (`REPORTED` or `VALIDATED`),
8,435 (89%) get at least one suggestion and 3,756 more than five, of which the closest five are
listed; the most is 43. The dataset clusters its positions around twelve places, so these shares are
higher than a real city's.

| Field | Value |
| --- | --- |
| Operation | The query above, for the two incidents |
| Data | The `perf` dataset with 100,000 incidents, generated by `R__perf_data.sql` on the schema of V32 |
| Load | Nothing else on the database |
| Environment | Cloud Linux container, `postgis/postgis:18-3.6` in Docker (Testcontainers) |
| Date and commit | 2026-12-03, the query of `3274925` on branch `feat/337-suggest-normalized-incident` |

### Quality-attribute experiments (#176)

The four experiments of the quality-attribute practice, run with k6 and seen in Grafana next to the
backend's metrics (the `observability` profile, [ADR-0023](adr/0023-load-test-observability.md)).
The scripts, how to run them, every table and the analysis are in
[`backend/load-tests/practice`](../backend/load-tests/practice/README.md) and its
[RESULTS.md](../backend/load-tests/practice/RESULTS.md). Each configuration ran three times; the
conditions are those of *QA-1* below (same laptop, Docker Desktop 12 CPUs and 8 GB, k6 1.0 on the
same machine), on commit `b618646` plus that branch, on 2026-11-13.

| Experiment | Load | Result |
| --- | --- | --- |
| 1. Slowest operations | 10 VUs per operation, 1 min, 100,000 incidents | The report (p95 309 ms), the dashboard (305 ms) and the map (231 ms) are the slowest; the detail and the history about 10 ms. All meet QA-1 |
| 2. Capacity | `ramping-vus` 10→100, `ramping-arrival-rate` and `constant-arrival-rate` of the staff mix | About 120 requests per second within QA-1; saturation at 125–140 per second (p95 3.7 s, no errors). The 10 database connections are all busy with about 190 requests waiting while the backend uses 8 % of CPU: the limit is PostgreSQL |
| 3. Emergency spike | Reports from 2 to 60 per second for a minute, with and without 40 users on the map | No errors; the users of the map triple the p95 of the reports (13 → 38 ms) |
| 4. Volume of data | The same queries with 1,000 to 1,000,000 incidents | The aggregates grow with the data; with 1,000,000 they failed with `500` until PostgreSQL got 256 MB of shared memory (`shm_size`); the index above |

### Load test of QA-1

`backend/load-tests/qa1-incidents.js` is the HTTP part of QA-1 ([architecture](architecture.md)): a
[k6](https://grafana.com/docs/k6/) script. It signs in as `perf.citizen1`, `perf.operator1`,
`perf.admin1` and `perf.technician1`, and keeps the incidents of each one's first page, so each role
only opens incidents it may read. The analyst is left out because `GET /incidents` answers `403`
to it. Then 5 virtual users per role (20 in all) repeat for 5 minutes:

1. open the first page of their list (`GET /incidents?page=0&size=20`);
2. wait 1 second;
3. open the detail and the history of one of those incidents;
4. wait 1 second.

The run fails when an operation of a role has a p95 of 500 ms or more, or when any request fails.

Run it against the backend in Docker with the `perf` dataset loaded. First start the stack on an
empty database, from `backend/`, with `SPRING_PROFILES_ACTIVE=perf` in `.env` (*Activate it*
above) and an empty `MFA_REQUIRED_ROLES=`: the script signs staff in without the code of the second
factor ([security guide](security.md#-second-factor)):

```bash
docker compose --profile app up --build -d
```

Then run k6 from its image, in the network of the stack. Nothing needs to be installed:

```bash
docker run --rm -i --network urbanpulse_default -e BASE_URL=http://backend:8080/api/v1 grafana/k6:1.0.0 run - < load-tests/qa1-incidents.js
```

`DURATION`, `VUS_PER_ROLE`, `THINK_TIME` (seconds) and `P95_MS` change the load and the target the
same way, with `-e`. Warm up first with one full run that is not recorded: after a one-minute
warm-up, the next run was still up to twice as slow in the operations of a few milliseconds (run 1
below). Each record keeps every field listed above.

The k6 summary prints p50 (`med`), p95, p99 and the maximum of each operation and role. A failed
target makes k6 exit with code `99` and name the crossed threshold, for example:

```text
✗ 'p(95)<500' p(95)=...
level=error msg="thresholds on metrics 'http_req_duration{role:operator,operation:list}' have been crossed"
```

#### QA-1, 2026-11-03 (#155)

| Field | Value |
| --- | --- |
| Operation | The script above: the list, the detail and the history, as citizen, operator, administrator and technician |
| Data | `perf` profile, 100,000 incidents (486,871 status changes, 5,055 users) |
| Load | 20 virtual users (5 per role) with 1 s between screens, for 5 minutes: about 30 requests per second, 8,903 requests per run. A one-minute warm-up and run 1 were not recorded |
| Environment | Developer laptop, not the demo machine: AMD Ryzen 5 4600H, 15.4 GB, Windows 11, Docker Desktop 29.8.2 (12 CPUs, 7.4 GB). Backend image and PostgreSQL 18.6 with PostGIS 3.6 in the Compose stack, k6 1.0.0 in a container on the same machine |
| Date and commit | 2026-11-03, runs at 13:40 and 13:46 UTC, `d3152c4` |

Result, in milliseconds. No request failed in either run.

| Role | Operation | p50 | p95 | p99 | p95, second run |
| --- | --- | --- | --- | --- | --- |
| Citizen | List | 6.0 | 8.1 | 12.0 | 7.2 |
| Citizen | Detail | 3.8 | 4.9 | 8.4 | 4.4 |
| Citizen | History | 4.5 | 6.2 | 12.2 | 5.2 |
| Operator | List | 16.9 | 25.2 | 34.2 | 24.3 |
| Operator | Detail | 3.6 | 4.8 | 6.5 | 4.4 |
| Operator | History | 4.3 | 5.9 | 7.8 | 5.3 |
| Administrator | List | 17.2 | 24.1 | 35.4 | 24.2 |
| Administrator | Detail | 3.5 | 4.9 | 6.8 | 4.3 |
| Administrator | History | 4.3 | 5.9 | 7.0 | 5.2 |
| Technician | List | 18.3 | 27.5 | 42.1 | 27.3 |
| Technician | Detail | 3.6 | 4.6 | 5.5 | 4.4 |
| Technician | History | 4.4 | 5.9 | 8.6 | 5.4 |

Every p95 is far under 500 ms; the slowest is the technician's list, at 28 ms. The two runs are within
20 % of each other in every operation. Run 1, right after the one-minute warm-up, was slower: up to
14 ms in the citizen's list and 9 ms in the detail.

### Weather enrichment (ADR-0018, ADR-0028)

Not measured yet. The evaluation of [ADR-0018](adr/0018-weather-and-traffic-providers.md#how-it-will-be-evaluated)
and [ADR-0028](adr/0028-weather-grid-and-malaga-open-data.md) reads these metrics of the backend at `/actuator/prometheus`
([ADR-0023](adr/0023-load-test-observability.md)):

- `urbanpulse_open_meteo_calls_total`, by `outcome` (`answered`, `unavailable`, `rejected`): the
  requests of the grid job to Open-Meteo, about 48 a day: `increase(urbanpulse_open_meteo_calls_total[1d])`.
  Each request carries the 20 points, so it may count as 20 calls of the free limit (ADR-0028).
- `urbanpulse_weather_contexts_total`, by `status` (`COMPLETE`, `UNAVAILABLE`): the contexts the
  worker ended, for the share that is `COMPLETE`. The worker never ends a context as `ERROR` now.
- `urbanpulse_weather_delay_seconds`: the time from the report to the stored weather, for the 45
  minutes of the threshold (90 % of the contexts `COMPLETE` within 45 minutes).

A load test must never call the real Open-Meteo: `run.sh` starts the backend with
`WEATHER_ENRICHMENT_ENABLED=false` ([load tests](../backend/load-tests/practice/README.md)).

### Migration to numeric keys (#369)

V25 changes the key of every table to a number ([database guide](database.md#-keys)) and rewrites
every row, so a deployment that upgrades waits for it at the start of the backend.

| Field | Value |
| --- | --- |
| Operation | V25 run with `psql` in one transaction, as Flyway runs it |
| Data | The `perf` dataset of v0.3.0 with 100,000 incidents (486,871 history entries, 79,859 assignments, 40,177 photos, 94,257 notifications, 5,055 users), loaded on the schema of V23 |
| Load | Nothing else on the database |
| Environment | Developer laptop, Windows 11, `postgis/postgis:18-3.6` in Docker |
| Result | 72 s. The row count of every table, the checksums of *Determinism* and the links of the assignments, comments, photos, notifications and reporters were the same before and after, compared by the public ids |
| Date and commit | 2026-11-29, branch `refactor/369-numeric-internal-keys` on `92c1f07` (v0.3.0) |

### District Lookup (#59)

The report looks up which district and which neighbourhood cover its position (`ST_Covers`), and
the boundary job resolves the `PENDING` locations, a batch of 1,000 per transaction
([database guide](database.md#-indexes), `ix_boundary_geometry` of V31).

| Field | Value |
| --- | --- |
| Operation | The lookup of one report (`LocationDistrictRepository.findCovering`, at Calle Larios), run 3 times; and the resolution of every `PENDING` location in one statement, the query of `resolvePending` without its batch limit |
| Data | The real files of the portal (11 districts, 419 neighbourhoods, downloaded on 2026-12-01) and 100,000 random positions in a box around Málaga (36.66 to 36.78, -4.56 to -4.34), 72,646 inside a district |
| Load | Nothing else on the database |
| Environment | Developer laptop, Windows 11, `postgis/postgis:18-3.6` in Docker 29.8.2, with only the tables of V29 and the `location` columns the queries read |
| Result | One lookup: 0.49 ms without the GiST index (a sequential scan of the polygons), 0.11 ms with it. The 100,000 locations: 76 s without it, 24 s with it. Finding the `PENDING` locations when none is left, a scan of the 100,000 rows: 4 ms without an index of its own, so it has none |
| Date and commit | 2026-12-01, branch `feature/59-district-neighbourhood` |

One statement over 100,000 locations would keep their rows locked for 24 s, while the address
worker writes the address of the new ones every 30 s; in batches of 1,000, each lock lasts about a
quarter of a second. It happens once: after V31, or on a database whose boundaries were never
loaded.
