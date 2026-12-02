-- The audit read (RF18, #355): one view over audit_log and the changes the incidents module
-- already records, so an auditor reads who did what from one place without a second copy of the
-- data. GET /audit-entries reads this view; audit_log stays the only table the audit writes.
--
-- Branches:
--   audit_log     every entry as written, classification changes included.
--   status_change one entry per row. ASSIGN_INCIDENT when the new status is ASSIGNED,
--                 REQUEST_INCIDENT_INFORMATION for a request for information (it keeps the status
--                 REPORTED, so it is no status change), else CHANGE_INCIDENT_STATUS (the creation,
--                 with no previous status, is one of them). The assignment and the status are one
--                 row, so an assignment is one entry, and its details hold the status change too.
--   comment       COMMENT_INCIDENT, with only the internal flag: the text is never in the view.
-- Each status_change branch returns its action as a literal, so a filter by action is decided for
-- each branch before it is read, and the branches it excludes are not read. The details of the
-- derived entries hold no free text: the reason and the team show only as given or not.
--
-- public_id is unique across the branches (each one is a UUIDv7 of its own table) and is the key
-- of the entity that maps the view. Every branch casts its columns to the same types.
--
-- The four actions the view derives are never written to audit_log, so a row of audit_log with
-- one of them would show twice: the CHECK refuses it. The comments a derived entry reads are as
-- unchangeable as the status changes (V17): an edit or a delete would rewrite the audit. Like V17,
-- TRUNCATE stays allowed for the datasets.
ALTER TABLE audit_log
    ADD CONSTRAINT ck_audit_log_not_derived
        CHECK (action NOT IN ('CHANGE_INCIDENT_STATUS', 'ASSIGN_INCIDENT', 'REQUEST_INCIDENT_INFORMATION',
                              'COMMENT_INCIDENT'));

CREATE FUNCTION comment_reject_change() RETURNS trigger
    LANGUAGE plpgsql AS
$$
BEGIN
    RAISE EXCEPTION 'comment is append-only: % is not allowed', TG_OP;
END;
$$;

CREATE TRIGGER comment_unchangeable
    BEFORE UPDATE OR DELETE ON comment
    FOR EACH ROW EXECUTE FUNCTION comment_reject_change();

-- A view is bound to the columns of its tables: before a migration alters a column that this view
-- reads (type, rename, drop), it must DROP VIEW audit_entry and create it again.

CREATE VIEW audit_entry AS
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
WHERE sc.new_status <> 'ASSIGNED'
  AND (sc.associated_data ->> 'action') IS DISTINCT FROM 'INFORMATION_REQUESTED'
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

-- The newest-first page of each branch and the period filter read these in order. The two on
-- incident ids already exist for status_change (V25); comment had none. Measured with EXPLAIN
-- (ANALYZE, BUFFERS) on the perf dataset: docs/datasets.md, "Audit view".
CREATE INDEX ix_audit_log_instant ON audit_log (instant);
CREATE INDEX ix_status_change_instant ON status_change (instant);
CREATE INDEX ix_comment_created_at ON comment (created_at);
CREATE INDEX ix_comment_incident_id ON comment (incident_id);
