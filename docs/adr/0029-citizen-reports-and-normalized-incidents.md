# ADR-0029: Keep each citizen report apart, linked to one normalized incident that operators merge into

- **Status:** Accepted
- **Decision Makers:** Project Team
- **Date:** 2026-12-03 (proposed on 2026-11-30)
- **Design document:** None. The product owner closed DD-002 (#334) on 2026-11-25: design
  documents cover only the move to services, and the team decides this change of the core here.
  The options and the reasoning of its draft are restated in this ADR.
- **Amends:** [ADR-0020](0020-incident-lifecycle-transitions.md): one final status, `MERGED`, and
  one transition, `MERGE` (see *Change to ADR-0020*).

## Context

Every citizen report is an incident today. Ten citizens who report the same broken streetlight give
staff ten incidents to classify, assign and resolve. The final delivery requires one normalized
incident per real problem, with each report traceable to it, built in the core before the services
(#326, [requirements](../requirements.md#-final-delivery); RF16 is *No*).

**What the code does now** (`main` at `0aeda48`):

- `POST /incidents` creates one `incident` row per report, with the citizen as
  `incident.reporter_id` (`IncidentReportService`). The same row holds what the citizen sent
  (title, description, position, optional category) and what staff manage (status, priority and its
  reason, assignments, comments, history, `version`).
- A citizen reads only the incidents whose reporter they are (`IncidentReadAccess.visibleTo`), in a
  response without the staff fields (`IncidentResponse.Citizen`). Staff responses carry no data of
  the reporter.
- Photos are `attachment` rows of the incident with their uploader. Staff upload photos too; a
  citizen adds photos only while the incident is `REPORTED` and sees only their own (#284,
  [security guide](../security.md#-permission-matrix)).
- A report sent again with the same `Idempotency-Key` returns the first incident (#289); the key
  and the hash of the request are columns of `incident`, unique per reporter (`V18`).
- The location is a `location` row of the incident, with a GiST index on its coordinates (`V3`).
- The lifecycle is the table of ADR-0020 (`IncidentTransition` in the backend,
  `INCIDENT_TRANSITIONS` in `frontend/packages/domain`): eight statuses, ten transitions, one
  `status_change` per transition in the same transaction. `status_change` and `audit_log` refuse
  updates and deletes (`V8`, `V17`).
- Every table has a numeric key, and the rows that leave the database a UUID `public_id` (`V25`,
  #369).
- Nothing detects or suggests duplicates.

**The requirement and the invariants.** The product owner's rule is that a report of a problem
that already has an incident is attached to it instead of creating a duplicate, and that the
incident lists every citizen who reported it (#333). Whether two reports are the same problem is
uncertain until someone checks it, and `AGENTS.md` does not let the system confirm it alone.

**How this ADR reads the requirement.** Read literally, no duplicate incident is ever created, and
staff see who reported the problem. This ADR reads it differently, and the difference is the
client's to accept:

- *Instead of creating a duplicate*: a report of a known problem still opens its own incident,
  until an operator merges it; once merged, it is worked on only in the incident that remains.
- *Lists every citizen who reported it*: the incident lists every report, each linked to its
  citizen in the database, and staff keep not seeing who the citizens are, as today.

**Agreement of the product owner:** agreed on 2026-12-01 in #333, with both readings above.

**Constraints** (`AGENTS.md`, section 3): a duplicate suggestion never blocks a new report; a
duplicate is only joined by someone with permission, with a reason and history; an uncertain match
is never confirmed silently; nothing removes history; the citizen never sees internal notes or
another person's data. Merged migrations are never edited
([ADR-0014](0014-database-migrations-flyway.md)).

**Question:** How are the reports of several citizens about the same problem unified into one
incident, who decides that two reports are the same problem, and what happens to the history, the
lifecycle and what each citizen sees?

## Decision

**A `report` entity holds what the citizen sent, and belongs to one normalized `incident`, which
holds what staff manage** (option A below). Every new report still opens its own incident, as
today, and is attached to the right one when staff confirm it is the same problem: an **operator
merges** an incident into another one, with a reason; the merged incident ends
in a new final status, `MERGED`, and its reports move to the incident that remains. The system only
**suggests** candidates, when an operator asks; it never merges on its own and never slows a report.

### The model

| Data | Owner | Note |
|---|---|---|
| Citizen (today `incident.reporter_id`) | Report | The incident reaches its citizens through its reports. |
| Title and description | Report, copied to the incident when the report opens it | Staff keep reading the incident's own; each report keeps its citizen's text. |
| Position and accuracy as sent | Report | The incident keeps its `location` row (address, district), from the report that opened it. |
| Category | Incident | The category the citizen chose is kept in the report as sent. |
| Time | Both | The report's is when it was sent; the incident's is when it was opened. |
| `Idempotency-Key` and request hash | Report | They identify what the citizen sent. |
| Status, priority, assignments, comments, history, `version` | Incident | Unchanged. |
| Photos | Report for the citizen's, incident for staff's | `attachment.report_id`, empty for a staff upload. |

- `report` has a numeric key and a UUIDv7 `public_id`, like every published table since #369,
  plus `incident_id` (the incident it belongs to now) and `origin_incident_id` (the incident it
  opened, never changed).
- `incident.merged_into_id` points to the incident it was merged into; it is set only when the
  status is `MERGED`.

### The merge

`POST /incidents/{incidentId}/merge` merges incident B (the path) into incident A
(`targetIncidentId` in the body), in one transaction. The action is a sub-resource of B because B
is the incident whose status changes, as every domain action of ADR-0020 is a sub-resource of the
incident it moves. The body carries the two versions the operator read: `version` for B, as in
every action of ADR-0020 (`IncidentActionRequest`), and `targetVersion` for A.

1. **Who:** `MUNICIPAL_OPERATOR` or `ADMINISTRATOR`, with a required **reason**.
2. **Lock** A and B in the order of their keys, so two merges in opposite directions cannot
   deadlock, and check both versions the operator saw.
3. **Status rules:** B is `REPORTED` or `VALIDATED`, so no assignment or work is lost; A is
   `REPORTED`, `VALIDATED`, `ASSIGNED`, `IN_PROGRESS` or `REOPENED`. An incident already `RESOLVED`
   is not a target: a new report of it may mean the problem is back, and the operator reopens A or
   keeps the report apart. The target must be another incident: that is required data, checked
   with the reason, not a status rule.
4. **Reports:** every report of B, including those B got from earlier merges, moves to A, with
   the citizens' photos of those reports: their `attachment.incident_id` becomes A, so every read
   of the photos of an incident keeps working by incident. B keeps its own history, comments,
   staff photos, context and location.
5. **History of B:** transition `MERGE` to `MERGED`, with the reason, `merged_into_id = A`, and A
   and the moved reports in `associated_data`.
6. **History of A:** one `status_change` that keeps its status, with
   `associated_data.action = REPORTS_MERGED`, the reason and B, created with
   `visible_to_citizen = false`, so the citizen's history of A leaves it out
   (`IncidentQueryService.history`). It is the first internal entry: today `StatusChange` sets
   the flag to `true` in its only constructor, because every transition of ADR-0020 is visible to
   the citizen, so #336 adds a second package-private path for an internal entry, used only by
   `Incident` for this one. Its status pair may be the same as another entry's, for example
   `ASSIGNED → ASSIGNED` like a reassignment (ADR-0020) or `REPORTED → REPORTED` like an
   information request, so nothing reads the pair alone to know what happened: the staff history
   tells the entries apart by `associated_data.action` (#338).

7. **Audit:** one `audit_log` entry `MERGE_INCIDENT` on B, with A and the reason in its details,
   which the audit service (#353) receives like any other change.

The errors follow the order and the codes of ADR-0020, and none of them changes anything:

- `403` for a role that never merges;
- `404` if B or A does not exist or the caller cannot see it;
- `409 CONCURRENT_MODIFICATION` if `version` or `targetVersion` is stale;
- `409 INVALID_TRANSITION` if a status rule of step 3 forbids it: B is not `REPORTED` or
  `VALIDATED` (also when B is already `MERGED`), or A is not one of the statuses of a target;
- `422` for missing or invalid data: no reason, no `targetIncidentId`, `version` or
  `targetVersion`, or a target equal to B.

#340 T9 follows these codes: a broken status rule gets `409`, invalid data `422`.

A merge answers `200` with B, now `MERGED` and pointing to A, as every action of ADR-0020 answers
with its incident. It takes no `Idempotency-Key`, like the other actions of ADR-0020: a second
submission of the same merge carries the version of B read before the first one, so it gets
`409 CONCURRENT_MODIFICATION` and changes nothing, and the client reloads B and shows it merged.
No key or result has to be stored, and a double submission still makes one merge (#340 T11).

**Photos after a merge.** A citizen adds photos to their report only while the incident it
belongs to now is `REPORTED` (`EvidenceService`): once the report is in A, A's status decides, and
the old path of B, now `MERGED`, refuses them as it refuses any status other than `REPORTED`
today. A merge may leave A with more photos than the limit per incident; the limit refuses new
uploads only.

**A merge is not undone** in this version. A wrong merge is fixed by staff handling the problem in
A. If A is later merged into C, every report of A, those that came from B included, moves to C,
and B still points to A, so the chain B → A → C stays readable.

### Change to ADR-0020

The table of ADR-0020 gets one row, built in #336, and `MERGED` joins
`REJECTED` and `CLOSED` as a final status:

| From | To | Domain action (sub-resource) | Who | Required data | Citizen sees |
|---|---|---|---|---|---|
| `REPORTED`, `VALIDATED` | `MERGED` | `POST /incidents/{incidentId}/merge` (on the merged incident) | Operator | Target incident, the versions of both incidents, reason | *Joined to another report of the same problem*; never the reason |

The `CHECK` constraints of `incident.status`, `status_change.previous_status` and
`status_change.new_status` get `MERGED`; `IncidentStatus`, `IncidentTransition`, the contract and
`INCIDENT_TRANSITIONS` get the status and the transition. The web derives `FINAL_STATUSES` and
`OPEN_STATUSES` from that table, so a merged incident leaves the map by itself: its default filters
are the open statuses. Any list whose filters include `MERGED` still shows it, such as the inbox
after *Clear filters*, which lists every incident; #338 decides how the web shows a merged incident
there.

`MERGED` also joins `REJECTED` and `CLOSED` in the rule of ADR-0020 on classification: the
category and the priority of a merged incident cannot change (`PATCH /incidents/{incidentId}`
answers as it does for those two statuses), so a merged incident never moves the statistics by
category. #336 adds `MERGED` to `Incident.checkClassifiable`. Only A, which keeps the reports, is
classified from then on.

The counts and lists of ADR-0020 that change with it (updated there in #485):

- *64 origin/destination pairs between the eight states, 10 allowed, 54 forbidden* becomes 81
  pairs between nine states, 11 allowed and 70 forbidden.
- *`REJECTED` and `CLOSED` are final* becomes three final statuses: `REJECTED`, `CLOSED` and
  `MERGED`. The state diagram gets `MERGED` and its arrow from `REPORTED` and `VALIDATED`.
- *Four transitions require a reason* becomes five: the table of required reasons gets a row
  *Merge*, with *Reason*, seen by staff only (the citizen sees the fixed entry above).
- The rule on classification lists `MERGED` with `REJECTED` and `CLOSED`, as said above.




### What each person sees

- **The citizen** reads their own reports (`report.reporter_id`); another citizen's report answers
  `404`, as an incident does today. A report shows what they sent and the status, category and dates
  of the incident it belongs to now. Its timeline is the citizen view of the history of every
  incident it belonged to, each while it belonged to it: its origin incident until the merge, one
  entry *Joined to another report of the same problem*, then the next incident. From the history of
  A before the merge the citizen sees only the current status, not the reasons, which were written
  for A's own citizen. No citizen response carries another report, the incident's title or
  description, the reason of a merge, or any staff field.
- **Staff** see the incident with all its reports (text, position, time and photos), paginated
  (#360), and never the identity of the citizens, as today. The link to each citizen stays in the
  database for the notifications (#373). A merged incident shows the incident it was merged into.
- **The statistics** keep counting incidents; a merged incident counts under `MERGED`, so the open
  counts stop counting a problem twice. Counting reports is left to the analyst dashboard when it
  asks for it.

### The suggestion

`GET /incidents/{incidentId}/merge-suggestions`, for operators and administrators, lists the
incidents this one may be merged into, closest first, up to a configured number:

- **Which incident asks:** only one that can be merged, `REPORTED` or `VALIDATED`. Any other gets an
  empty list, because nothing can be merged from it.
- **Which incidents it lists:** the valid targets of the merge, other than itself: `REPORTED`,
  `VALIDATED`, `ASSIGNED`, `IN_PROGRESS` or `REOPENED`; never `RESOLVED` or a final status.
- **Distance:** between the coordinates of their `location` rows, within a configured distance.
- **Window:** a candidate's `reported_at` is at most a configured number of days before or after
  the `reported_at` of the incident that asks.

It runs only when an operator asks, from an incident, never while a citizen reports, so it cannot
block, delay or change a report. If it fails, the detail shows the rest and the operator can still
merge into an incident they find by searching.

**The values** are owned by this ADR, as configuration with these defaults: 50 m, 30 days and 5
candidates (`urbanpulse.incidents.merge-suggestions` in `application.yaml`, which a deployment
changes with the `MERGE_SUGGESTIONS_*` variables of the [deployment guide](../deployment.md)). #340
takes them from this ADR. #337 measured them on the `perf` data and kept them: 89% of the incidents that can be
merged get at least one suggestion, the incident with the most candidates has 43, of which the
closest five are listed, and the query takes about 2 ms through the GiST index of `location`
([datasets](../datasets.md#merge-suggestions)).

### The contract and the migration

- **Citizen resource:** the citizen's operations move to `/reports` (report, list, read, timeline,
  photos), with the same body and `Idempotency-Key` as today's `POST /incidents`. The citizen
  operations under `/incidents` keep working for one release, `POST /incidents` creating a report
  too, so the installed mobile app does not break; they are removed once the app reads `/reports`
  (#339). The exact schemas enter `docs/api/openapi.yml` first, in #336.
- **A retry after a merge.** A retry is found through the report that holds the key, and answers
  with what the first answer named: `POST /reports` with that report, which shows the status of
  the incident it belongs to now (A); the old `POST /incidents` with the incident the report opened
  (`origin_incident_id`, B), in its current state: `MERGED` and pointing to A. A retry never
  answers with A in the old operation, because the installed app keeps the id of the first answer,
  and it never creates a report or an incident again.

- **Migration** (expand, then contract). One Flyway migration:
  - creates `report` and inserts one report per incident from its reporter, title, description,
    position, category, time, idempotency key and request hash (`idempotency_request_hash`, which
    `V18` requires with the key), with `incident_id = origin_incident_id`, so a retry of a report
    sent before the migration is still told apart from a different report with the same key;

  - adds `attachment.report_id` and updates it on the photos each incident's reporter uploaded;
  - adds `incident.merged_into_id`;
  - replaces the `CHECK` constraints of `incident.status`, `status_change.previous_status` and
    `status_change.new_status` (`V3`) with ones that include `MERGED`;
  - adds the indexes of the new reads.

  It updates rows of `attachment` and replaces constraints, but neither updates nor deletes a row
  of `status_change` or `audit_log`, so the triggers of `V8` and `V17` stay on and do not change.
- **Until the contract migration**, new code writes `incident.reporter_id` (`NOT NULL`, `V3`) with
  the citizen of the report that opens the incident, and a merge never changes it; nothing reads
  it for access any more, which goes through `report`. The idempotency key and hash are written
  and looked up only in `report`, unique per citizen; the columns of `incident` stay empty on new
  incidents, which `V18` allows. A later migration drops `incident.reporter_id` and those columns
  once no code reads them.

## Considered Options

- **A. A `report` entity linked to one `incident`; staff merge** — Selected. It is the only option
  where the incident staff manage is really one entity and every report keeps its data and its
  citizen. A report without duplicates works exactly as today. It costs a new table, a migration
  and a change of the citizen contract, and amends ADR-0020.
- **B. Incidents linked to a parent incident (`parent_incident_id`)** — Rejected. The migration only
  adds a column, but each child keeps its own status, priority and assignments, so staff still have
  N incidents unless every screen hides the children, and ADR-0020 must say what a child may do. It
  unifies in the screens, not in the model.
- **C. A "duplicate of" mark on a rejected incident** — Rejected. It is the smallest change, but the
  citizen sees *Rejected* for a real problem, and the reports' data stays out of the incident that
  is worked on: it does not normalize.
- **D. As A, but the citizen picks an existing incident near them when reporting** — Rejected for
  now. The duplicate is never created, but the citizen would see other incidents near them, whose
  titles are other citizens' text; a wrong pick joins two problems with no staff check, against
  `AGENTS.md`; and reporting gets one more step. It can be added on top of A if the client asks.
- **E. The system merges by itself above a threshold of distance and time** — Rejected. An
  uncertain match would be confirmed silently (`AGENTS.md`), and similarity by meaning (RF20) is out
  of the final delivery.
- **Merging into a `RESOLVED` incident, and undoing a merge** — Left out of this version: each needs
  rules and history of its own, and no requirement asks for them.

## Consequences

- **Positives:**
  - Staff classify, assign and resolve each real problem once, and see every report of it.
  - Every report keeps its text, position, photos and citizen, also after one or several merges.
  - Each citizen keeps following their own report and never sees *Rejected* for a real problem.
  - Every merge has an actor, a time and a reason in both histories and in the audit, and nothing is
    deleted or updated in the history.
  - Reporting does one more insert in the same transaction and no suggestion query: its time and its
    failures do not change.
- **Negatives:**
  - A migration of every incident, and a contract change for both clients, with two sets of citizen
    paths for one release.
  - Duplicates exist until an operator merges them.
  - A duplicate found after assigning it, or a merge done by mistake, is handled by hand.
  - Once the first incident is `MERGED`, a backend from before #336 meets a status it does not know:
    rolling back after that needs the database backup
    ([deployment guide](../deployment.md#-back-up-and-restore)).
  - ADR-0020 has one more status and transition to test in every client.

## How it will be evaluated

- **Metric:** the cases of #340, run in the pull requests of #336 to #339; the migration run on the
  `perf` dataset (100,000 incidents) comparing reports, photos, history entries and links before and
  after; the suggestion query plan on the `perf` data (#337); the p95 of reporting in the load test
  of [ADR-0023](0023-load-test-observability.md) before and after #336.
- **Threshold:** every case of #340 passes; after the migration every incident has exactly one
  report and no photo, history entry or link is lost; the suggestion uses the GiST index of
  `location`; the p95 of reporting is no worse than before #336.
- **Review:** when #336 is merged; and if the client asks for the citizen to choose the incident
  (option D), for undoing a merge, or for merging into a resolved incident.

## Links Related

- Issue #335 (this ADR); #333 (the feature); #336 (backend, contract and migration), #337
  (suggestion), #338 (web), #339 (mobile), #340 (tests); #334 (the withdrawn DD-002); #326 (the
  final-delivery requirements); #369 (numeric keys); #289 (idempotent reports); #284 (photos of a
  report); #353 (audit service); #373 (notifications to the citizen); #360 (pagination)
- [ADR-0010: Start with a modular monolith](0010-modular-monolith.md)
- [ADR-0014: Versioned database migrations with Flyway](0014-database-migrations-flyway.md)
- [ADR-0020: Incident lifecycle transitions](0020-incident-lifecycle-transitions.md)
- [ADR-0023: See the load tests in Grafana, with the backend's metrics from
  Micrometer](0023-load-test-observability.md)
- C4 model: no container or component changes. #336 adds the reports and the merge to the
  description of the `incidents` component in `docs/architecture/workspace.dsl`.
