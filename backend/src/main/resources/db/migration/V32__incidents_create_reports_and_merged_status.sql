-- Citizen reports and normalized incidents (ADR-0029, #336). Each report keeps what its citizen
-- sent, and belongs to one incident, the one staff manage. Every incident reported so far gets one
-- report, the one that opened it, so after this migration every incident has exactly one report
-- and nothing else changes. An operator later merges an incident into another one: the merged one
-- ends MERGED, pointing to the one that remains, and its reports move there.
--
-- It updates rows of attachment and replaces constraints and the audit view, but neither updates
-- nor deletes a row of status_change or audit_log, so the triggers of V8 and V17 stay on.
-- Flyway runs the whole file in one transaction: if any statement fails, nothing changes.

-- 1. The report. incident_id is the incident it belongs to now, origin_incident_id the one it
--    opened, which never changes. The position is the one the citizen sent; the incident keeps its
--    own location row (address, district), from the report that opened it. category_id is the
--    category as sent; for the reports created here it is the incident's category at the time of
--    the migration, the only one stored. The Idempotency-Key and the hash of the request move here
--    from incident (V18), unique per citizen as before.
CREATE TABLE report (
    id                       bigint                 GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    public_id                uuid                   NOT NULL DEFAULT uuidv7(),
    reporter_id              bigint                 NOT NULL,
    incident_id              bigint                 NOT NULL,
    origin_incident_id       bigint                 NOT NULL,
    category_id              bigint,
    title                    varchar                NOT NULL,
    description              text                   NOT NULL,
    coordinates              geography(Point, 4326) NOT NULL,
    accuracy                 double precision,
    reported_at              timestamptz            NOT NULL,
    idempotency_key          uuid,
    idempotency_request_hash varchar(64),
    CONSTRAINT uq_report_public_id UNIQUE (public_id),
    CONSTRAINT fk_report_reporter FOREIGN KEY (reporter_id) REFERENCES users (id),
    CONSTRAINT fk_report_incident FOREIGN KEY (incident_id) REFERENCES incident (id),
    CONSTRAINT fk_report_origin_incident FOREIGN KEY (origin_incident_id) REFERENCES incident (id),
    CONSTRAINT fk_report_category FOREIGN KEY (category_id) REFERENCES category (id),
    -- One report opens each incident.
    CONSTRAINT uq_report_origin_incident UNIQUE (origin_incident_id),
    CONSTRAINT uq_report_reporter_idempotency_key UNIQUE (reporter_id, idempotency_key),
    CONSTRAINT ck_report_idempotency_key_with_hash
        CHECK ((idempotency_key IS NULL) = (idempotency_request_hash IS NULL))
);

-- In the order of the incidents, so the UUIDv7 of the reports follow it.
INSERT INTO report (reporter_id, incident_id, origin_incident_id, category_id, title, description,
                    coordinates, accuracy, reported_at, idempotency_key, idempotency_request_hash)
SELECT i.reporter_id,
       i.id,
       i.id,
       i.category_id,
       i.title,
       i.description,
       l.coordinates,
       l.accuracy,
       i.reported_at,
       i.idempotency_key,
       i.idempotency_request_hash
FROM incident i
         JOIN location l ON l.incident_id = i.id
ORDER BY i.id;

-- The reports of an incident (staff), and the reports of a citizen, newest first. The citizen's
-- lookup by Idempotency-Key uses the index of uq_report_reporter_idempotency_key.
CREATE INDEX ix_report_incident_id ON report (incident_id, reported_at, id);
CREATE INDEX ix_report_reporter_reported_at ON report (reporter_id, reported_at DESC, id DESC);

-- 2. The citizens' photos belong to their report; a staff photo has none. A merge moves the photos
--    of the moved reports with them (attachment.incident_id), so every read by incident still
--    works.
ALTER TABLE attachment
    ADD COLUMN report_id bigint,
    ADD CONSTRAINT fk_attachment_report FOREIGN KEY (report_id) REFERENCES report (id);

UPDATE attachment a
SET report_id = r.id
FROM report r
         JOIN incident i ON i.id = r.origin_incident_id
WHERE a.incident_id = i.id
  AND a.uploader_id = i.reporter_id
  AND a.comment_id IS NULL;

CREATE INDEX ix_attachment_report_id ON attachment (report_id);

-- 3. The final status MERGED and the incident it points to (ADR-0020, amended by ADR-0029).
ALTER TABLE incident
    ADD COLUMN merged_into_id bigint,
    ADD CONSTRAINT fk_incident_merged_into FOREIGN KEY (merged_into_id) REFERENCES incident (id),
    DROP CONSTRAINT ck_incident_status,
    ADD CONSTRAINT ck_incident_status
        CHECK (status IN ('REPORTED', 'VALIDATED', 'REJECTED', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED',
                          'REOPENED', 'CLOSED', 'MERGED')),
    -- It points to another incident only when it is MERGED, and never to itself.
    ADD CONSTRAINT ck_incident_merged_into
        CHECK ((status = 'MERGED') = (merged_into_id IS NOT NULL) AND merged_into_id <> id);

ALTER TABLE status_change
    DROP CONSTRAINT ck_status_change_previous_status,
    ADD CONSTRAINT ck_status_change_previous_status
        CHECK (previous_status IN ('REPORTED', 'VALIDATED', 'REJECTED', 'ASSIGNED', 'IN_PROGRESS',
                                   'RESOLVED', 'REOPENED', 'CLOSED', 'MERGED')),
    DROP CONSTRAINT ck_status_change_new_status,
    ADD CONSTRAINT ck_status_change_new_status
        CHECK (new_status IN ('REPORTED', 'VALIDATED', 'REJECTED', 'ASSIGNED', 'IN_PROGRESS',
                              'RESOLVED', 'REOPENED', 'CLOSED', 'MERGED'));

-- 4. The audit view (V28). A merge is one MERGE_INCIDENT entry, which the incidents module writes
--    to audit_log with both incidents and the reason. The two status changes it makes (MERGED on
--    the merged incident, REPORTS_MERGED on the one that remains) are left out of the view, so
--    the merge is not shown three times, nor as an assignment or a status change of the incident
--    that keeps its status. Same columns as V28, so it is replaced in place.
CREATE OR REPLACE VIEW audit_entry AS
SELECT public_id::uuid        AS public_id,
       instant::timestamptz   AS instant,
       actor_id::bigint       AS actor_id,
       action::varchar        AS action,
       target_type::varchar   AS target_type,
       target_id::uuid        AS target_id,
       details::jsonb         AS details
FROM audit_log
UNION ALL
SELECT sc.public_id::uuid,
       sc.instant::timestamptz,
       sc.actor_id::bigint,
       'ASSIGN_INCIDENT'::varchar,
       'INCIDENT'::varchar,
       i.public_id::uuid,
       jsonb_build_object(
               'before', jsonb_strip_nulls(jsonb_build_object('status', sc.previous_status)),
               'after', jsonb_strip_nulls(jsonb_build_object(
                       'status', 'ASSIGNED',
                       'departmentId', sc.associated_data ->> 'departmentId',
                       'technicianId', sc.associated_data ->> 'technicianId',
                       'teamGiven', (sc.associated_data ->> 'team') IS NOT NULL)))::jsonb
FROM status_change sc
         JOIN incident i ON i.id = sc.incident_id
WHERE sc.new_status = 'ASSIGNED'
  AND (sc.associated_data ->> 'action') IS DISTINCT FROM 'REPORTS_MERGED'
UNION ALL
SELECT sc.public_id::uuid,
       sc.instant::timestamptz,
       sc.actor_id::bigint,
       'CHANGE_INCIDENT_STATUS'::varchar,
       'INCIDENT'::varchar,
       i.public_id::uuid,
       jsonb_build_object(
               'before', jsonb_strip_nulls(jsonb_build_object('status', sc.previous_status)),
               'after', jsonb_build_object(
                       'status', sc.new_status,
                       'reasonGiven', coalesce(sc.reason, '') <> ''))::jsonb
FROM status_change sc
         JOIN incident i ON i.id = sc.incident_id
WHERE sc.new_status NOT IN ('ASSIGNED', 'MERGED')
  AND (sc.associated_data ->> 'action') IS DISTINCT FROM 'INFORMATION_REQUESTED'
  AND (sc.associated_data ->> 'action') IS DISTINCT FROM 'REPORTS_MERGED'
UNION ALL
SELECT sc.public_id::uuid,
       sc.instant::timestamptz,
       sc.actor_id::bigint,
       'REQUEST_INCIDENT_INFORMATION'::varchar,
       'INCIDENT'::varchar,
       i.public_id::uuid,
       '{"before": {}, "after": {}}'::jsonb
FROM status_change sc
         JOIN incident i ON i.id = sc.incident_id
WHERE sc.new_status <> 'ASSIGNED'
  AND (sc.associated_data ->> 'action') = 'INFORMATION_REQUESTED'
UNION ALL
SELECT c.public_id::uuid,
       c.created_at::timestamptz,
       c.author_id::bigint,
       'COMMENT_INCIDENT'::varchar,
       'INCIDENT'::varchar,
       i.public_id::uuid,
       jsonb_build_object(
               'before', '{}'::jsonb,
               'after', jsonb_build_object('internal', NOT c.visible_to_citizen))::jsonb
FROM comment c
         JOIN incident i ON i.id = c.incident_id;
