# 🐘 Database Guide

How the PostgreSQL schema, with PostGIS, is created and changed, and how the data that users do not
create gets into it ([ADR-0001](adr/0001-database.md), [ADR-0003](adr/0003-geospatial-data-management.md)).

> [!NOTE]
> **For** anyone who changes the schema, an index or the sample data. To start, stop or reset the
> database, see the [deployment guide](deployment.md); the measurements behind the indexes are in
> the [datasets guide](datasets.md#query-plans-of-the-indexes).

## 📑 Contents

- **[Schema](#-schema)**: the diagram of every table.
- **[Keys](#-keys)**: the numeric keys, and the public id of the rows the API shows.
- **[Migrations](#-migrations)**: how to write a migration, and the rules that protect them.
- **[Indexes](#-indexes)**: every index, its migration and the query it serves.
- **[Weather Grid](#-weather-grid)**: the points of Málaga whose weather is stored, and their readings.
- **[Views](#-views)**: the read-only view of the audit read, and the rule to change its tables.
- **[Reference Data](#-reference-data)**: how the initial categories and departments are added and changed.
- **[Data Profiles](#-data-profiles)**: how the sample data of `dev`, `demo` and `perf` is loaded, reloaded and changed.

## 🗺 Schema

[![UrbanPulse database schema](database.drawio.svg)](database.drawio.svg)

The schema diagram above opens at full size with a click. It is a `.drawio.svg`: GitHub shows it as
an image, and draw.io opens it as an editable diagram. The migrations are the source of truth: if
the diagram and the migrations disagree, the migrations are right.

The diagram does not show yet what V33 and V34 (#373, [ADR-0031](adr/0031-push-and-email-notifications.md))
added for the citizen's notifications:

- `users`: `notify_by_push` (default `false`) and `notify_by_email` (default `true`), the channels
  the citizen chose.
- `notification`: one row per status change, recipient and channel (`status_change_id`, unique with
  `recipient_id` and `channel`), with `attempts`, `next_attempt_at` and `created_at` for the
  retries. The channel is `EMAIL` or `PUSH`. V33 deletes the rows that existed, which came only
  from the datasets.
  Since V34, `report_id` (not null, foreign key to `report`) is the recipient's own report the
  notification names, whose title its message carries: their oldest one in the incident, or for a
  merge notice their oldest merged report. The push carries its public id and the
  incident it opened. V34 fills it for the rows a developer database already holds and fails on a
  row whose recipient has no report at all.
- `push_token`: the Expo push tokens of the citizens' phones, unique by value, renewed at every
  registration and deleted after 60 days without one. A citizen holds at most 5: registering a
  6th deletes their token with the oldest `created_at`. `created_at` is the first registration by
  the current holder: a token that moves to another citizen starts again, so it is not the first
  one deleted.
- `push_delivery`: one message to one device, with the Expo ticket and its status (`ACCEPTED`,
  `DELIVERED` or `FAILED`).

## 🔑 Keys

Since V25 (#369), every table has a numeric key that the database generates, and every foreign key
points to it:

- The primary key is `id bigint GENERATED ALWAYS AS IDENTITY`. The API, the tokens and the audit
  log never show it; the backend's own logs may, such as the id of a notification the delivery
  job could not send.
- A table whose id does leave the database also has `public_id uuid`, unique (`uq_<table>_public_id`)
  and filled by the database with `uuidv7()` when the insert gives none. The API publishes it as
  `id`; a lookup by an id of the API is a lookup by `public_id`.
- The tables with a public id are `users`, `refresh_token` (its id is the `sid` of the access
  token, [ADR-0004](adr/0004-authentication-strategy.md)), `audit_log`, `category`,
  `department`, `incident`, `report` (since V32), `status_change`, `assignment`, `comment` and
  `attachment`. The others
  (`location`, `urban_context`, `external_observation`, `urban_asset`, `incident_asset`,
  `data_source_config`, `notification`, `mfa_challenges`, since V29 `boundary_file` and
  `boundary`, since V30 `weather_grid_point` and `weather_grid_reading`, and since V33 `push_token`
  and `push_delivery`) have only the numeric key.
- New public ids are UUIDv7, which grow with the time of creation; the rows that existed before
  V25 kept the UUID they had.
- `audit_log.target_id` holds the public id of the record, the id the audit screen shows, and is
  not a foreign key.
- A listing that breaks ties by `id` breaks them by the numeric key, which follows the order of
  insertion for the rows stored since V25. The rows that existed before got their keys in the order
  V25 read the table, which is stable but not the order in which they were stored.

## 🧱 Migrations

The schema is created and changed only by Flyway
([ADR-0014](adr/0014-database-migrations-flyway.md)). Migrations are plain SQL files in
`backend/src/main/resources/db/migration` and run automatically when the backend starts, in every
environment and in the integration tests. Hibernate only validates the entities against the schema
(`ddl-auto: validate`): an entity that does not match its migration fails the `test` and `build` CI
jobs.

### Write a migration

- Name it `V<n>__<module>_<description>.sql`: the next free number, the module that owns the
  tables ([ADR-0010](adr/0010-modular-monolith.md)) and a description in lowercase with
  underscores, for example `V<n>__incidents_add_incident_source.sql`. Take the highest `V<n>` in
  `db/migration` plus one: a listing sorted by name puts `V9` after `V15`, so read the numbers.
- Write SQL keywords in uppercase and identifiers and types in lowercase (`varchar`, `bigint`,
  `timestamptz`), like the existing migrations.
- Give a new table the keys of *Keys*: a numeric `id`, and a `public_id` only if its id will
  leave the database.
- Update the [schema diagram](database.drawio.svg) in the same pull request.
- Add an index only with a measured query plan behind it, and write the measurement down (see
  *Indexes*).
- If the change affects a table that a dataset fills, update that dataset in the same pull request
  too (see *Data Profiles*).

### Rules

> [!WARNING]
> Never edit a migration that has been merged: write a new one, even for a fix. Flyway checks the
> checksum of every applied migration and refuses to start if one changed.

- If two branches use the same number, the second one to merge renumbers its migration.
- While a migration only exists on your branch, you can still change it: reset your local database
  ([deployment guide](deployment.md)) so Flyway applies it again from scratch.
- Rolling back an image does not roll back its migrations. A wrong migration is fixed with a new
  one that rolls forward.
- Three tables hold history, and triggers stop native SQL from rewriting it: `audit_log` refuses
  `UPDATE`, `DELETE` and `TRUNCATE` (V8), and `status_change` and `comment` refuse `UPDATE` and
  `DELETE` (V17 and V28, because the audit view reads both). `TRUNCATE` of those two stays
  allowed, because the datasets empty them together with `incident` before they load it again.
  The constraint `ck_audit_log_not_derived` (V28) stops `audit_log` from holding an action that
  the view derives (`CHANGE_INCIDENT_STATUS`, `ASSIGN_INCIDENT`, `REQUEST_INCIDENT_INFORMATION`,
  `COMMENT_INCIDENT`), which would
  show twice. The integration tests remove the history they wrote with
  `TestHistories`, which turns the triggers off for its own transaction. A migration that has to
  rewrite every row, as V25 did to change the keys, turns them off and on again in its own
  transaction.

## 📇 Indexes

An index speeds up the reads that use it and slows down every write to its table, so an index is
added only when a query plan measured on the `perf` dataset shows that it changes the plan. The
measurement is written down, with its conditions, in *Query plans of the indexes* in the
[datasets guide](datasets.md#query-plans-of-the-indexes), and the index goes in a new migration.

PostgreSQL does not index foreign keys by itself. Besides the primary keys and the `UNIQUE`
constraints, the schema has these indexes:

| Index | Migration | What it serves |
| --- | --- | --- |
| `ix_location_coordinates` | V3 | Spatial queries on the incident position (PostGIS): the positions within the distance of the merge suggestions (`ST_DWithin`, #337, [datasets](datasets.md#merge-suggestions)) |
| `ix_urban_asset_geometry` | V4 | Spatial queries on the urban assets (PostGIS) |
| `uq_refresh_token_token_hash`, `ix_refresh_token_user_id` | V6 | Finding a session by its token, and the sessions of a user |
| `ix_incident_reporter_reported_at` | V10 (#132) | *My reports* and its count |
| `ix_incident_reported_at` | V10 | The operator inbox, every status |
| `ix_incident_status_reported_at` | V10 | The operator inbox, one status |
| `ix_assignment_active_technician` | V10 | The technician's list and detail |
| `ix_status_change_incident_id` | V10 | The history of one incident |
| `ix_assignment_active_department` | V11 (#182) | The filter by department |
| `ix_incident_updated_at` | V11 | Sorting by `updatedAt` |
| `ix_assignment_incident_id` | V12 (#184) | The assignments of one incident |
| `uq_attachment_incident_content_hash` | V13 (#192) | Integrity, not speed: one photo per content and incident (ADR-0013). Two uploads at the same time are already serialised by a lock on the incident row (#275); the index is the database rule behind it. It needs no measurement |
| `ix_audit_log_target_id` | V14 (#47) | The classification changes of one incident |
| `ix_incident_status_priority_reported_at` | V16 (#176) | The count of the staff lists filtered by status and priority |
| `ix_location_address_pending` | V19 (#375) | The address worker: the next pending addresses and their expiry. Partial, only the `PENDING` locations |
| `ix_audit_log_instant`, `ix_status_change_instant`, `ix_comment_created_at` | V28 (#355) | The period filter of the audit read, which reads three tables; without a filter the page reads every row of them. See *Audit View* in the [datasets guide](datasets.md#audit-view) |
| `ix_comment_incident_id` | V28 | The comments of one incident, for the audit read by incident |
| `ix_report_incident_id` | V32 (#336) | The reports of one incident, in the order they were made: the staff list of its reports and the merge, which moves them all. Like the other indexes on a foreign key of `incident` |
| `ix_report_reporter_reported_at` | V32 | The citizen's own reports and their count, newest first, as `ix_incident_reporter_reported_at` serves *My reports* |
| `ix_attachment_report_id` | V32 | The photos of one report, and moving them with it in a merge |
| `ix_incident_title_search`, `ix_incident_description_search` | V21 (#266) | The text search `q`: trigram (`pg_trgm`) GIN indexes on `search_text(title)` and `search_text(description)`, the function of V21 that folds case and accents with `unaccent`; `search_pattern` folds the searched text the same way and escapes it for `LIKE` |
| `ix_location_coordinates_geometry` | V26 (#360) | The area of the map: a GiST index on `coordinates::geometry`, which the bounding box of `listIncidentLocations` compares with an envelope (`&&`); `ix_location_coordinates` is on the geography and cannot serve it |
| `ix_boundary_geometry` | V31 (#59) | Which district and neighbourhood cover a position (`ST_Covers`): the lookup of each report and the boundary job that resolves the `PENDING` locations |
| `ix_notification_pending_due` | V33 (#373) | The delivery job: the pending notifications that are due. Partial, only the `PENDING` ones |
| `ix_push_token_user_id`, `ix_push_token_last_registered_at` | V33 | The tokens of a recipient, and the clean-up of the tokens not renewed for 60 days |
| `ix_push_delivery_accepted` | V33 | The receipts job: the tickets that still wait for their receipt. Partial, only the `ACCEPTED` ones |

`mfa_challenges` (V20, #57) has no index on `user_id`: it holds at most a day of sign-in challenges
of staff, because the daily clean-up deletes the expired ones, so reading it by user is a scan of a
few rows. Add one only with a measurement.

The indexes of V10 to V21 and V26, apart from the unique one, have their measurement in the
[datasets guide](datasets.md#query-plans-of-the-indexes), and that of V31 in its
[district lookup](datasets.md#district-lookup-59). V25 (#369) built again, on the
numeric keys, those that hold a key column, with the same name and columns; the table keeps the
migration that added each one.

## 🌦 Weather Grid

V30 (#451) creates the two tables of the weather grid of Málaga
([ADR-0028](adr/0028-weather-grid-and-malaga-open-data.md)):

- `weather_grid_point`: a point of the grid, `position geography(Point, 4326)`, unique
  (`uq_weather_grid_point_position`). The migration seeds the 20 points, and the application only
  reads them.
- `weather_grid_reading`: the forecast of one point at one step of 15 minutes: `weather_code`,
  `wind_speed_kmh` and `precipitation_mm`, each `NULL` when the source did not send it (unknown is
  not zero), and `stored_at`, the instant the run asked Open-Meteo for the values. A run replaces a reading only if its `stored_at` is not later than its own, so a run that asked earlier and commits later never replaces a newer forecast. Its `grid_point_id` is a
  foreign key to the point (`fk_weather_grid_reading_grid_point`).
- One reading per point and step: `uq_weather_grid_reading_point_step` is unique on
  `(grid_point_id, step)`, so a later run replaces the values of a step instead of adding a second
  one. Two checks keep the data sound: `step` is on a 15-minute boundary, and wind and
  precipitation are `NULL` or not negative.

The points are those of the lattice of multiples of 0.045 degrees (origin 0,0) that fall inside the
municipality of Málaga, which is the union of the 11 polygons of the portal dataset *Distrito
Municipal* (`da_cartografiaDistritoMunicipal-4326.geojson`, downloaded 2026-12-01). No position
inside the municipality is farther than 5.63 km from its nearest point. Changing the grid is a new
migration, never an edit of V30. The points have no spatial index: 20 rows do not need one.

The readings are kept only for the max delay (`WEATHER_MAX_DELAY`, 6 hours by default): each run of
the grid job first deletes the steps earlier than one step before the oldest step it may ask for.
A context still pending was reported within the max delay, so the step it reads is never one of
them, and a context that took its weather keeps a copy of it. The table holds about 26 steps of the
20 points, about 520 readings, and never more than about 2,000 (`WEATHER_MAX_DELAY` is at most a
day), so it has no index on `step`: the newest step, which the weather worker looks up only in a
run with pending contexts, and the clean-up read at most those rows. Add one only with a
measurement.

## 🔭 Views

`audit_entry` (V28, #355) is the only view. It joins `audit_log` with the status changes, assignments and
comments of the incidents in a `UNION ALL`, so `GET /audit-entries` reads one place and the incidents
module keeps no second copy ([security guide](security.md#-audit-trail) for what each entry holds).
The `AuditEntry` entity maps it read-only, keyed by its unique `public_id`: the numeric keys of the
three tables collide, so the page sort breaks ties by that one.

- **Change its tables with care.** A view is bound to the columns it reads: a migration that renames,
  retypes or drops one of them must `DROP VIEW audit_entry` first and create it again, in the same
  file, or it fails.
- Every branch casts its columns to the same types, so the `UNION ALL` has one type for each column.
- The three `status_change` branches each return their action as a literal, so a filter by action
  reads only the branches that can hold it.
- Since V32 (#336) they leave out the two entries of a merge (`associated_data.action` `MERGED` and
  `REPORTS_MERGED`): the merge is its `MERGE_INCIDENT` entry of `audit_log`, with its reason.

## 📚 Reference Data

The initial categories and departments are inserted by a migration,
`V7__incidents_insert_reference_data.sql`, so every environment starts with the same rows. Never
insert them by hand or with a script run from a database client (Twelve-Factor XII).

The district and neighbourhood polygons (`boundary_file` and `boundary`, V29) are not reference
data of a migration: the backend downloads them from the Málaga open data portal at startup when
they are missing, and keeps them up to date, so a reset database gets them back by itself
([datasets](datasets.md#-district-and-neighbourhood-polygons)). Never edit them by hand: the next
change of the file on the portal replaces them.

- To add or change initial reference data, write a new migration with `INSERT` or `UPDATE`
  statements, for example `V<n>__incidents_add_graffiti_category.sql`. Do not edit V7.
- Give each row a fixed `public_id` (a UUID written in the migration), so the datasets, the tests
  and the clients can refer to it in every environment. Its numeric key depends on the order of
  insertion, so nothing outside the database refers to it.
- Give a new category its `icon`, one of the `CategoryIcon` values of the API contract, or leave it
  `NULL` for the generic icon (#267). A kind of icon the list lacks needs a new value in the
  contract, in the check of the column and in the web app, which draws it.
- To retire a category or a department, set `is_active = false` instead of deleting it: existing
  incidents and assignments still point to it.
- Add the new rows to the expected lists of `DatabaseMigrationIT`.
- Sample users and incidents are not reference data: only the data profiles load them (see below).

Once administrators can manage categories and departments from the application, a migration only
sets the starting point.

## 🧪 Data Profiles

A data profile loads sample data for one purpose: the `dev` profile for development
([development guide](development.md)), and the `demo` profile for the demo and the `perf` profile
for the quality attribute measurements ([datasets guide](datasets.md)). Production starts with no
profile and no sample data.

Every data profile follows the same pattern:

- `application-<profile>.yaml` adds `classpath:db/<profile>-data` to the Flyway locations.
- `db/<profile>-data/R__<profile>_data.sql` is a repeatable migration: Flyway runs it after the
  versioned migrations, and again whenever the file changes.
- An integration test (`DevelopmentDatasetIT`, `DemoDatasetIT`, `PerformanceDatasetIT`) loads it on
  its own PostGIS container and fails if it no longer fits the schema or the lifecycle rules
  ([ADR-0020](adr/0020-incident-lifecycle-transitions.md)).

### When the data reloads

- Restarting the backend keeps everything, including what you created yourself.
- When the dataset file changes (you edit it, or you pull a change to it), the next start runs it
  again: it deletes every incident and what belongs to it, yours too, and inserts the dataset
  again, with numeric keys from 1. The users of the dataset are updated in place by their fixed
  public ids; users you signed up yourself stay.
- Each developer has their own database: what you create or delete never reaches your teammates.
- Restarting is not enough to undo your changes, because the file did not change. To start again
  from the dataset, reset the database and start with the profile.

### One profile at a time

> [!WARNING]
> Never activate two data profiles together: each one empties the incident data before inserting
> its own.

- A database that loaded a dataset does not start without its profile: Flyway finds that the
  repeatable migration was applied but is no longer among its migrations, and fails with
  *Migrations have failed validation*. To leave a profile, or to switch to another, reset the
  database first.

### Change a dataset

- Any change to the file, even to a comment, reloads the dataset on the next start of every
  teammate who uses that profile. Change it only when the data needs it.
- Give every new row of a table with a public id a fixed `public_id` that follows the scheme
  described at the top of its file, and point its foreign keys to the numeric keys of those rows
  through their public ids, as the file does.
- Never delete a user of a dataset: set `enabled = false`, because other records may still point to
  it.
- Do not write `${` in the file: Flyway would read it as a placeholder. Only the placeholders the
  profile defines on purpose, such as `${demo_password}` or `${perf_incidents}`, may appear.
