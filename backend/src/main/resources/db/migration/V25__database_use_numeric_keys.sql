-- Numeric internal keys (#369). Every table gets a bigint identity key and every foreign key
-- points to it. The tables whose id leaves the database (the API publishes it as `id`) keep their
-- current UUID as `public_id`, so every link and bookmark still works; new public ids are UUIDv7.
-- The rest drop their UUID.
--
-- Publish their id: users, category, department, incident, status_change, assignment, comment,
-- attachment, audit_log, and refresh_token, whose id is the `sid` of every access token (ADR-0004).
-- Only internal: mfa_challenges, location, urban_context, external_observation, urban_asset,
-- incident_asset, data_source_config, notification.
--
-- audit_log.target_id is not a foreign key: it keeps the public id of the user or incident the
-- entry is about, the id that left the database, also once that record no longer exists.
--
-- Flyway runs the whole file in one transaction: if any statement fails, nothing changes.

-- 1. The append-only triggers refuse the UPDATE that fills the new foreign keys of audit_log and
--    status_change. They are turned off only inside this transaction and turned on again at the end.
ALTER TABLE audit_log DISABLE TRIGGER audit_log_append_only;
ALTER TABLE status_change DISABLE TRIGGER status_change_unchangeable;

-- 2. The new key of every table, numbered by the database for the existing rows.
ALTER TABLE users                ADD COLUMN new_id bigint GENERATED ALWAYS AS IDENTITY;
ALTER TABLE refresh_token        ADD COLUMN new_id bigint GENERATED ALWAYS AS IDENTITY;
ALTER TABLE audit_log            ADD COLUMN new_id bigint GENERATED ALWAYS AS IDENTITY;
ALTER TABLE mfa_challenges       ADD COLUMN new_id bigint GENERATED ALWAYS AS IDENTITY;
ALTER TABLE category             ADD COLUMN new_id bigint GENERATED ALWAYS AS IDENTITY;
ALTER TABLE department           ADD COLUMN new_id bigint GENERATED ALWAYS AS IDENTITY;
ALTER TABLE incident             ADD COLUMN new_id bigint GENERATED ALWAYS AS IDENTITY;
ALTER TABLE location             ADD COLUMN new_id bigint GENERATED ALWAYS AS IDENTITY;
ALTER TABLE status_change        ADD COLUMN new_id bigint GENERATED ALWAYS AS IDENTITY;
ALTER TABLE assignment           ADD COLUMN new_id bigint GENERATED ALWAYS AS IDENTITY;
ALTER TABLE comment              ADD COLUMN new_id bigint GENERATED ALWAYS AS IDENTITY;
ALTER TABLE attachment           ADD COLUMN new_id bigint GENERATED ALWAYS AS IDENTITY;
ALTER TABLE urban_context        ADD COLUMN new_id bigint GENERATED ALWAYS AS IDENTITY;
ALTER TABLE external_observation ADD COLUMN new_id bigint GENERATED ALWAYS AS IDENTITY;
ALTER TABLE urban_asset          ADD COLUMN new_id bigint GENERATED ALWAYS AS IDENTITY;
ALTER TABLE incident_asset       ADD COLUMN new_id bigint GENERATED ALWAYS AS IDENTITY;
ALTER TABLE data_source_config   ADD COLUMN new_id bigint GENERATED ALWAYS AS IDENTITY;
ALTER TABLE notification         ADD COLUMN new_id bigint GENERATED ALWAYS AS IDENTITY;

-- 3. The new value of every foreign key, read from the row it points to.
ALTER TABLE refresh_token ADD COLUMN new_user_id bigint;
UPDATE refresh_token t SET new_user_id = p.new_id FROM users p WHERE p.id = t.user_id;

ALTER TABLE audit_log ADD COLUMN new_actor_id bigint;
UPDATE audit_log t SET new_actor_id = p.new_id FROM users p WHERE p.id = t.actor_id;

ALTER TABLE mfa_challenges ADD COLUMN new_user_id bigint;
UPDATE mfa_challenges t SET new_user_id = p.new_id FROM users p WHERE p.id = t.user_id;

ALTER TABLE incident
    ADD COLUMN new_reporter_id        bigint,
    ADD COLUMN new_priority_setter_id bigint,
    ADD COLUMN new_category_id        bigint;
UPDATE incident t SET new_reporter_id = p.new_id FROM users p WHERE p.id = t.reporter_id;
UPDATE incident t SET new_priority_setter_id = p.new_id FROM users p WHERE p.id = t.priority_setter_id;
UPDATE incident t SET new_category_id = p.new_id FROM category p WHERE p.id = t.category_id;

ALTER TABLE location ADD COLUMN new_incident_id bigint;
UPDATE location t SET new_incident_id = p.new_id FROM incident p WHERE p.id = t.incident_id;

ALTER TABLE status_change
    ADD COLUMN new_incident_id bigint,
    ADD COLUMN new_actor_id    bigint;
UPDATE status_change t SET new_incident_id = p.new_id FROM incident p WHERE p.id = t.incident_id;
UPDATE status_change t SET new_actor_id = p.new_id FROM users p WHERE p.id = t.actor_id;

ALTER TABLE assignment
    ADD COLUMN new_incident_id   bigint,
    ADD COLUMN new_department_id bigint,
    ADD COLUMN new_technician_id bigint;
UPDATE assignment t SET new_incident_id = p.new_id FROM incident p WHERE p.id = t.incident_id;
UPDATE assignment t SET new_department_id = p.new_id FROM department p WHERE p.id = t.department_id;
UPDATE assignment t SET new_technician_id = p.new_id FROM users p WHERE p.id = t.technician_id;

ALTER TABLE comment
    ADD COLUMN new_incident_id bigint,
    ADD COLUMN new_author_id   bigint;
UPDATE comment t SET new_incident_id = p.new_id FROM incident p WHERE p.id = t.incident_id;
UPDATE comment t SET new_author_id = p.new_id FROM users p WHERE p.id = t.author_id;

ALTER TABLE attachment
    ADD COLUMN new_incident_id bigint,
    ADD COLUMN new_comment_id  bigint,
    ADD COLUMN new_uploader_id bigint;
UPDATE attachment t SET new_incident_id = p.new_id FROM incident p WHERE p.id = t.incident_id;
UPDATE attachment t SET new_comment_id = p.new_id FROM comment p WHERE p.id = t.comment_id;
UPDATE attachment t SET new_uploader_id = p.new_id FROM users p WHERE p.id = t.uploader_id;

ALTER TABLE urban_context ADD COLUMN new_incident_id bigint;
UPDATE urban_context t SET new_incident_id = p.new_id FROM incident p WHERE p.id = t.incident_id;

ALTER TABLE external_observation ADD COLUMN new_urban_context_id bigint;
UPDATE external_observation t SET new_urban_context_id = p.new_id
FROM urban_context p WHERE p.id = t.urban_context_id;

ALTER TABLE incident_asset
    ADD COLUMN new_incident_id    bigint,
    ADD COLUMN new_urban_asset_id bigint;
UPDATE incident_asset t SET new_incident_id = p.new_id FROM incident p WHERE p.id = t.incident_id;
UPDATE incident_asset t SET new_urban_asset_id = p.new_id FROM urban_asset p WHERE p.id = t.urban_asset_id;

ALTER TABLE notification
    ADD COLUMN new_incident_id  bigint,
    ADD COLUMN new_recipient_id bigint;
UPDATE notification t SET new_incident_id = p.new_id FROM incident p WHERE p.id = t.incident_id;
UPDATE notification t SET new_recipient_id = p.new_id FROM users p WHERE p.id = t.recipient_id;

-- 4. The old foreign keys, before the keys they point to can change.
ALTER TABLE refresh_token        DROP CONSTRAINT fk_refresh_token_user;
ALTER TABLE audit_log            DROP CONSTRAINT fk_audit_log_actor;
ALTER TABLE mfa_challenges       DROP CONSTRAINT fk_mfa_challenges_user;
ALTER TABLE incident             DROP CONSTRAINT fk_incident_reporter,
                                 DROP CONSTRAINT fk_incident_priority_setter,
                                 DROP CONSTRAINT fk_incident_category;
ALTER TABLE location             DROP CONSTRAINT fk_location_incident;
ALTER TABLE status_change        DROP CONSTRAINT fk_status_change_incident,
                                 DROP CONSTRAINT fk_status_change_actor;
ALTER TABLE assignment           DROP CONSTRAINT fk_assignment_incident,
                                 DROP CONSTRAINT fk_assignment_department,
                                 DROP CONSTRAINT fk_assignment_technician;
ALTER TABLE comment              DROP CONSTRAINT fk_comment_incident,
                                 DROP CONSTRAINT fk_comment_author;
ALTER TABLE attachment           DROP CONSTRAINT fk_attachment_incident,
                                 DROP CONSTRAINT fk_attachment_comment,
                                 DROP CONSTRAINT fk_attachment_uploader;
ALTER TABLE urban_context        DROP CONSTRAINT fk_urban_context_incident;
ALTER TABLE external_observation DROP CONSTRAINT fk_external_observation_urban_context;
ALTER TABLE incident_asset       DROP CONSTRAINT fk_incident_asset_incident,
                                 DROP CONSTRAINT fk_incident_asset_urban_asset;
ALTER TABLE notification         DROP CONSTRAINT fk_notification_incident,
                                 DROP CONSTRAINT fk_notification_recipient;

-- 5. The indexes that end in the incident id, for a stable order, move to the new key.
DROP INDEX ix_incident_reported_at;
DROP INDEX ix_incident_status_reported_at;
DROP INDEX ix_incident_updated_at;
DROP INDEX ix_incident_status_priority_reported_at;

-- 6. The keys. A table that publishes its id keeps the UUID as public_id, with a unique index and
--    UUIDv7 for the rows the application does not insert itself (the datasets, native SQL).
ALTER TABLE users DROP CONSTRAINT users_pkey;
ALTER TABLE users RENAME COLUMN id TO public_id;
ALTER TABLE users ALTER COLUMN public_id SET DEFAULT uuidv7(),
                  ADD CONSTRAINT uq_users_public_id UNIQUE (public_id);
ALTER TABLE users RENAME COLUMN new_id TO id;
ALTER TABLE users ADD PRIMARY KEY (id);

ALTER TABLE audit_log DROP CONSTRAINT audit_log_pkey;
ALTER TABLE audit_log RENAME COLUMN id TO public_id;
ALTER TABLE audit_log ALTER COLUMN public_id SET DEFAULT uuidv7(),
                      ADD CONSTRAINT uq_audit_log_public_id UNIQUE (public_id);
ALTER TABLE audit_log RENAME COLUMN new_id TO id;
ALTER TABLE audit_log ADD PRIMARY KEY (id);

ALTER TABLE category DROP CONSTRAINT category_pkey;
ALTER TABLE category RENAME COLUMN id TO public_id;
ALTER TABLE category ALTER COLUMN public_id SET DEFAULT uuidv7(),
                     ADD CONSTRAINT uq_category_public_id UNIQUE (public_id);
ALTER TABLE category RENAME COLUMN new_id TO id;
ALTER TABLE category ADD PRIMARY KEY (id);

ALTER TABLE department DROP CONSTRAINT department_pkey;
ALTER TABLE department RENAME COLUMN id TO public_id;
ALTER TABLE department ALTER COLUMN public_id SET DEFAULT uuidv7(),
                       ADD CONSTRAINT uq_department_public_id UNIQUE (public_id);
ALTER TABLE department RENAME COLUMN new_id TO id;
ALTER TABLE department ADD PRIMARY KEY (id);

ALTER TABLE incident DROP CONSTRAINT incident_pkey;
ALTER TABLE incident RENAME COLUMN id TO public_id;
ALTER TABLE incident ALTER COLUMN public_id SET DEFAULT uuidv7(),
                     ADD CONSTRAINT uq_incident_public_id UNIQUE (public_id);
ALTER TABLE incident RENAME COLUMN new_id TO id;
ALTER TABLE incident ADD PRIMARY KEY (id);

ALTER TABLE status_change DROP CONSTRAINT status_change_pkey;
ALTER TABLE status_change RENAME COLUMN id TO public_id;
ALTER TABLE status_change ALTER COLUMN public_id SET DEFAULT uuidv7(),
                          ADD CONSTRAINT uq_status_change_public_id UNIQUE (public_id);
ALTER TABLE status_change RENAME COLUMN new_id TO id;
ALTER TABLE status_change ADD PRIMARY KEY (id);

ALTER TABLE assignment DROP CONSTRAINT assignment_pkey;
ALTER TABLE assignment RENAME COLUMN id TO public_id;
ALTER TABLE assignment ALTER COLUMN public_id SET DEFAULT uuidv7(),
                       ADD CONSTRAINT uq_assignment_public_id UNIQUE (public_id);
ALTER TABLE assignment RENAME COLUMN new_id TO id;
ALTER TABLE assignment ADD PRIMARY KEY (id);

ALTER TABLE comment DROP CONSTRAINT comment_pkey;
ALTER TABLE comment RENAME COLUMN id TO public_id;
ALTER TABLE comment ALTER COLUMN public_id SET DEFAULT uuidv7(),
                    ADD CONSTRAINT uq_comment_public_id UNIQUE (public_id);
ALTER TABLE comment RENAME COLUMN new_id TO id;
ALTER TABLE comment ADD PRIMARY KEY (id);

ALTER TABLE attachment DROP CONSTRAINT attachment_pkey;
ALTER TABLE attachment RENAME COLUMN id TO public_id;
ALTER TABLE attachment ALTER COLUMN public_id SET DEFAULT uuidv7(),
                       ADD CONSTRAINT uq_attachment_public_id UNIQUE (public_id);
ALTER TABLE attachment RENAME COLUMN new_id TO id;
ALTER TABLE attachment ADD PRIMARY KEY (id);

ALTER TABLE refresh_token DROP CONSTRAINT refresh_token_pkey;
ALTER TABLE refresh_token RENAME COLUMN id TO public_id;
ALTER TABLE refresh_token ALTER COLUMN public_id SET DEFAULT uuidv7(),
                          ADD CONSTRAINT uq_refresh_token_public_id UNIQUE (public_id);
ALTER TABLE refresh_token RENAME COLUMN new_id TO id;
ALTER TABLE refresh_token ADD PRIMARY KEY (id);

ALTER TABLE mfa_challenges DROP COLUMN id;
ALTER TABLE mfa_challenges RENAME COLUMN new_id TO id;
ALTER TABLE mfa_challenges ADD PRIMARY KEY (id);

ALTER TABLE location DROP COLUMN id;
ALTER TABLE location RENAME COLUMN new_id TO id;
ALTER TABLE location ADD PRIMARY KEY (id);

ALTER TABLE urban_context DROP COLUMN id;
ALTER TABLE urban_context RENAME COLUMN new_id TO id;
ALTER TABLE urban_context ADD PRIMARY KEY (id);

ALTER TABLE external_observation DROP COLUMN id;
ALTER TABLE external_observation RENAME COLUMN new_id TO id;
ALTER TABLE external_observation ADD PRIMARY KEY (id);

ALTER TABLE urban_asset DROP COLUMN id;
ALTER TABLE urban_asset RENAME COLUMN new_id TO id;
ALTER TABLE urban_asset ADD PRIMARY KEY (id);

ALTER TABLE incident_asset DROP COLUMN id;
ALTER TABLE incident_asset RENAME COLUMN new_id TO id;
ALTER TABLE incident_asset ADD PRIMARY KEY (id);

ALTER TABLE data_source_config DROP COLUMN id;
ALTER TABLE data_source_config RENAME COLUMN new_id TO id;
ALTER TABLE data_source_config ADD PRIMARY KEY (id);

ALTER TABLE notification DROP COLUMN id;
ALTER TABLE notification RENAME COLUMN new_id TO id;
ALTER TABLE notification ADD PRIMARY KEY (id);

-- 7. The foreign keys replace the old columns, with the same names, nullability and rules.
--    Dropping an old column also drops the indexes and unique constraints on it; step 8 restores them.
ALTER TABLE refresh_token DROP COLUMN user_id;
ALTER TABLE refresh_token RENAME COLUMN new_user_id TO user_id;
ALTER TABLE refresh_token
    ALTER COLUMN user_id SET NOT NULL,
    ADD CONSTRAINT fk_refresh_token_user FOREIGN KEY (user_id) REFERENCES users (id);

ALTER TABLE audit_log DROP COLUMN actor_id;
ALTER TABLE audit_log RENAME COLUMN new_actor_id TO actor_id;
ALTER TABLE audit_log
    ALTER COLUMN actor_id SET NOT NULL,
    ADD CONSTRAINT fk_audit_log_actor FOREIGN KEY (actor_id) REFERENCES users (id);

ALTER TABLE mfa_challenges DROP COLUMN user_id;
ALTER TABLE mfa_challenges RENAME COLUMN new_user_id TO user_id;
ALTER TABLE mfa_challenges
    ALTER COLUMN user_id SET NOT NULL,
    ADD CONSTRAINT fk_mfa_challenges_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;

ALTER TABLE incident
    DROP COLUMN reporter_id,
    DROP COLUMN priority_setter_id,
    DROP COLUMN category_id;
ALTER TABLE incident RENAME COLUMN new_reporter_id TO reporter_id;
ALTER TABLE incident RENAME COLUMN new_priority_setter_id TO priority_setter_id;
ALTER TABLE incident RENAME COLUMN new_category_id TO category_id;
ALTER TABLE incident
    ALTER COLUMN reporter_id SET NOT NULL,
    ADD CONSTRAINT fk_incident_reporter FOREIGN KEY (reporter_id) REFERENCES users (id),
    ADD CONSTRAINT fk_incident_priority_setter FOREIGN KEY (priority_setter_id) REFERENCES users (id),
    ADD CONSTRAINT fk_incident_category FOREIGN KEY (category_id) REFERENCES category (id);

ALTER TABLE location DROP COLUMN incident_id;
ALTER TABLE location RENAME COLUMN new_incident_id TO incident_id;
ALTER TABLE location
    ALTER COLUMN incident_id SET NOT NULL,
    ADD CONSTRAINT fk_location_incident FOREIGN KEY (incident_id) REFERENCES incident (id);

ALTER TABLE status_change
    DROP COLUMN incident_id,
    DROP COLUMN actor_id;
ALTER TABLE status_change RENAME COLUMN new_incident_id TO incident_id;
ALTER TABLE status_change RENAME COLUMN new_actor_id TO actor_id;
ALTER TABLE status_change
    ALTER COLUMN incident_id SET NOT NULL,
    ALTER COLUMN actor_id SET NOT NULL,
    ADD CONSTRAINT fk_status_change_incident FOREIGN KEY (incident_id) REFERENCES incident (id),
    ADD CONSTRAINT fk_status_change_actor FOREIGN KEY (actor_id) REFERENCES users (id);

ALTER TABLE assignment
    DROP COLUMN incident_id,
    DROP COLUMN department_id,
    DROP COLUMN technician_id;
ALTER TABLE assignment RENAME COLUMN new_incident_id TO incident_id;
ALTER TABLE assignment RENAME COLUMN new_department_id TO department_id;
ALTER TABLE assignment RENAME COLUMN new_technician_id TO technician_id;
ALTER TABLE assignment
    ALTER COLUMN incident_id SET NOT NULL,
    ALTER COLUMN department_id SET NOT NULL,
    ADD CONSTRAINT fk_assignment_incident FOREIGN KEY (incident_id) REFERENCES incident (id),
    ADD CONSTRAINT fk_assignment_department FOREIGN KEY (department_id) REFERENCES department (id),
    ADD CONSTRAINT fk_assignment_technician FOREIGN KEY (technician_id) REFERENCES users (id);

ALTER TABLE comment
    DROP COLUMN incident_id,
    DROP COLUMN author_id;
ALTER TABLE comment RENAME COLUMN new_incident_id TO incident_id;
ALTER TABLE comment RENAME COLUMN new_author_id TO author_id;
ALTER TABLE comment
    ALTER COLUMN incident_id SET NOT NULL,
    ALTER COLUMN author_id SET NOT NULL,
    ADD CONSTRAINT fk_comment_incident FOREIGN KEY (incident_id) REFERENCES incident (id),
    ADD CONSTRAINT fk_comment_author FOREIGN KEY (author_id) REFERENCES users (id);

ALTER TABLE attachment
    DROP COLUMN incident_id,
    DROP COLUMN comment_id,
    DROP COLUMN uploader_id;
ALTER TABLE attachment RENAME COLUMN new_incident_id TO incident_id;
ALTER TABLE attachment RENAME COLUMN new_comment_id TO comment_id;
ALTER TABLE attachment RENAME COLUMN new_uploader_id TO uploader_id;
ALTER TABLE attachment
    ALTER COLUMN incident_id SET NOT NULL,
    ALTER COLUMN uploader_id SET NOT NULL,
    ADD CONSTRAINT fk_attachment_incident FOREIGN KEY (incident_id) REFERENCES incident (id),
    ADD CONSTRAINT fk_attachment_comment FOREIGN KEY (comment_id) REFERENCES comment (id),
    ADD CONSTRAINT fk_attachment_uploader FOREIGN KEY (uploader_id) REFERENCES users (id);

ALTER TABLE urban_context DROP COLUMN incident_id;
ALTER TABLE urban_context RENAME COLUMN new_incident_id TO incident_id;
ALTER TABLE urban_context
    ALTER COLUMN incident_id SET NOT NULL,
    ADD CONSTRAINT fk_urban_context_incident FOREIGN KEY (incident_id) REFERENCES incident (id);

ALTER TABLE external_observation DROP COLUMN urban_context_id;
ALTER TABLE external_observation RENAME COLUMN new_urban_context_id TO urban_context_id;
ALTER TABLE external_observation
    ALTER COLUMN urban_context_id SET NOT NULL,
    ADD CONSTRAINT fk_external_observation_urban_context
        FOREIGN KEY (urban_context_id) REFERENCES urban_context (id);

ALTER TABLE incident_asset
    DROP COLUMN incident_id,
    DROP COLUMN urban_asset_id;
ALTER TABLE incident_asset RENAME COLUMN new_incident_id TO incident_id;
ALTER TABLE incident_asset RENAME COLUMN new_urban_asset_id TO urban_asset_id;
ALTER TABLE incident_asset
    ALTER COLUMN incident_id SET NOT NULL,
    ALTER COLUMN urban_asset_id SET NOT NULL,
    ADD CONSTRAINT fk_incident_asset_incident FOREIGN KEY (incident_id) REFERENCES incident (id),
    ADD CONSTRAINT fk_incident_asset_urban_asset FOREIGN KEY (urban_asset_id) REFERENCES urban_asset (id);

ALTER TABLE notification
    DROP COLUMN incident_id,
    DROP COLUMN recipient_id;
ALTER TABLE notification RENAME COLUMN new_incident_id TO incident_id;
ALTER TABLE notification RENAME COLUMN new_recipient_id TO recipient_id;
ALTER TABLE notification
    ALTER COLUMN incident_id SET NOT NULL,
    ALTER COLUMN recipient_id SET NOT NULL,
    ADD CONSTRAINT fk_notification_incident FOREIGN KEY (incident_id) REFERENCES incident (id),
    ADD CONSTRAINT fk_notification_recipient FOREIGN KEY (recipient_id) REFERENCES users (id);

-- 8. The unique constraints and indexes dropped with their columns, as V3 to V19 defined them.
ALTER TABLE location ADD CONSTRAINT uq_location_incident UNIQUE (incident_id);
ALTER TABLE urban_context ADD CONSTRAINT uq_urban_context_incident UNIQUE (incident_id);
ALTER TABLE incident
    ADD CONSTRAINT uq_incident_reporter_idempotency_key UNIQUE (reporter_id, idempotency_key);

CREATE INDEX ix_refresh_token_user_id ON refresh_token (user_id);
CREATE INDEX ix_incident_reporter_reported_at ON incident (reporter_id, reported_at DESC, id);
CREATE INDEX ix_incident_reported_at ON incident (reported_at DESC, id);
CREATE INDEX ix_incident_status_reported_at ON incident (status, reported_at DESC, id);
CREATE INDEX ix_incident_updated_at ON incident (updated_at DESC, id);
CREATE INDEX ix_incident_status_priority_reported_at
    ON incident (status, priority, reported_at DESC, id);
CREATE INDEX ix_assignment_active_technician ON assignment (technician_id, incident_id)
    WHERE is_active;
CREATE INDEX ix_assignment_active_department ON assignment (department_id, incident_id)
    WHERE is_active;
CREATE INDEX ix_assignment_incident_id ON assignment (incident_id);
CREATE INDEX ix_status_change_incident_id ON status_change (incident_id);
CREATE UNIQUE INDEX uq_attachment_incident_content_hash ON attachment (incident_id, content_hash);
CREATE INDEX ix_location_address_pending
    ON location (incident_id)
    WHERE address_status = 'PENDING';

-- 9. History is append-only again.
ALTER TABLE audit_log ENABLE TRIGGER audit_log_append_only;
ALTER TABLE status_change ENABLE TRIGGER status_change_unchangeable;
