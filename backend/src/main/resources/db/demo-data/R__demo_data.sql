-- Demo dataset (#54). Loaded only by the demo profile (application-demo.yaml), never in production.
-- It is the curated story that docs/demo.md walks through, separate from the development dataset:
-- never activate both profiles at once, because each one empties the incident data of the other.
-- Flyway runs it again whenever this file changes (docs/development.md, "Demo Dataset").
--
-- Running it again gives the same rows without duplicates:
--   - users are inserted or updated by their fixed public id and never deleted, because other
--     records refer to them;
--   - incident data is emptied and inserted again, its numeric keys from 1.
-- Categories and departments come from V7 and are referred to by their fixed public ids.
--
-- Fixed public ids, in the tables that have one (#369): the first group says the table (e0 users,
-- e1 incident, e2 status_change, e4 assignment). In the last group, the rows of one incident carry
-- its number, for example e2000000-0000-4000-8000-000000006002 is the second history entry of
-- incident 6. The other tables are found through the incident.
--
-- The users' password is the DEMO_PASSWORD environment variable, which Flyway passes as the
-- demo_password placeholder: no password or hash is written in this file. PostgreSQL hashes it with
-- bcrypt (pgcrypto), a format the application's PasswordEncoder reads.
-- Coordinates are WGS 84, longitude first (ST_MakePoint(longitude, latitude)).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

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

-- A plain string literal, not dollar quoting: Flyway does not replace placeholders inside
-- $tag$...$tag$. DemoDatasetConfig doubles the single quotes of the password so it stays intact.
INSERT INTO users (public_id, name, email, password_hash, role, enabled)
SELECT id, name, email, '{bcrypt}' || crypt('${demo_password}', gen_salt('bf', 10)), role, true
FROM (VALUES
    ('e0000000-0000-4000-8000-000000000001'::uuid, 'Ana Fernández', 'demo.citizen@example.com', 'CITIZEN'),
    ('e0000000-0000-4000-8000-000000000002'::uuid, 'Raúl Ortega', 'demo.operator@example.com', 'MUNICIPAL_OPERATOR'),
    ('e0000000-0000-4000-8000-000000000003'::uuid, 'Sergio Molina', 'demo.technician@example.com', 'TECHNICIAN'),
    ('e0000000-0000-4000-8000-000000000004'::uuid, 'Isabel Romero', 'demo.admin@example.com', 'ADMINISTRATOR'),
    ('e0000000-0000-4000-8000-000000000005'::uuid, 'Diego Herrera', 'demo.analyst@example.com', 'ANALYST'),
    ('e0000000-0000-4000-8000-000000000006'::uuid, 'Irene Campos', 'demo.auditor@example.com', 'AUDITOR')
) AS demo_user (id, name, email, role)
ON CONFLICT (public_id) DO UPDATE SET
    name = EXCLUDED.name,
    email = EXCLUDED.email,
    password_hash = EXCLUDED.password_hash,
    role = EXCLUDED.role,
    enabled = EXCLUDED.enabled;

-- The citizen (e0…01) reported every incident, so their list on the phone tells the whole story.
-- Every status appears; every priority was set by the operator (e0…02).
INSERT INTO incident (public_id, reporter_id, priority_setter_id, category_id, title, description, status,
                      priority, priority_reason, priority_source, reported_at, updated_at, closed_at) VALUES
    -- 1: the newest report, without category; its address is not resolved yet.
    ('e1000000-0000-4000-8000-000000000001', pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'), NULL, NULL,
     'Street light flickering on Calle Larios', 'The street light in front of the bookshop switches on and off all night.',
     'REPORTED', NULL, NULL, NULL, '2026-11-01T19:30:00Z', '2026-11-01T19:30:00Z', NULL),
    -- 2: the operator asked for more information.
    ('e1000000-0000-4000-8000-000000000002', pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'), NULL,
     pg_temp.key_of('category', '265293f4-456f-4a2d-b637-1c3a263815e4'),
     'Loose paving stones in Plaza de la Merced', 'Several paving stones move when you step on them.',
     'REPORTED', NULL, NULL, NULL, '2026-10-31T10:00:00Z', '2026-10-31T12:15:00Z', NULL),
    -- 3: just reported, with category and address.
    ('e1000000-0000-4000-8000-000000000003', pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'), NULL,
     pg_temp.key_of('category', 'cffa0e9c-1e8e-4502-aa41-1d0d4e2306ee'),
     'Overflowing recycling containers in El Palo', 'The paper and plastic containers have been full since Thursday.',
     'REPORTED', NULL, NULL, NULL, '2026-11-01T08:45:00Z', '2026-11-01T08:45:00Z', NULL),
    -- 4: validated, waiting for an assignment.
    ('e1000000-0000-4000-8000-000000000004', pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'),
     pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'), pg_temp.key_of('category', '265293f4-456f-4a2d-b637-1c3a263815e4'),
     'Pothole on Avenida de Andalucía', 'A deep pothole in the right lane, next to the bus stop.',
     'VALIDATED', 'HIGH', 'Main road with heavy traffic and buses', 'MANUAL',
     '2026-10-30T07:40:00Z', '2026-10-30T09:30:00Z', NULL),
    -- 5: validated, waiting for an assignment.
    ('e1000000-0000-4000-8000-000000000005', pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'),
     pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'), pg_temp.key_of('category', '16fff6f7-e8ab-4841-ae3e-9dff80314c01'),
     'Broken bench in Paseo del Parque', 'One of the wooden slats of the bench is broken.',
     'VALIDATED', 'LOW', 'Cosmetic damage; the bench can still be used', 'MANUAL',
     '2026-10-30T16:20:00Z', '2026-10-31T09:10:00Z', NULL),
    -- 6: rejected, because another service handles it.
    ('e1000000-0000-4000-8000-000000000006', pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'), NULL,
     pg_temp.key_of('category', '474f62e6-521a-4958-ba99-e0d46b420233'),
     'Loud music from a bar terrace', 'A bar on Calle Comedias plays loud music after midnight.',
     'REJECTED', NULL, NULL, NULL, '2026-10-29T23:10:00Z', '2026-10-30T08:30:00Z', NULL),
    -- 7: rejected as a duplicate.
    ('e1000000-0000-4000-8000-000000000007', pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'), NULL,
     pg_temp.key_of('category', '3a73f376-34c4-4112-b85a-89f104c0f1f4'),
     'Fallen sign on the seafront promenade', 'A no-parking sign is lying on the promenade.',
     'REJECTED', NULL, NULL, NULL, '2026-10-29T09:00:00Z', '2026-10-29T11:00:00Z', NULL),
    -- 8: assigned to the technician.
    ('e1000000-0000-4000-8000-000000000008', pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'),
     pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'), pg_temp.key_of('category', 'edaddd74-d0d9-4185-adc8-e278c468eb29'),
     'Broken sprinkler in Jardines de Pedro Luis Alonso', 'A sprinkler has been spraying water onto the path since this morning.',
     'ASSIGNED', 'MEDIUM', 'Water is being wasted', 'MANUAL',
     '2026-10-28T08:00:00Z', '2026-10-28T10:00:00Z', NULL),
    -- 9: assigned to a department, without a technician yet.
    ('e1000000-0000-4000-8000-000000000009', pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'),
     pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'), pg_temp.key_of('category', '474f62e6-521a-4958-ba99-e0d46b420233'),
     'Graffiti on a shop shutter in Calle Carretería', 'The shutter of a closed shop is covered in graffiti.',
     'ASSIGNED', 'LOW', 'Cosmetic damage only', 'MANUAL',
     '2026-10-28T15:00:00Z', '2026-10-29T08:30:00Z', NULL),
    -- 10: accepted by the technician.
    ('e1000000-0000-4000-8000-000000000010', pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'),
     pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'), pg_temp.key_of('category', '3a73f376-34c4-4112-b85a-89f104c0f1f4'),
     'Traffic light out on Alameda Principal', 'The pedestrian traffic light at the crossing does not turn on.',
     'IN_PROGRESS', 'HIGH', 'Busy crossing without a traffic light', 'MANUAL',
     '2026-10-27T07:30:00Z', '2026-10-27T08:40:00Z', NULL),
    -- 11: accepted by the technician.
    ('e1000000-0000-4000-8000-000000000011', pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'),
     pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'), pg_temp.key_of('category', 'edaddd74-d0d9-4185-adc8-e278c468eb29'),
     'Tree roots lifting the pavement in Calle Victoria', 'The roots of a ficus have lifted the paving and people trip over it.',
     'IN_PROGRESS', 'MEDIUM', 'Trip hazard on a narrow pavement', 'MANUAL',
     '2026-10-26T10:00:00Z', '2026-10-27T09:00:00Z', NULL),
    -- 12: resolved, waiting for the operator to close it.
    ('e1000000-0000-4000-8000-000000000012', pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'),
     pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'), pg_temp.key_of('category', 'edaddd74-d0d9-4185-adc8-e278c468eb29'),
     'Broken swing in Parque del Oeste', 'One of the swing chains in the play area is broken.',
     'RESOLVED', 'MEDIUM', 'Risk for children', 'MANUAL',
     '2026-10-24T17:00:00Z', '2026-10-25T13:30:00Z', NULL),
    -- 13: resolved, waiting for the operator to close it.
    ('e1000000-0000-4000-8000-000000000013', pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'),
     pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'), pg_temp.key_of('category', 'fd4a9835-80be-4b73-bc9f-a042bed62b61'),
     'Street lights off on Calle Héroe de Sostoa', 'Every street light of the block is off at night.',
     'RESOLVED', 'HIGH', 'Dark street at night', 'MANUAL',
     '2026-10-23T21:00:00Z', '2026-10-24T12:40:00Z', NULL),
    -- 14: resolved and reopened.
    ('e1000000-0000-4000-8000-000000000014', pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'),
     pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'), pg_temp.key_of('category', '16fff6f7-e8ab-4841-ae3e-9dff80314c01'),
     'Leaking fountain in Plaza de la Constitución', 'Water is leaking from the base of the fountain.',
     'REOPENED', 'MEDIUM', 'Water is being wasted in a busy square', 'MANUAL',
     '2026-10-20T11:00:00Z', '2026-10-23T09:15:00Z', NULL),
    -- 15: closed by the operator.
    ('e1000000-0000-4000-8000-000000000015', pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'),
     pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'), pg_temp.key_of('category', 'cffa0e9c-1e8e-4502-aa41-1d0d4e2306ee'),
     'Old furniture left next to the containers in Teatinos', 'A sofa and two chairs were left next to the containers.',
     'CLOSED', 'LOW', 'It does not block the pavement', 'MANUAL',
     '2026-10-18T09:30:00Z', '2026-10-19T09:00:00Z', '2026-10-19T09:00:00Z'),
    -- 16: the pothole of 4 reported again; the operator merged it into 4 (ADR-0029), so its report
    -- belongs to 4 now. It is stored REPORTED and becomes MERGED
    -- below, after the reports, with merged_into_id: the schema wants both together.
    ('e1000000-0000-4000-8000-000000000016', pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'), NULL,
     pg_temp.key_of('category', '265293f4-456f-4a2d-b637-1c3a263815e4'),
     'Pothole at the bus stop', 'The pothole next to the bus stop is getting bigger.',
     'REPORTED', NULL, NULL, NULL, '2026-10-30T08:10:00Z', '2026-10-30T09:30:00Z', NULL);

-- The address of each incident as the address worker (#375) leaves it: resolved 30 s after
-- the report, or unavailable. The district and neighbourhood stay PENDING: the backend resolves
-- them from the official boundaries after it loads them (#59), with their official names.
INSERT INTO location (incident_id, coordinates, accuracy, address, neighborhood, district,
                      address_status, address_source, address_resolved_at) VALUES
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000001'),
     ST_SetSRID(ST_MakePoint(-4.42163, 36.71960), 4326)::geography, 25.0, NULL, NULL, NULL, 'UNAVAILABLE', NULL, NULL),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000002'),
     ST_SetSRID(ST_MakePoint(-4.41660, 36.72370), 4326)::geography, 9.0, 'Plaza de la Merced', NULL, NULL, 'AVAILABLE', 'OpenStreetMap',
     (SELECT reported_at + interval '30 seconds' FROM incident WHERE public_id = 'e1000000-0000-4000-8000-000000000002')),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000003'),
     ST_SetSRID(ST_MakePoint(-4.36440, 36.72110), 4326)::geography, 6.0, 'Calle Bolivia, 120', NULL, NULL, 'AVAILABLE', 'OpenStreetMap',
     (SELECT reported_at + interval '30 seconds' FROM incident WHERE public_id = 'e1000000-0000-4000-8000-000000000003')),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000004'),
     ST_SetSRID(ST_MakePoint(-4.43520, 36.71690), 4326)::geography, 5.0, 'Avenida de Andalucía, 12', NULL, NULL, 'AVAILABLE', 'OpenStreetMap',
     (SELECT reported_at + interval '30 seconds' FROM incident WHERE public_id = 'e1000000-0000-4000-8000-000000000004')),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000005'),
     ST_SetSRID(ST_MakePoint(-4.41620, 36.71870), 4326)::geography, 12.0, 'Paseo del Parque, 3', NULL, NULL, 'AVAILABLE', 'OpenStreetMap',
     (SELECT reported_at + interval '30 seconds' FROM incident WHERE public_id = 'e1000000-0000-4000-8000-000000000005')),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000006'),
     ST_SetSRID(ST_MakePoint(-4.42110, 36.72180), 4326)::geography, 15.0, 'Calle Comedias, 9', NULL, NULL, 'AVAILABLE', 'OpenStreetMap',
     (SELECT reported_at + interval '30 seconds' FROM incident WHERE public_id = 'e1000000-0000-4000-8000-000000000006')),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000007'),
     ST_SetSRID(ST_MakePoint(-4.39950, 36.71950), 4326)::geography, 8.0, 'Paseo Marítimo Pablo Ruiz Picasso, 40', NULL, NULL, 'AVAILABLE', 'OpenStreetMap',
     (SELECT reported_at + interval '30 seconds' FROM incident WHERE public_id = 'e1000000-0000-4000-8000-000000000007')),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000008'),
     ST_SetSRID(ST_MakePoint(-4.41470, 36.71980), 4326)::geography, 10.0, 'Jardines de Pedro Luis Alonso', NULL, NULL, 'AVAILABLE', 'OpenStreetMap',
     (SELECT reported_at + interval '30 seconds' FROM incident WHERE public_id = 'e1000000-0000-4000-8000-000000000008')),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000009'),
     ST_SetSRID(ST_MakePoint(-4.42430, 36.72420), 4326)::geography, 7.0, 'Calle Carretería, 50', NULL, NULL, 'AVAILABLE', 'OpenStreetMap',
     (SELECT reported_at + interval '30 seconds' FROM incident WHERE public_id = 'e1000000-0000-4000-8000-000000000009')),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000010'),
     ST_SetSRID(ST_MakePoint(-4.42340, 36.71770), 4326)::geography, 4.0, 'Alameda Principal, 21', NULL, NULL, 'AVAILABLE', 'OpenStreetMap',
     (SELECT reported_at + interval '30 seconds' FROM incident WHERE public_id = 'e1000000-0000-4000-8000-000000000010')),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000011'),
     ST_SetSRID(ST_MakePoint(-4.41530, 36.72550), 4326)::geography, 6.0, 'Calle Victoria, 60', NULL, NULL, 'AVAILABLE', 'OpenStreetMap',
     (SELECT reported_at + interval '30 seconds' FROM incident WHERE public_id = 'e1000000-0000-4000-8000-000000000011')),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000012'),
     ST_SetSRID(ST_MakePoint(-4.44830, 36.69700), 4326)::geography, 11.0, 'Parque del Oeste', NULL, NULL, 'AVAILABLE', 'OpenStreetMap',
     (SELECT reported_at + interval '30 seconds' FROM incident WHERE public_id = 'e1000000-0000-4000-8000-000000000012')),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000013'),
     ST_SetSRID(ST_MakePoint(-4.44000, 36.70640), 4326)::geography, 5.0, 'Calle Héroe de Sostoa, 95', NULL, NULL, 'AVAILABLE', 'OpenStreetMap',
     (SELECT reported_at + interval '30 seconds' FROM incident WHERE public_id = 'e1000000-0000-4000-8000-000000000013')),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000014'),
     ST_SetSRID(ST_MakePoint(-4.42080, 36.72100), 4326)::geography, 8.0, 'Plaza de la Constitución', NULL, NULL, 'AVAILABLE', 'OpenStreetMap',
     (SELECT reported_at + interval '30 seconds' FROM incident WHERE public_id = 'e1000000-0000-4000-8000-000000000014')),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000015'),
     ST_SetSRID(ST_MakePoint(-4.47780, 36.71720), 4326)::geography, 6.0, 'Calle Navarro Ledesma, 200', NULL, NULL, 'AVAILABLE', 'OpenStreetMap',
     (SELECT reported_at + interval '30 seconds' FROM incident WHERE public_id = 'e1000000-0000-4000-8000-000000000015')),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000016'),
     ST_SetSRID(ST_MakePoint(-4.43530, 36.71695), 4326)::geography, 12.0, 'Avenida de Andalucía, 12', NULL, NULL, 'AVAILABLE', 'OpenStreetMap',
     (SELECT reported_at + interval '30 seconds' FROM incident WHERE public_id = 'e1000000-0000-4000-8000-000000000016'));

-- Only transitions of the ADR-0020 table (IncidentTransition), made by who may make them. The
-- associated data has the format Incident.changeStatus writes.
INSERT INTO status_change (public_id, incident_id, actor_id, instant, previous_status, new_status, reason,
                           associated_data, visible_to_citizen) VALUES
    ('e2000000-0000-4000-8000-000000001001', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000001'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'),
     '2026-11-01T19:30:00Z', NULL, 'REPORTED', NULL, NULL, true),

    ('e2000000-0000-4000-8000-000000002001', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000002'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'),
     '2026-10-31T10:00:00Z', NULL, 'REPORTED', NULL, NULL, true),
    ('e2000000-0000-4000-8000-000000002002', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000002'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'),
     '2026-10-31T12:15:00Z', 'REPORTED', 'REPORTED',
     'Which part of the square is it? Please add a photo so the crew can find the stones.',
     '{"action": "INFORMATION_REQUESTED"}', true),

    ('e2000000-0000-4000-8000-000000003001', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000003'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'),
     '2026-11-01T08:45:00Z', NULL, 'REPORTED', NULL, NULL, true),

    ('e2000000-0000-4000-8000-000000004001', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000004'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'),
     '2026-10-30T07:40:00Z', NULL, 'REPORTED', NULL, NULL, true),
    ('e2000000-0000-4000-8000-000000004002', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000004'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'),
     '2026-10-30T09:00:00Z', 'REPORTED', 'VALIDATED', NULL, NULL, true),

    ('e2000000-0000-4000-8000-000000005001', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000005'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'),
     '2026-10-30T16:20:00Z', NULL, 'REPORTED', NULL, NULL, true),
    ('e2000000-0000-4000-8000-000000005002', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000005'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'),
     '2026-10-31T09:10:00Z', 'REPORTED', 'VALIDATED', NULL, NULL, true),

    ('e2000000-0000-4000-8000-000000006001', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000006'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'),
     '2026-10-29T23:10:00Z', NULL, 'REPORTED', NULL, NULL, true),
    ('e2000000-0000-4000-8000-000000006002', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000006'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'),
     '2026-10-30T08:30:00Z', 'REPORTED', 'REJECTED',
     'Noise from bars is handled by the Municipal Police (092). Please contact them directly.', NULL, true),

    ('e2000000-0000-4000-8000-000000007001', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000007'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'),
     '2026-10-29T09:00:00Z', NULL, 'REPORTED', NULL, NULL, true),
    ('e2000000-0000-4000-8000-000000007002', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000007'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'),
     '2026-10-29T11:00:00Z', 'REPORTED', 'REJECTED',
     'Duplicate of a report about the same sign that is already being handled.', NULL, true),

    ('e2000000-0000-4000-8000-000000008001', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000008'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'),
     '2026-10-28T08:00:00Z', NULL, 'REPORTED', NULL, NULL, true),
    ('e2000000-0000-4000-8000-000000008002', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000008'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'),
     '2026-10-28T09:30:00Z', 'REPORTED', 'VALIDATED', NULL, NULL, true),
    ('e2000000-0000-4000-8000-000000008003', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000008'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'),
     '2026-10-28T10:00:00Z', 'VALIDATED', 'ASSIGNED', NULL,
     '{"departmentId": "45e862fd-d303-4128-961d-a135e3831aa4", "technicianId": "e0000000-0000-4000-8000-000000000003"}', true),

    ('e2000000-0000-4000-8000-000000009001', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000009'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'),
     '2026-10-28T15:00:00Z', NULL, 'REPORTED', NULL, NULL, true),
    ('e2000000-0000-4000-8000-000000009002', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000009'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'),
     '2026-10-29T08:00:00Z', 'REPORTED', 'VALIDATED', NULL, NULL, true),
    ('e2000000-0000-4000-8000-000000009003', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000009'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'),
     '2026-10-29T08:30:00Z', 'VALIDATED', 'ASSIGNED', NULL,
     '{"departmentId": "58998fe5-1698-4410-b0d0-780ae78361a6"}', true),

    ('e2000000-0000-4000-8000-000000010001', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000010'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'),
     '2026-10-27T07:30:00Z', NULL, 'REPORTED', NULL, NULL, true),
    ('e2000000-0000-4000-8000-000000010002', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000010'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'),
     '2026-10-27T07:50:00Z', 'REPORTED', 'VALIDATED', NULL, NULL, true),
    ('e2000000-0000-4000-8000-000000010003', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000010'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'),
     '2026-10-27T08:00:00Z', 'VALIDATED', 'ASSIGNED', NULL,
     '{"departmentId": "d4f68abd-56f1-49c2-9de4-16af258b1bb9", "technicianId": "e0000000-0000-4000-8000-000000000003"}', true),
    ('e2000000-0000-4000-8000-000000010004', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000010'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000003'),
     '2026-10-27T08:40:00Z', 'ASSIGNED', 'IN_PROGRESS', NULL, NULL, true),

    ('e2000000-0000-4000-8000-000000011001', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000011'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'),
     '2026-10-26T10:00:00Z', NULL, 'REPORTED', NULL, NULL, true),
    ('e2000000-0000-4000-8000-000000011002', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000011'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'),
     '2026-10-26T12:00:00Z', 'REPORTED', 'VALIDATED', NULL, NULL, true),
    ('e2000000-0000-4000-8000-000000011003', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000011'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'),
     '2026-10-26T12:30:00Z', 'VALIDATED', 'ASSIGNED', NULL,
     '{"departmentId": "45e862fd-d303-4128-961d-a135e3831aa4", "technicianId": "e0000000-0000-4000-8000-000000000003"}', true),
    ('e2000000-0000-4000-8000-000000011004', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000011'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000003'),
     '2026-10-27T09:00:00Z', 'ASSIGNED', 'IN_PROGRESS', NULL, NULL, true),

    ('e2000000-0000-4000-8000-000000012001', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000012'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'),
     '2026-10-24T17:00:00Z', NULL, 'REPORTED', NULL, NULL, true),
    ('e2000000-0000-4000-8000-000000012002', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000012'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'),
     '2026-10-25T09:00:00Z', 'REPORTED', 'VALIDATED', NULL, NULL, true),
    ('e2000000-0000-4000-8000-000000012003', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000012'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'),
     '2026-10-25T09:15:00Z', 'VALIDATED', 'ASSIGNED', NULL,
     '{"departmentId": "45e862fd-d303-4128-961d-a135e3831aa4", "technicianId": "e0000000-0000-4000-8000-000000000003"}', true),
    ('e2000000-0000-4000-8000-000000012004', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000012'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000003'),
     '2026-10-25T11:00:00Z', 'ASSIGNED', 'IN_PROGRESS', NULL, NULL, true),
    ('e2000000-0000-4000-8000-000000012005', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000012'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000003'),
     '2026-10-25T13:30:00Z', 'IN_PROGRESS', 'RESOLVED', 'Chain replaced and the swing checked for safety.', NULL, true),

    ('e2000000-0000-4000-8000-000000013001', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000013'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'),
     '2026-10-23T21:00:00Z', NULL, 'REPORTED', NULL, NULL, true),
    ('e2000000-0000-4000-8000-000000013002', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000013'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'),
     '2026-10-24T08:00:00Z', 'REPORTED', 'VALIDATED', NULL, NULL, true),
    ('e2000000-0000-4000-8000-000000013003', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000013'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'),
     '2026-10-24T08:10:00Z', 'VALIDATED', 'ASSIGNED', NULL,
     '{"departmentId": "502a9777-6043-40b4-afd6-2b57cc0f055a", "technicianId": "e0000000-0000-4000-8000-000000000003"}', true),
    ('e2000000-0000-4000-8000-000000013004', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000013'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000003'),
     '2026-10-24T10:00:00Z', 'ASSIGNED', 'IN_PROGRESS', NULL, NULL, true),
    ('e2000000-0000-4000-8000-000000013005', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000013'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000003'),
     '2026-10-24T12:40:00Z', 'IN_PROGRESS', 'RESOLVED', 'Faulty fuse in the street cabinet replaced; every light works.', NULL, true),

    ('e2000000-0000-4000-8000-000000014001', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000014'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'),
     '2026-10-20T11:00:00Z', NULL, 'REPORTED', NULL, NULL, true),
    ('e2000000-0000-4000-8000-000000014002', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000014'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'),
     '2026-10-20T12:00:00Z', 'REPORTED', 'VALIDATED', NULL, NULL, true),
    ('e2000000-0000-4000-8000-000000014003', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000014'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'),
     '2026-10-20T12:20:00Z', 'VALIDATED', 'ASSIGNED', NULL,
     '{"departmentId": "0d339d5b-7a6f-4004-a51a-943eb7d79ee3", "technicianId": "e0000000-0000-4000-8000-000000000003"}', true),
    ('e2000000-0000-4000-8000-000000014004', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000014'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000003'),
     '2026-10-21T08:30:00Z', 'ASSIGNED', 'IN_PROGRESS', NULL, NULL, true),
    ('e2000000-0000-4000-8000-000000014005', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000014'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000003'),
     '2026-10-21T12:00:00Z', 'IN_PROGRESS', 'RESOLVED', 'Valve seal replaced.', NULL, true),
    ('e2000000-0000-4000-8000-000000014006', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000014'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'),
     '2026-10-23T09:15:00Z', 'RESOLVED', 'REOPENED', 'The citizen reports that the fountain is leaking again.', NULL, true),

    ('e2000000-0000-4000-8000-000000015001', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000015'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'),
     '2026-10-18T09:30:00Z', NULL, 'REPORTED', NULL, NULL, true),
    ('e2000000-0000-4000-8000-000000015002', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000015'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'),
     '2026-10-18T10:00:00Z', 'REPORTED', 'VALIDATED', NULL, NULL, true),
    ('e2000000-0000-4000-8000-000000015003', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000015'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'),
     '2026-10-18T10:15:00Z', 'VALIDATED', 'ASSIGNED', NULL,
     '{"departmentId": "58998fe5-1698-4410-b0d0-780ae78361a6", "technicianId": "e0000000-0000-4000-8000-000000000003"}', true),
    ('e2000000-0000-4000-8000-000000015004', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000015'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000003'),
     '2026-10-18T12:00:00Z', 'ASSIGNED', 'IN_PROGRESS', NULL, NULL, true),
    ('e2000000-0000-4000-8000-000000015005', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000015'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000003'),
     '2026-10-18T15:30:00Z', 'IN_PROGRESS', 'RESOLVED', 'Furniture collected and taken to the recycling point.', NULL, true),
    ('e2000000-0000-4000-8000-000000015006', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000015'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'),
     '2026-10-19T09:00:00Z', 'RESOLVED', 'CLOSED', NULL, NULL, true),

    ('e2000000-0000-4000-8000-000000016001', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000016'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000001'),
     '2026-10-30T08:10:00Z', NULL, 'REPORTED', NULL, NULL, true);
-- The merge of 16 into 4 adds one entry to each history, after the reports below.

-- One row per ASSIGNMENT entry above.
INSERT INTO assignment (public_id, incident_id, department_id, technician_id, team, assigned_at, is_active) VALUES
    ('e4000000-0000-4000-8000-000000008001', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000008'),
     pg_temp.key_of('department', '45e862fd-d303-4128-961d-a135e3831aa4'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000003'), NULL, '2026-10-28T10:00:00Z', true),
    ('e4000000-0000-4000-8000-000000009001', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000009'),
     pg_temp.key_of('department', '58998fe5-1698-4410-b0d0-780ae78361a6'), NULL, 'Graffiti removal crew', '2026-10-29T08:30:00Z', true),
    ('e4000000-0000-4000-8000-000000010001', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000010'),
     pg_temp.key_of('department', 'd4f68abd-56f1-49c2-9de4-16af258b1bb9'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000003'), NULL, '2026-10-27T08:00:00Z', true),
    ('e4000000-0000-4000-8000-000000011001', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000011'),
     pg_temp.key_of('department', '45e862fd-d303-4128-961d-a135e3831aa4'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000003'), NULL, '2026-10-26T12:30:00Z', true),
    ('e4000000-0000-4000-8000-000000012001', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000012'),
     pg_temp.key_of('department', '45e862fd-d303-4128-961d-a135e3831aa4'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000003'), NULL, '2026-10-25T09:15:00Z', true),
    ('e4000000-0000-4000-8000-000000013001', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000013'),
     pg_temp.key_of('department', '502a9777-6043-40b4-afd6-2b57cc0f055a'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000003'), NULL, '2026-10-24T08:10:00Z', true),
    ('e4000000-0000-4000-8000-000000014001', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000014'),
     pg_temp.key_of('department', '0d339d5b-7a6f-4004-a51a-943eb7d79ee3'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000003'), NULL, '2026-10-20T12:20:00Z', true),
    ('e4000000-0000-4000-8000-000000015001', pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000015'),
     pg_temp.key_of('department', '58998fe5-1698-4410-b0d0-780ae78361a6'), pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000003'), NULL, '2026-10-18T10:15:00Z', true);

-- The weather of each incident, as the worker of ADR-0018 stores it: the real values of Open-Meteo for
-- its position and the 15-minute step of its report, taken once from Open-Meteo's historical data
-- (historical-forecast-api.open-meteo.com, minutely_15), so the demo shows the weather without
-- calling Open-Meteo. captured_at is 30 seconds after the report, one run of the worker.
INSERT INTO urban_context (incident_id, weather, traffic_status, event, status, captured_at) VALUES
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000001'), 'PARTLY_CLOUDY', NULL, NULL, 'COMPLETE', '2026-11-01T19:30:30Z'),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000002'), 'PARTLY_CLOUDY', NULL, NULL, 'COMPLETE', '2026-10-31T10:00:30Z'),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000003'), 'PARTLY_CLOUDY', NULL, NULL, 'COMPLETE', '2026-11-01T08:45:30Z'),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000004'), 'CLOUDY', NULL, NULL, 'COMPLETE', '2026-10-30T07:40:30Z'),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000005'), 'CLOUDY', NULL, NULL, 'COMPLETE', '2026-10-30T16:20:30Z'),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000006'), 'PARTLY_CLOUDY', NULL, NULL, 'COMPLETE', '2026-10-29T23:10:30Z'),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000007'), 'PARTLY_CLOUDY', NULL, NULL, 'COMPLETE', '2026-10-29T09:00:30Z'),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000008'), 'PARTLY_CLOUDY', NULL, NULL, 'COMPLETE', '2026-10-28T08:00:30Z'),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000009'), 'SUNNY', NULL, NULL, 'COMPLETE', '2026-10-28T15:00:30Z'),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000010'), 'CLOUDY', NULL, NULL, 'COMPLETE', '2026-10-27T07:30:30Z'),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000011'), 'SUNNY', NULL, NULL, 'COMPLETE', '2026-10-26T10:00:30Z'),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000012'), 'SUNNY', NULL, NULL, 'COMPLETE', '2026-10-24T17:00:30Z'),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000013'), 'SUNNY', NULL, NULL, 'COMPLETE', '2026-10-23T21:00:30Z'),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000014'), 'CLOUDY', NULL, NULL, 'COMPLETE', '2026-10-20T11:00:30Z'),
    (pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000015'), 'STORMY', NULL, NULL, 'COMPLETE', '2026-10-18T09:30:30Z');

-- One observation per raw value, with the instant Open-Meteo gives and the ingestion instant apart.
INSERT INTO external_observation (urban_context_id, source, measurement_type, value, unit, quality,
                                  observation_instant, ingestion_date, expiration_date, status) VALUES
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000001')), 'Open-Meteo', 'WEATHER_CODE', '1', 'WMO', NULL,
     '2026-11-01T19:30:00Z', '2026-11-01T19:30:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000001')), 'Open-Meteo', 'WIND_SPEED', '4.0', 'km/h', NULL,
     '2026-11-01T19:30:00Z', '2026-11-01T19:30:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000001')), 'Open-Meteo', 'PRECIPITATION', '0.0', 'mm', NULL,
     '2026-11-01T19:30:00Z', '2026-11-01T19:30:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000002')), 'Open-Meteo', 'WEATHER_CODE', '1', 'WMO', NULL,
     '2026-10-31T10:00:00Z', '2026-10-31T10:00:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000002')), 'Open-Meteo', 'WIND_SPEED', '2.9', 'km/h', NULL,
     '2026-10-31T10:00:00Z', '2026-10-31T10:00:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000002')), 'Open-Meteo', 'PRECIPITATION', '0.0', 'mm', NULL,
     '2026-10-31T10:00:00Z', '2026-10-31T10:00:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000003')), 'Open-Meteo', 'WEATHER_CODE', '2', 'WMO', NULL,
     '2026-11-01T08:45:00Z', '2026-11-01T08:45:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000003')), 'Open-Meteo', 'WIND_SPEED', '1.5', 'km/h', NULL,
     '2026-11-01T08:45:00Z', '2026-11-01T08:45:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000003')), 'Open-Meteo', 'PRECIPITATION', '0.0', 'mm', NULL,
     '2026-11-01T08:45:00Z', '2026-11-01T08:45:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000004')), 'Open-Meteo', 'WEATHER_CODE', '3', 'WMO', NULL,
     '2026-10-30T07:30:00Z', '2026-10-30T07:40:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000004')), 'Open-Meteo', 'WIND_SPEED', '5.2', 'km/h', NULL,
     '2026-10-30T07:30:00Z', '2026-10-30T07:40:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000004')), 'Open-Meteo', 'PRECIPITATION', '0.0', 'mm', NULL,
     '2026-10-30T07:30:00Z', '2026-10-30T07:40:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000005')), 'Open-Meteo', 'WEATHER_CODE', '3', 'WMO', NULL,
     '2026-10-30T16:15:00Z', '2026-10-30T16:20:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000005')), 'Open-Meteo', 'WIND_SPEED', '5.5', 'km/h', NULL,
     '2026-10-30T16:15:00Z', '2026-10-30T16:20:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000005')), 'Open-Meteo', 'PRECIPITATION', '0.0', 'mm', NULL,
     '2026-10-30T16:15:00Z', '2026-10-30T16:20:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000006')), 'Open-Meteo', 'WEATHER_CODE', '2', 'WMO', NULL,
     '2026-10-29T23:00:00Z', '2026-10-29T23:10:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000006')), 'Open-Meteo', 'WIND_SPEED', '6.1', 'km/h', NULL,
     '2026-10-29T23:00:00Z', '2026-10-29T23:10:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000006')), 'Open-Meteo', 'PRECIPITATION', '0.0', 'mm', NULL,
     '2026-10-29T23:00:00Z', '2026-10-29T23:10:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000007')), 'Open-Meteo', 'WEATHER_CODE', '2', 'WMO', NULL,
     '2026-10-29T09:00:00Z', '2026-10-29T09:00:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000007')), 'Open-Meteo', 'WIND_SPEED', '1.1', 'km/h', NULL,
     '2026-10-29T09:00:00Z', '2026-10-29T09:00:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000007')), 'Open-Meteo', 'PRECIPITATION', '0.0', 'mm', NULL,
     '2026-10-29T09:00:00Z', '2026-10-29T09:00:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000008')), 'Open-Meteo', 'WEATHER_CODE', '1', 'WMO', NULL,
     '2026-10-28T08:00:00Z', '2026-10-28T08:00:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000008')), 'Open-Meteo', 'WIND_SPEED', '4.7', 'km/h', NULL,
     '2026-10-28T08:00:00Z', '2026-10-28T08:00:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000008')), 'Open-Meteo', 'PRECIPITATION', '0.0', 'mm', NULL,
     '2026-10-28T08:00:00Z', '2026-10-28T08:00:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000009')), 'Open-Meteo', 'WEATHER_CODE', '0', 'WMO', NULL,
     '2026-10-28T15:00:00Z', '2026-10-28T15:00:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000009')), 'Open-Meteo', 'WIND_SPEED', '10.3', 'km/h', NULL,
     '2026-10-28T15:00:00Z', '2026-10-28T15:00:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000009')), 'Open-Meteo', 'PRECIPITATION', '0.0', 'mm', NULL,
     '2026-10-28T15:00:00Z', '2026-10-28T15:00:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000010')), 'Open-Meteo', 'WEATHER_CODE', '3', 'WMO', NULL,
     '2026-10-27T07:30:00Z', '2026-10-27T07:30:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000010')), 'Open-Meteo', 'WIND_SPEED', '7.2', 'km/h', NULL,
     '2026-10-27T07:30:00Z', '2026-10-27T07:30:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000010')), 'Open-Meteo', 'PRECIPITATION', '0.0', 'mm', NULL,
     '2026-10-27T07:30:00Z', '2026-10-27T07:30:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000011')), 'Open-Meteo', 'WEATHER_CODE', '0', 'WMO', NULL,
     '2026-10-26T10:00:00Z', '2026-10-26T10:00:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000011')), 'Open-Meteo', 'WIND_SPEED', '2.8', 'km/h', NULL,
     '2026-10-26T10:00:00Z', '2026-10-26T10:00:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000011')), 'Open-Meteo', 'PRECIPITATION', '0.0', 'mm', NULL,
     '2026-10-26T10:00:00Z', '2026-10-26T10:00:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000012')), 'Open-Meteo', 'WEATHER_CODE', '0', 'WMO', NULL,
     '2026-10-24T17:00:00Z', '2026-10-24T17:00:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000012')), 'Open-Meteo', 'WIND_SPEED', '4.2', 'km/h', NULL,
     '2026-10-24T17:00:00Z', '2026-10-24T17:00:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000012')), 'Open-Meteo', 'PRECIPITATION', '0.0', 'mm', NULL,
     '2026-10-24T17:00:00Z', '2026-10-24T17:00:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000013')), 'Open-Meteo', 'WEATHER_CODE', '0', 'WMO', NULL,
     '2026-10-23T21:00:00Z', '2026-10-23T21:00:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000013')), 'Open-Meteo', 'WIND_SPEED', '10.2', 'km/h', NULL,
     '2026-10-23T21:00:00Z', '2026-10-23T21:00:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000013')), 'Open-Meteo', 'PRECIPITATION', '0.0', 'mm', NULL,
     '2026-10-23T21:00:00Z', '2026-10-23T21:00:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000014')), 'Open-Meteo', 'WEATHER_CODE', '3', 'WMO', NULL,
     '2026-10-20T11:00:00Z', '2026-10-20T11:00:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000014')), 'Open-Meteo', 'WIND_SPEED', '5.7', 'km/h', NULL,
     '2026-10-20T11:00:00Z', '2026-10-20T11:00:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000014')), 'Open-Meteo', 'PRECIPITATION', '0.0', 'mm', NULL,
     '2026-10-20T11:00:00Z', '2026-10-20T11:00:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000015')), 'Open-Meteo', 'WEATHER_CODE', '95', 'WMO', NULL,
     '2026-10-18T09:30:00Z', '2026-10-18T09:30:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000015')), 'Open-Meteo', 'WIND_SPEED', '2.8', 'km/h', NULL,
     '2026-10-18T09:30:00Z', '2026-10-18T09:30:30Z', NULL, 'VALID'),
    ((SELECT id FROM urban_context WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000015')), 'Open-Meteo', 'PRECIPITATION', '0.5', 'mm', NULL,
     '2026-10-18T09:30:00Z', '2026-10-18T09:30:30Z', NULL, 'VALID');

-- Reports (ADR-0029): the one that opened each incident, with what its citizen sent, and the
-- citizen's photos belong to it.
INSERT INTO report (reporter_id, incident_id, origin_incident_id, category_id, title, description,
                    coordinates, accuracy, reported_at)
SELECT i.reporter_id, i.id, i.id, i.category_id, i.title, i.description, l.coordinates, l.accuracy,
       i.reported_at
FROM incident i
         JOIN location l ON l.incident_id = i.id
ORDER BY i.id;

UPDATE attachment a
SET report_id = r.id
FROM report r
         JOIN incident i ON i.id = r.origin_incident_id
WHERE a.incident_id = i.id
  AND a.uploader_id = i.reporter_id
  AND a.comment_id IS NULL;

-- The operator merged 16 into 4, as IncidentMergeService does: 16 ends MERGED and points to 4, one
-- entry in each history at the same instant (the one of 4 only staff see), and the report of 16
-- moves to 4. The audit trail stays empty, as for the other actions.
UPDATE incident
SET status         = 'MERGED',
    merged_into_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000004')
WHERE public_id = 'e1000000-0000-4000-8000-000000000016';

INSERT INTO status_change (public_id, incident_id, actor_id, instant, previous_status, new_status, reason,
                           associated_data, visible_to_citizen)
SELECT 'e2000000-0000-4000-8000-000000016002'::uuid, pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000016'),
       pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'), '2026-10-30T09:30:00Z'::timestamptz, 'REPORTED', 'MERGED',
       'The same pothole: the bus stop is next to number 12.',
       jsonb_build_object('action', 'MERGED', 'targetIncidentId', 'e1000000-0000-4000-8000-000000000004',
                          'reportIds', jsonb_agg(r.public_id ORDER BY r.id)), true
FROM report r
WHERE r.incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000016')
UNION ALL
SELECT 'e2000000-0000-4000-8000-000000004003'::uuid, pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000004'),
       pg_temp.key_of('users', 'e0000000-0000-4000-8000-000000000002'), '2026-10-30T09:30:00Z'::timestamptz, 'VALIDATED', 'VALIDATED',
       'The same pothole: the bus stop is next to number 12.',
       jsonb_build_object('action', 'REPORTS_MERGED', 'mergedIncidentId', 'e1000000-0000-4000-8000-000000000016',
                          'reportIds', jsonb_agg(r.public_id ORDER BY r.id)), false
FROM report r
WHERE r.incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000016');

UPDATE report
SET incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000004')
WHERE incident_id = pg_temp.key_of('incident', 'e1000000-0000-4000-8000-000000000016');

DROP FUNCTION pg_temp.key_of(regclass, uuid);
