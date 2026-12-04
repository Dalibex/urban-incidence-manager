-- Development dataset (#83). Loaded only by the dev profile (application-dev.yaml), never in
-- production. Flyway runs it again whenever this file changes (docs/development.md).
--
-- Running it again gives the same rows without duplicates:
--   - users are inserted or updated by their fixed public id and never deleted, because other
--     records refer to them; a user that is no longer needed is disabled, not removed;
--   - the urban assets of the dataset are deleted by their external id and inserted again: only
--     incident_asset points to them, and it is emptied first;
--   - incident data is emptied and inserted again, its numeric keys from 1.
-- Categories and departments come from V7 and are referred to by their fixed public ids.
--
-- Fixed public ids, in the tables that have one (#369): the first group says the table (d0 users,
-- d1 incident, d2 status_change, d4 assignment, d5 comment, d6 attachment). In the last group, the
-- rows of one incident carry its number, for example d2000000-0000-4000-8000-000000006003 is the
-- third history entry of incident 6. The other tables are found through the incident.
--
-- Every user's password is "urbanpulse-dev", hashed with the application's PasswordEncoder.
-- dev.newstaff must change it at its first sign-in, like an account an administrator creates
-- (#165); the others sign in directly.
-- Coordinates are WGS 84, longitude first (ST_MakePoint(longitude, latitude)).

TRUNCATE report, incident, location, status_change, assignment, comment, attachment,
    urban_context, external_observation, incident_asset, notification, push_delivery, push_token
    RESTART IDENTITY CASCADE;

-- Every row is named by its fixed public id. key_of turns the public id of a user, an incident,
-- a category or a department into the numeric key that foreign keys point to (#369), and fails on
-- an id that names no row, so a typo never becomes a NULL.
CREATE OR REPLACE FUNCTION pg_temp.key_of(target regclass, wanted uuid) RETURNS bigint
    LANGUAGE plpgsql AS
$$
DECLARE
    found bigint;
BEGIN
    EXECUTE format('SELECT id FROM %s WHERE public_id = $1', target) INTO found USING wanted;
    IF found IS NULL THEN
        RAISE EXCEPTION 'No row of % has the public id %', target, wanted;
    END IF;
    RETURN found;
END;
$$;

INSERT INTO users (public_id, name, email, password_hash, role, enabled, password_change_required) VALUES
    ('d0000000-0000-4000-8000-000000000001', 'Carmen Ruiz', 'dev.citizen@example.com',
     '{bcrypt}$2a$10$wYwdfaZhrN/Wu0rQWhFwYeJpwRhrLBLykizo9mJWLx6btJqIBUxMW', 'CITIZEN', true, false),
    ('d0000000-0000-4000-8000-000000000002', 'Javier Moreno', 'dev.citizen2@example.com',
     '{bcrypt}$2a$10$wYwdfaZhrN/Wu0rQWhFwYeJpwRhrLBLykizo9mJWLx6btJqIBUxMW', 'CITIZEN', true, false),
    ('d0000000-0000-4000-8000-000000000003', 'Lucía Torres', 'dev.operator@example.com',
     '{bcrypt}$2a$10$wYwdfaZhrN/Wu0rQWhFwYeJpwRhrLBLykizo9mJWLx6btJqIBUxMW', 'MUNICIPAL_OPERATOR', true, false),
    ('d0000000-0000-4000-8000-000000000004', 'Antonio Gómez', 'dev.technician@example.com',
     '{bcrypt}$2a$10$wYwdfaZhrN/Wu0rQWhFwYeJpwRhrLBLykizo9mJWLx6btJqIBUxMW', 'TECHNICIAN', true, false),
    ('d0000000-0000-4000-8000-000000000005', 'Pablo Navarro', 'dev.technician2@example.com',
     '{bcrypt}$2a$10$wYwdfaZhrN/Wu0rQWhFwYeJpwRhrLBLykizo9mJWLx6btJqIBUxMW', 'TECHNICIAN', true, false),
    ('d0000000-0000-4000-8000-000000000006', 'Elena Castro', 'dev.admin@example.com',
     '{bcrypt}$2a$10$wYwdfaZhrN/Wu0rQWhFwYeJpwRhrLBLykizo9mJWLx6btJqIBUxMW', 'ADMINISTRATOR', true, false),
    ('d0000000-0000-4000-8000-000000000007', 'Marta Vidal', 'dev.analyst@example.com',
     '{bcrypt}$2a$10$wYwdfaZhrN/Wu0rQWhFwYeJpwRhrLBLykizo9mJWLx6btJqIBUxMW', 'ANALYST', true, false),
    ('d0000000-0000-4000-8000-000000000008', 'Rosa Medina', 'dev.newstaff@example.com',
     '{bcrypt}$2a$10$wYwdfaZhrN/Wu0rQWhFwYeJpwRhrLBLykizo9mJWLx6btJqIBUxMW', 'MUNICIPAL_OPERATOR', true, true),
    ('d0000000-0000-4000-8000-000000000009', 'Sofía Prieto', 'dev.auditor@example.com',
     '{bcrypt}$2a$10$wYwdfaZhrN/Wu0rQWhFwYeJpwRhrLBLykizo9mJWLx6btJqIBUxMW', 'AUDITOR', true, false)
ON CONFLICT (public_id) DO UPDATE SET
    name = EXCLUDED.name,
    email = EXCLUDED.email,
    password_hash = EXCLUDED.password_hash,
    role = EXCLUDED.role,
    enabled = EXCLUDED.enabled,
    password_change_required = EXCLUDED.password_change_required;

DELETE FROM urban_asset
WHERE source = 'malaga-open-data'
  AND external_id IN ('MLG-FOUNTAIN-0412', 'MLG-FOUNTAIN-0413', 'EMT-STOP-1287', 'MLG-PARK-0087');

INSERT INTO urban_asset (external_id, type, source, geometry, metadata) VALUES
    ('MLG-FOUNTAIN-0412', 'FOUNTAIN', 'malaga-open-data',
     ST_SetSRID(ST_MakePoint(-4.4484, 36.6972), 4326)::geography, '{"name": "Main fountain, Parque del Oeste"}'),
    ('MLG-FOUNTAIN-0413', 'FOUNTAIN', 'malaga-open-data',
     ST_SetSRID(ST_MakePoint(-4.4479, 36.6965), 4326)::geography, '{"name": "Drinking fountain, Parque del Oeste"}'),
    ('EMT-STOP-1287', 'BUS_STOP', 'malaga-open-data',
     ST_SetSRID(ST_MakePoint(-4.44003, 36.70642), 4326)::geography, '{"name": "Héroe de Sostoa (Princesa)", "lines": ["1", "15"]}'),
    ('MLG-PARK-0087', 'GREEN_ZONE', 'malaga-open-data',
     ST_SetSRID(ST_MakePoint(-4.4613, 36.6892), 4326)::geography, '{"name": "Parque Litoral"}');

-- One incident per status. Citizen 1 (d0…01) reported 1, 3, 5, 7, 9 and 10; citizen 2 (d0…02)
-- reported 2, 4, 6 and 8. Every priority was set by the operator (d0…03).
INSERT INTO incident (public_id, reporter_id, priority_setter_id, category_id, title, description, status,
                      priority, priority_reason, priority_source, reported_at, updated_at, closed_at) VALUES
    -- 1: just reported, without category; its address is not resolved yet.
    ('d1000000-0000-4000-8000-000000000001', pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000001'), NULL, NULL,
     'Strange noise from a manhole cover', 'The cover rattles loudly every time a car drives over it.',
     'REPORTED', NULL, NULL, NULL, '2026-10-20T09:15:00Z', '2026-10-20T09:15:00Z', NULL),
    -- 2: reported, the operator asked for more information.
    ('d1000000-0000-4000-8000-000000000002', pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000002'), NULL,
     pg_temp.key_of('category', '16fff6f7-e8ab-4841-ae3e-9dff80314c01'),
     'Broken bench next to a fountain', 'One of the benches near the fountain has a broken backrest.',
     'REPORTED', NULL, NULL, NULL, '2026-10-19T18:40:00Z', '2026-10-20T08:30:00Z', NULL),
    -- 3: validated, waiting for an assignment.
    ('d1000000-0000-4000-8000-000000000003', pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000001'),
     pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'), pg_temp.key_of('category', '265293f4-456f-4a2d-b637-1c3a263815e4'),
     'Deep pothole in a pedestrian crossing', 'A deep pothole in the middle of the zebra crossing.',
     'VALIDATED', 'MEDIUM', 'Pedestrian crossing used by a school', 'MANUAL',
     '2026-10-17T08:05:00Z', '2026-10-18T09:00:00Z', NULL),
    -- 4: rejected as a duplicate.
    ('d1000000-0000-4000-8000-000000000004', pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000002'), NULL,
     pg_temp.key_of('category', 'cffa0e9c-1e8e-4502-aa41-1d0d4e2306ee'),
     'Overflowing bins', 'The bins at the corner have been full for three days.',
     'REJECTED', NULL, NULL, NULL, '2026-10-16T12:30:00Z', '2026-10-16T15:00:00Z', NULL),
    -- 5: assigned to a department, without a technician yet.
    ('d1000000-0000-4000-8000-000000000005', pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000001'),
     pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'), pg_temp.key_of('category', 'fd4a9835-80be-4b73-bc9f-a042bed62b61'),
     'Several street lights off in a park', 'The lights along the main path are all off at night.',
     'ASSIGNED', 'HIGH', 'Dark path used at night', 'MANUAL',
     '2026-10-14T07:50:00Z', '2026-10-14T09:45:00Z', NULL),
    -- 6: assigned to technician 1 and then reassigned to technician 2.
    ('d1000000-0000-4000-8000-000000000006', pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000002'),
     pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'), pg_temp.key_of('category', '16fff6f7-e8ab-4841-ae3e-9dff80314c01'),
     'Graffiti on a bus shelter', 'The glass panels of the bus shelter are covered in graffiti.',
     'ASSIGNED', 'LOW', 'Cosmetic damage only', 'MANUAL',
     '2026-10-12T10:10:00Z', '2026-10-13T09:00:00Z', NULL),
    -- 7: accepted by technician 1.
    ('d1000000-0000-4000-8000-000000000007', pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000001'),
     pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'), pg_temp.key_of('category', 'edaddd74-d0d9-4185-adc8-e278c468eb29'),
     'Fallen tree branch blocking a path', 'A large branch fell after the wind and blocks the path.',
     'IN_PROGRESS', 'HIGH', 'It blocks the whole path', 'MANUAL',
     '2026-10-10T16:20:00Z', '2026-10-11T08:15:00Z', NULL),
    -- 8: resolved by technician 2, waiting for the operator to close it.
    ('d1000000-0000-4000-8000-000000000008', pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000002'),
     pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'), pg_temp.key_of('category', '16fff6f7-e8ab-4841-ae3e-9dff80314c01'),
     'Broken swing in a play area', 'One of the swing chains is broken.',
     'RESOLVED', 'MEDIUM', 'Risk for children', 'MANUAL',
     '2026-10-08T11:00:00Z', '2026-10-09T13:30:00Z', NULL),
    -- 9: resolved and reopened.
    ('d1000000-0000-4000-8000-000000000009', pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000001'),
     pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'), pg_temp.key_of('category', '3a73f376-34c4-4112-b85a-89f104c0f1f4'),
     'Traffic sign knocked down', 'A give-way sign is lying on the pavement.',
     'REOPENED', 'MEDIUM', 'Missing sign at a junction', 'MANUAL',
     '2026-09-30T09:00:00Z', '2026-10-02T09:00:00Z', NULL),
    -- 10: closed by the administrator.
    ('d1000000-0000-4000-8000-000000000010', pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000001'),
     pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'), pg_temp.key_of('category', '265293f4-456f-4a2d-b637-1c3a263815e4'),
     'Pothole on Paseo del Parque', 'A small pothole in the bike lane.',
     'CLOSED', 'LOW', 'Small pothole, little traffic', 'MANUAL',
     '2026-09-25T08:30:00Z', '2026-09-27T09:00:00Z', '2026-09-27T09:00:00Z'),
    -- 11: the same pothole as 3, reported by another citizen; the operator merged it into 3
    -- (ADR-0029), so its report belongs to 3 now. It is stored REPORTED and becomes MERGED
    -- below, after the reports, with merged_into_id: the schema wants both together.
    ('d1000000-0000-4000-8000-000000000011', pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000002'), NULL,
     pg_temp.key_of('category', '265293f4-456f-4a2d-b637-1c3a263815e4'),
     'Hole in the zebra crossing', 'There is a hole in the zebra crossing in front of number 24; a bike nearly fell.',
     'REPORTED', NULL, NULL, NULL, '2026-10-17T19:10:00Z', '2026-10-18T09:00:00Z', NULL);

-- The address of each incident as the address worker (#375) leaves it: resolved 30 s after
-- the report, or unavailable. The district and neighbourhood stay PENDING: the backend resolves
-- them from the official boundaries after it loads them (#59), with their official names.
INSERT INTO location (incident_id, coordinates, accuracy, address, neighborhood, district,
                      address_status, address_source, address_resolved_at) VALUES
    (pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000001'),
     ST_SetSRID(ST_MakePoint(-4.4189, 36.7213), 4326)::geography, 35.0, NULL, NULL, NULL, 'UNAVAILABLE', NULL, NULL),
    (pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000002'),
     ST_SetSRID(ST_MakePoint(-4.4482, 36.6969), 4326)::geography, 8.0, 'Parque del Oeste', NULL, NULL, 'AVAILABLE', 'OpenStreetMap',
     (SELECT reported_at + interval '30 seconds' FROM incident WHERE public_id = 'd1000000-0000-4000-8000-000000000002')),
    (pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000003'),
     ST_SetSRID(ST_MakePoint(-4.4775, 36.7166), 4326)::geography, 5.0, 'Avenida Plutarco, 22', NULL, NULL, 'AVAILABLE', 'OpenStreetMap',
     (SELECT reported_at + interval '30 seconds' FROM incident WHERE public_id = 'd1000000-0000-4000-8000-000000000003')),
    (pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000004'),
     ST_SetSRID(ST_MakePoint(-4.4290, 36.7228), 4326)::geography, 12.0, 'Calle Mármoles, 30', NULL, NULL, 'AVAILABLE', 'OpenStreetMap',
     (SELECT reported_at + interval '30 seconds' FROM incident WHERE public_id = 'd1000000-0000-4000-8000-000000000004')),
    (pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000005'),
     ST_SetSRID(ST_MakePoint(-4.4247, 36.7393), 4326)::geography, 20.0, 'Parque de Ciudad Jardín', NULL, NULL, 'AVAILABLE', 'OpenStreetMap',
     (SELECT reported_at + interval '30 seconds' FROM incident WHERE public_id = 'd1000000-0000-4000-8000-000000000005')),
    (pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000006'),
     ST_SetSRID(ST_MakePoint(-4.4400, 36.7064), 4326)::geography, 6.0, 'Calle Héroe de Sostoa, 120', NULL, NULL, 'AVAILABLE', 'OpenStreetMap',
     (SELECT reported_at + interval '30 seconds' FROM incident WHERE public_id = 'd1000000-0000-4000-8000-000000000006')),
    (pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000007'),
     ST_SetSRID(ST_MakePoint(-4.4385, 36.6955), 4326)::geography, 15.0, 'Parque de Huelin', NULL, NULL, 'AVAILABLE', 'OpenStreetMap',
     (SELECT reported_at + interval '30 seconds' FROM incident WHERE public_id = 'd1000000-0000-4000-8000-000000000007')),
    (pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000008'),
     ST_SetSRID(ST_MakePoint(-4.4615, 36.6890), 4326)::geography, 10.0, 'Parque Litoral', NULL, NULL, 'AVAILABLE', 'OpenStreetMap',
     (SELECT reported_at + interval '30 seconds' FROM incident WHERE public_id = 'd1000000-0000-4000-8000-000000000008')),
    (pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000009'),
     ST_SetSRID(ST_MakePoint(-4.4395, 36.7155), 4326)::geography, 7.0, 'Avenida de Andalucía, 40', NULL, NULL, 'AVAILABLE', 'OpenStreetMap',
     (SELECT reported_at + interval '30 seconds' FROM incident WHERE public_id = 'd1000000-0000-4000-8000-000000000009')),
    (pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000010'),
     ST_SetSRID(ST_MakePoint(-4.4166, 36.7189), 4326)::geography, 4.0, 'Paseo del Parque, 10', NULL, NULL, 'AVAILABLE', 'OpenStreetMap',
     (SELECT reported_at + interval '30 seconds' FROM incident WHERE public_id = 'd1000000-0000-4000-8000-000000000010')),
    (pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000011'),
     ST_SetSRID(ST_MakePoint(-4.4776, 36.7167), 4326)::geography, 9.0, 'Avenida Plutarco, 24', NULL, NULL, 'AVAILABLE', 'OpenStreetMap',
     (SELECT reported_at + interval '30 seconds' FROM incident WHERE public_id = 'd1000000-0000-4000-8000-000000000011'));

-- Only transitions of the ADR-0020 table (IncidentTransition), made by who may make them. The
-- associated data has the format Incident.changeStatus writes.
INSERT INTO status_change (public_id, incident_id, actor_id, instant, previous_status, new_status, reason,
                           associated_data, visible_to_citizen) VALUES
    ('d2000000-0000-4000-8000-000000001001', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000001'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000001'),
     '2026-10-20T09:15:00Z', NULL, 'REPORTED', NULL, NULL, true),

    ('d2000000-0000-4000-8000-000000002001', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000002'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000002'),
     '2026-10-19T18:40:00Z', NULL, 'REPORTED', NULL, NULL, true),
    ('d2000000-0000-4000-8000-000000002002', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000002'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'),
     '2026-10-20T08:30:00Z', 'REPORTED', 'REPORTED',
     'Which bench is it? There are several around the fountain; please add a photo.',
     '{"action": "INFORMATION_REQUESTED"}', true),

    ('d2000000-0000-4000-8000-000000003001', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000003'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000001'),
     '2026-10-17T08:05:00Z', NULL, 'REPORTED', NULL, NULL, true),
    ('d2000000-0000-4000-8000-000000003002', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000003'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'),
     '2026-10-17T11:20:00Z', 'REPORTED', 'VALIDATED', NULL, NULL, true),

    ('d2000000-0000-4000-8000-000000004001', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000004'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000002'),
     '2026-10-16T12:30:00Z', NULL, 'REPORTED', NULL, NULL, true),
    ('d2000000-0000-4000-8000-000000004002', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000004'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'),
     '2026-10-16T15:00:00Z', 'REPORTED', 'REJECTED', 'Duplicate of a report that is already being handled.', NULL, true),

    ('d2000000-0000-4000-8000-000000005001', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000005'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000001'),
     '2026-10-14T07:50:00Z', NULL, 'REPORTED', NULL, NULL, true),
    ('d2000000-0000-4000-8000-000000005002', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000005'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'),
     '2026-10-14T09:30:00Z', 'REPORTED', 'VALIDATED', NULL, NULL, true),
    ('d2000000-0000-4000-8000-000000005003', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000005'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'),
     '2026-10-14T09:45:00Z', 'VALIDATED', 'ASSIGNED', NULL,
     '{"departmentId": "502a9777-6043-40b4-afd6-2b57cc0f055a"}', true),

    ('d2000000-0000-4000-8000-000000006001', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000006'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000002'),
     '2026-10-12T10:10:00Z', NULL, 'REPORTED', NULL, NULL, true),
    ('d2000000-0000-4000-8000-000000006002', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000006'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'),
     '2026-10-12T12:00:00Z', 'REPORTED', 'VALIDATED', NULL, NULL, true),
    ('d2000000-0000-4000-8000-000000006003', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000006'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'),
     '2026-10-12T12:10:00Z', 'VALIDATED', 'ASSIGNED', NULL,
     '{"departmentId": "58998fe5-1698-4410-b0d0-780ae78361a6", "technicianId": "d0000000-0000-4000-8000-000000000004"}', true),
    ('d2000000-0000-4000-8000-000000006004', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000006'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'),
     '2026-10-13T09:00:00Z', 'ASSIGNED', 'ASSIGNED', 'Antonio is on leave this week.',
     '{"departmentId": "58998fe5-1698-4410-b0d0-780ae78361a6", "technicianId": "d0000000-0000-4000-8000-000000000005"}', true),

    ('d2000000-0000-4000-8000-000000007001', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000007'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000001'),
     '2026-10-10T16:20:00Z', NULL, 'REPORTED', NULL, NULL, true),
    ('d2000000-0000-4000-8000-000000007002', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000007'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'),
     '2026-10-10T17:00:00Z', 'REPORTED', 'VALIDATED', NULL, NULL, true),
    ('d2000000-0000-4000-8000-000000007003', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000007'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'),
     '2026-10-10T17:05:00Z', 'VALIDATED', 'ASSIGNED', NULL,
     '{"departmentId": "45e862fd-d303-4128-961d-a135e3831aa4", "technicianId": "d0000000-0000-4000-8000-000000000004"}', true),
    ('d2000000-0000-4000-8000-000000007004', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000007'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000004'),
     '2026-10-11T08:15:00Z', 'ASSIGNED', 'IN_PROGRESS', NULL, NULL, true),

    ('d2000000-0000-4000-8000-000000008001', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000008'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000002'),
     '2026-10-08T11:00:00Z', NULL, 'REPORTED', NULL, NULL, true),
    ('d2000000-0000-4000-8000-000000008002', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000008'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'),
     '2026-10-08T12:00:00Z', 'REPORTED', 'VALIDATED', NULL, NULL, true),
    ('d2000000-0000-4000-8000-000000008003', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000008'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'),
     '2026-10-08T12:05:00Z', 'VALIDATED', 'ASSIGNED', NULL,
     '{"departmentId": "45e862fd-d303-4128-961d-a135e3831aa4", "technicianId": "d0000000-0000-4000-8000-000000000005"}', true),
    ('d2000000-0000-4000-8000-000000008004', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000008'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000005'),
     '2026-10-09T08:00:00Z', 'ASSIGNED', 'IN_PROGRESS', NULL, NULL, true),
    ('d2000000-0000-4000-8000-000000008005', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000008'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000005'),
     '2026-10-09T13:30:00Z', 'IN_PROGRESS', 'RESOLVED', 'Chain replaced and swing checked.', NULL, true),

    ('d2000000-0000-4000-8000-000000009001', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000009'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000001'),
     '2026-09-30T09:00:00Z', NULL, 'REPORTED', NULL, NULL, true),
    ('d2000000-0000-4000-8000-000000009002', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000009'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'),
     '2026-09-30T10:00:00Z', 'REPORTED', 'VALIDATED', NULL, NULL, true),
    ('d2000000-0000-4000-8000-000000009003', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000009'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'),
     '2026-09-30T10:05:00Z', 'VALIDATED', 'ASSIGNED', NULL,
     '{"departmentId": "d4f68abd-56f1-49c2-9de4-16af258b1bb9", "technicianId": "d0000000-0000-4000-8000-000000000004"}', true),
    ('d2000000-0000-4000-8000-000000009004', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000009'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000004'),
     '2026-10-01T08:30:00Z', 'ASSIGNED', 'IN_PROGRESS', NULL, NULL, true),
    ('d2000000-0000-4000-8000-000000009005', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000009'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000004'),
     '2026-10-01T12:00:00Z', 'IN_PROGRESS', 'RESOLVED', 'Sign put back and anchored.', NULL, true),
    ('d2000000-0000-4000-8000-000000009006', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000009'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'),
     '2026-10-02T09:00:00Z', 'RESOLVED', 'REOPENED', 'The citizen reports that the sign has fallen again.', NULL, true),

    ('d2000000-0000-4000-8000-000000010001', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000010'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000001'),
     '2026-09-25T08:30:00Z', NULL, 'REPORTED', NULL, NULL, true),
    ('d2000000-0000-4000-8000-000000010002', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000010'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'),
     '2026-09-25T10:00:00Z', 'REPORTED', 'VALIDATED', NULL, NULL, true),
    ('d2000000-0000-4000-8000-000000010003', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000010'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'),
     '2026-09-25T10:10:00Z', 'VALIDATED', 'ASSIGNED', NULL,
     '{"departmentId": "0d339d5b-7a6f-4004-a51a-943eb7d79ee3", "technicianId": "d0000000-0000-4000-8000-000000000004"}', true),
    ('d2000000-0000-4000-8000-000000010004', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000010'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000004'),
     '2026-09-26T08:00:00Z', 'ASSIGNED', 'IN_PROGRESS', NULL, NULL, true),
    ('d2000000-0000-4000-8000-000000010005', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000010'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000004'),
     '2026-09-26T11:00:00Z', 'IN_PROGRESS', 'RESOLVED', 'Pothole filled with cold asphalt.', NULL, true),
    ('d2000000-0000-4000-8000-000000010006', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000010'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000006'),
     '2026-09-27T09:00:00Z', 'RESOLVED', 'CLOSED', NULL, NULL, true),

    ('d2000000-0000-4000-8000-000000011001', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000011'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000002'),
     '2026-10-17T19:10:00Z', NULL, 'REPORTED', NULL, NULL, true);
-- The merge of 11 into 3 adds one entry to each history, after the reports below.

-- One row per ASSIGNMENT entry above; a reassignment deactivates the previous one.
INSERT INTO assignment (public_id, incident_id, department_id, technician_id, team, assigned_at, is_active) VALUES
    ('d4000000-0000-4000-8000-000000005001', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000005'),
     pg_temp.key_of('department', '502a9777-6043-40b4-afd6-2b57cc0f055a'), NULL, 'Night maintenance crew', '2026-10-14T09:45:00Z', true),
    ('d4000000-0000-4000-8000-000000006001', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000006'),
     pg_temp.key_of('department', '58998fe5-1698-4410-b0d0-780ae78361a6'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000004'), NULL, '2026-10-12T12:10:00Z', false),
    ('d4000000-0000-4000-8000-000000006002', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000006'),
     pg_temp.key_of('department', '58998fe5-1698-4410-b0d0-780ae78361a6'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000005'), NULL, '2026-10-13T09:00:00Z', true),
    ('d4000000-0000-4000-8000-000000007001', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000007'),
     pg_temp.key_of('department', '45e862fd-d303-4128-961d-a135e3831aa4'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000004'), NULL, '2026-10-10T17:05:00Z', true),
    ('d4000000-0000-4000-8000-000000008001', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000008'),
     pg_temp.key_of('department', '45e862fd-d303-4128-961d-a135e3831aa4'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000005'), NULL, '2026-10-08T12:05:00Z', true),
    ('d4000000-0000-4000-8000-000000009001', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000009'),
     pg_temp.key_of('department', 'd4f68abd-56f1-49c2-9de4-16af258b1bb9'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000004'), NULL, '2026-09-30T10:05:00Z', true),
    ('d4000000-0000-4000-8000-000000010001', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000010'),
     pg_temp.key_of('department', '0d339d5b-7a6f-4004-a51a-943eb7d79ee3'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000004'), NULL, '2026-09-25T10:10:00Z', true);

INSERT INTO comment (public_id, incident_id, author_id, text, created_at, visible_to_citizen) VALUES
    ('d5000000-0000-4000-8000-000000002001', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000002'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'),
     'The photo shows the second bench on the left of the main fountain.', '2026-10-20T09:10:00Z', false),
    ('d5000000-0000-4000-8000-000000007001', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000007'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000004'),
     'The branch is too heavy for one person: we need the crane truck tomorrow morning.', '2026-10-11T08:20:00Z', false),
    ('d5000000-0000-4000-8000-000000008001', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000008'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'),
     'The swing has been repaired. We will close the incident after a final check.', '2026-10-09T14:00:00Z', false);

-- Metadata only (ADR-0013): no real file exists behind the server-generated storage_key, and
-- content_hash is the SHA-256 of the file name, not of any content.
INSERT INTO attachment (public_id, incident_id, comment_id, uploader_id, file_name, file_type, file_size,
                        storage_key, content_hash, uploaded_at) VALUES
    ('d6000000-0000-4000-8000-000000002001', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000002'), NULL,
     pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000002'), 'bench.jpg', 'image/jpeg', 482133,
     '6f1c2b0e-3d4a-4c5b-9e8f-1a2b3c4d5e6f',
     '01c6738912c82aa26209927da67e7c8371494b8539e3f34a0492ebc2707e1f5d', '2026-10-20T09:10:00Z'),
    ('d6000000-0000-4000-8000-000000003001', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000003'), NULL,
     pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000001'), 'pothole.jpg', 'image/jpeg', 1204551,
     '0b7e4f6a-8c2d-4e1f-a3b5-c7d9e1f3a5b7',
     'ad9d47932ee60fa9846afd347abdf2588ff91cc22e0e30233c77926223dd2289', '2026-10-17T08:05:00Z'),
    ('d6000000-0000-4000-8000-000000008001', pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000008'), NULL,
     pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000005'), 'swing-repaired.jpg', 'image/jpeg', 905220,
     '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d',
     '5c3d77e55158f0ee3902c58d267d42cd608c394a809e35fee34a41c76099a604', '2026-10-09T13:30:00Z');

-- Every status of the context, so missing or failed data is never shown as current.
INSERT INTO urban_context (incident_id, weather, traffic_status, event, status, captured_at) VALUES
    (pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000001'),
     NULL, NULL, NULL, 'PENDING', NULL),
    (pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000003'),
     'SUNNY', 'MEDIUM', NULL, 'COMPLETE', '2026-10-17T08:06:00Z'),
    (pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000005'),
     'RAINY', NULL, NULL, 'PARTIAL', '2026-10-14T07:51:00Z'),
    (pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000006'),
     NULL, NULL, NULL, 'ERROR', NULL),
    (pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000007'),
     NULL, NULL, NULL, 'UNAVAILABLE', NULL),
    (pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000009'),
     'WINDY', 'HIGH', 'Football match at La Rosaleda', 'COMPLETE', '2026-09-30T09:01:00Z');

-- A current value, a pending and a failed one without value (unknown is not zero), and a stale one
-- whose expiration date has passed.
INSERT INTO external_observation (urban_context_id, source, measurement_type, value, unit, quality,
                                  observation_instant, ingestion_date, expiration_date, status) VALUES
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000003')), 'malaga-open-data',
     'TRAFFIC_INTENSITY', '640', 'vehicles/h', 'GOOD',
     '2026-10-17T07:55:00Z', '2026-10-17T08:06:00Z', '2026-10-17T09:55:00Z', 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000005')), 'malaga-open-data',
     'TRAFFIC_INTENSITY', NULL, 'vehicles/h', NULL,
     NULL, '2026-10-14T07:51:00Z', NULL, 'PENDING'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000006')), 'malaga-open-data',
     'TRAFFIC_INTENSITY', NULL, 'vehicles/h', NULL,
     NULL, '2026-10-12T10:11:00Z', NULL, 'ERROR'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000009')), 'malaga-open-data',
     'TRAFFIC_INTENSITY', '1350', 'vehicles/h', 'GOOD',
     '2026-09-30T08:00:00Z', '2026-09-30T09:01:00Z', '2026-09-30T10:00:00Z', 'EXPIRED');

-- Incident 2 has two candidate fountains, because neither is certain; the others are confirmed.
INSERT INTO incident_asset (incident_id, urban_asset_id, distance_to_incident, confidence_level, status) VALUES
    (pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000002'),
     (SELECT id FROM urban_asset WHERE external_id = 'MLG-FOUNTAIN-0412'), 18.5, 0.62, 'CANDIDATE'),
    (pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000002'),
     (SELECT id FROM urban_asset WHERE external_id = 'MLG-FOUNTAIN-0413'), 24.0, 0.48, 'CANDIDATE'),
    (pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000006'),
     (SELECT id FROM urban_asset WHERE external_id = 'EMT-STOP-1287'), 3.2, 0.97, 'CONFIRMED'),
    (pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000008'),
     (SELECT id FROM urban_asset WHERE external_id = 'MLG-PARK-0087'), 15.0, 0.90, 'CONFIRMED');

-- Reports (ADR-0029): the one that opened each incident, with what its citizen sent, and the
-- citizen's photos belong to it.
INSERT INTO report (reporter_id, incident_id, origin_incident_id, category_id, title, description,
                    coordinates, accuracy, reported_at)
SELECT i.reporter_id, i.id, i.id, i.category_id, i.title, i.description, l.coordinates, l.accuracy,
       i.reported_at
FROM incident i
         JOIN location l ON l.incident_id = i.id
ORDER BY i.id;

-- Notifications of the reporter, one per channel and final outcome, for a change of each history
-- above. None is pending, so the delivery job has nothing to send when the dataset is loaded.
INSERT INTO notification (incident_id, recipient_id, report_id, status_change_id, message, channel, delivery_status,
                          attempts, next_attempt_at, created_at, sent_at) VALUES
    (pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000004'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000002'),
     (SELECT id FROM report WHERE origin_incident_id = pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000004')),
     pg_temp.key_of('status_change', 'd2000000-0000-4000-8000-000000004002'),
     'Your report "Overflowing bins" is now rejected. Message: Duplicate of a report that is already being handled.',
     'PUSH', 'DELIVERED', 1, '2026-10-16T15:00:00Z', '2026-10-16T15:00:00Z', '2026-10-16T15:00:20Z'),
    (pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000007'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000001'),
     (SELECT id FROM report WHERE origin_incident_id = pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000007')),
     pg_temp.key_of('status_change', 'd2000000-0000-4000-8000-000000007003'),
     'Your report "Fallen tree branch blocking a path" is now assigned.',
     'EMAIL', 'DELIVERED', 1, '2026-10-10T17:05:00Z', '2026-10-10T17:05:00Z', '2026-10-10T17:05:20Z'),
    (pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000008'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000002'),
     (SELECT id FROM report WHERE origin_incident_id = pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000008')),
     pg_temp.key_of('status_change', 'd2000000-0000-4000-8000-000000008005'),
     'Your report "Broken swing in a play area" is now resolved.',
     'EMAIL', 'FAILED', 3, '2026-10-09T13:36:00Z', '2026-10-09T13:30:00Z', '2026-10-09T13:36:00Z'),
    (pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000010'), pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000001'),
     (SELECT id FROM report WHERE origin_incident_id = pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000010')),
     pg_temp.key_of('status_change', 'd2000000-0000-4000-8000-000000010006'),
     'Your report "Pothole on Paseo del Parque" is now closed.',
     'PUSH', 'FAILED', 1, '2026-09-27T09:00:00Z', '2026-09-27T09:00:00Z', '2026-09-27T09:00:20Z');

UPDATE attachment a
SET report_id = r.id
FROM report r
         JOIN incident i ON i.id = r.origin_incident_id
WHERE a.incident_id = i.id
  AND a.uploader_id = i.reporter_id
  AND a.comment_id IS NULL;

-- The operator merged 11 into 3, as IncidentMergeService does: 11 ends MERGED and points to 3, one
-- entry in each history at the same instant (the one of 3 only staff see), and the report of 11,
-- with its citizen's photos, moves to 3. The audit trail stays empty, as for the other actions.
UPDATE incident
SET status         = 'MERGED',
    merged_into_id = pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000003')
WHERE public_id = 'd1000000-0000-4000-8000-000000000011';

INSERT INTO status_change (public_id, incident_id, actor_id, instant, previous_status, new_status, reason,
                           associated_data, visible_to_citizen)
SELECT 'd2000000-0000-4000-8000-000000011002'::uuid, pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000011'),
       pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'), '2026-10-18T09:00:00Z'::timestamptz, 'REPORTED', 'MERGED',
       'The same pothole as the report at Avenida Plutarco, 22.',
       jsonb_build_object('action', 'MERGED', 'targetIncidentId', 'd1000000-0000-4000-8000-000000000003',
                          'reportIds', jsonb_agg(r.public_id ORDER BY r.id)), true
FROM report r
WHERE r.incident_id = pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000011')
UNION ALL
SELECT 'd2000000-0000-4000-8000-000000003003'::uuid, pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000003'),
       pg_temp.key_of('users', 'd0000000-0000-4000-8000-000000000003'), '2026-10-18T09:00:00Z'::timestamptz, 'VALIDATED', 'VALIDATED',
       'The same pothole as the report at Avenida Plutarco, 22.',
       jsonb_build_object('action', 'REPORTS_MERGED', 'mergedIncidentId', 'd1000000-0000-4000-8000-000000000011',
                          'reportIds', jsonb_agg(r.public_id ORDER BY r.id)), false
FROM report r
WHERE r.incident_id = pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000011');

UPDATE attachment
SET incident_id = pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000003')
WHERE report_id IN (SELECT id FROM report WHERE incident_id = pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000011'));

UPDATE report
SET incident_id = pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000003')
WHERE incident_id = pg_temp.key_of('incident', 'd1000000-0000-4000-8000-000000000011');

DROP FUNCTION pg_temp.key_of(regclass, uuid);
