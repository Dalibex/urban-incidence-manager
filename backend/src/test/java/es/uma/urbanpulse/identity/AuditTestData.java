package es.uma.urbanpulse.identity;

import es.uma.urbanpulse.TestReports;
import es.uma.urbanpulse.identity.entity.Role;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Inserts, with SQL, the users, incidents and audit entries that the integration tests of the audit
 * trail read back through HTTP. It does not depend on Spring: the test gives it its {@link
 * JdbcTemplate}, so the rows follow the transaction of the test.
 */
final class AuditTestData {

    private final JdbcTemplate jdbc;
    private final Instant reportedAt;

    /** {@code reportedAt} is the report and update time of the incidents it creates. */
    AuditTestData(JdbcTemplate jdbc, Instant reportedAt) {
        this.jdbc = jdbc;
        this.reportedAt = reportedAt;
    }

    /** An entry about a user, as the services write it: the role before and after. */
    UUID entry(UUID actor, String action, Instant instant, UUID targetUser) {
        return jdbc.queryForObject(
                "INSERT INTO audit_log (actor_id, instant, action, target_id, target_type, details)"
                        + " VALUES ((SELECT id FROM users WHERE public_id = ?), ?, ?, ?, 'USER',"
                        + " '{\"before\": {\"role\": \"TECHNICIAN\"},"
                        + " \"after\": {\"role\": \"MUNICIPAL_OPERATOR\"}}'::jsonb)"
                        + " RETURNING public_id",
                UUID.class,
                actor,
                Timestamp.from(instant),
                action,
                targetUser);
    }

    /** A row of {@code status_change}; {@code associatedData} is JSON text or {@code null}. */
    UUID statusChange(
            UUID incident,
            UUID actor,
            Instant instant,
            String previous,
            String next,
            String reason,
            String associatedData) {
        return jdbc.queryForObject(
                "INSERT INTO status_change (incident_id, actor_id, instant, previous_status,"
                        + " new_status, reason, associated_data, visible_to_citizen) VALUES"
                        + " ((SELECT id FROM incident WHERE public_id = ?),"
                        + " (SELECT id FROM users WHERE public_id = ?), ?, ?, ?, ?, ?::jsonb, true)"
                        + " RETURNING public_id",
                UUID.class,
                incident,
                actor,
                Timestamp.from(instant),
                previous,
                next,
                reason,
                associatedData);
    }

    UUID comment(
            UUID incident, UUID author, String text, Instant createdAt, boolean visibleToCitizen) {
        return jdbc.queryForObject(
                "INSERT INTO comment (incident_id, author_id, text, created_at,"
                        + " visible_to_citizen) VALUES"
                        + " ((SELECT id FROM incident WHERE public_id = ?),"
                        + " (SELECT id FROM users WHERE public_id = ?), ?, ?, ?)"
                        + " RETURNING public_id",
                UUID.class,
                incident,
                author,
                text,
                Timestamp.from(createdAt),
                visibleToCitizen);
    }

    /** A classification entry about an incident, as the classification service writes it. */
    UUID classification(UUID actor, Instant instant, UUID incident) {
        return jdbc.queryForObject(
                "INSERT INTO audit_log (actor_id, instant, action, target_id, target_type, details)"
                        + " VALUES ((SELECT id FROM users WHERE public_id = ?), ?,"
                        + " 'CLASSIFY_INCIDENT', ?, 'INCIDENT',"
                        + " '{\"before\": {}, \"after\": {\"priority\": \"HIGH\"}}'::jsonb)"
                        + " RETURNING public_id",
                UUID.class,
                actor,
                Timestamp.from(instant),
                incident);
    }

    UUID user(String name, Role role) {
        var email = role.name().toLowerCase() + "-" + UUID.randomUUID() + "@example.com";
        var passwordHash = "{bcrypt}hash-" + UUID.randomUUID();
        return jdbc.queryForObject(
                "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)"
                        + " RETURNING public_id",
                UUID.class,
                name,
                email,
                passwordHash,
                role.name());
    }

    UUID incident(UUID reporter) {
        var incident =
                jdbc.queryForObject(
                        "INSERT INTO incident (reporter_id, title, description, status,"
                                + " reported_at, updated_at)"
                                + " VALUES ((SELECT id FROM users WHERE public_id = ?), 'Broken bench',"
                                + " 'Two slats are missing.', 'REPORTED',"
                                + " ?, ?) RETURNING public_id",
                        UUID.class,
                        reporter,
                        Timestamp.from(reportedAt),
                        Timestamp.from(reportedAt));
        jdbc.update(
                "INSERT INTO location (incident_id, coordinates) VALUES"
                        + " ((SELECT id FROM incident WHERE public_id = ?),"
                        + " ST_SetSRID(ST_MakePoint(-4.42, 36.7196), 4326)::geography)",
                incident);
        TestReports.openTheIncidentsWithoutOne(jdbc);
        return incident;
    }
}
