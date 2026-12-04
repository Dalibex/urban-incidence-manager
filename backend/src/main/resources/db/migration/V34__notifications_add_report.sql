-- The report each notification is about (#373, ADR-0031): the push carries the id of the citizen's
-- own report and of the incident that report opened, which the citizen can always read.
ALTER TABLE notification
    ADD COLUMN report_id bigint,
    ADD CONSTRAINT fk_notification_report FOREIGN KEY (report_id) REFERENCES report (id);

-- The backfill only acts on developer databases: V33 deletes every row on a deployment. It may pick
-- a report other than the one an older message names (it takes the oldest). A row whose recipient
-- has no report at all stops the migration at SET NOT NULL, on purpose: reset the local database.
-- a. The recipient's oldest report in the incident of the notification.
UPDATE notification n
SET report_id = (SELECT r.id FROM report r
                 WHERE r.reporter_id = n.recipient_id AND r.incident_id = n.incident_id
                 ORDER BY r.reported_at, r.id LIMIT 1)
WHERE n.report_id IS NULL;

-- b. A merge notice: its incident is the merged one, whose reports moved away.
UPDATE notification n
SET report_id = (SELECT r.id FROM report r
                 WHERE r.reporter_id = n.recipient_id AND r.origin_incident_id = n.incident_id
                 ORDER BY r.reported_at, r.id LIMIT 1)
WHERE n.report_id IS NULL;

-- c. An incident merged twice: the recipient's oldest report anywhere.
UPDATE notification n
SET report_id = (SELECT r.id FROM report r
                 WHERE r.reporter_id = n.recipient_id
                 ORDER BY r.reported_at, r.id LIMIT 1)
WHERE n.report_id IS NULL;

ALTER TABLE notification ALTER COLUMN report_id SET NOT NULL;
