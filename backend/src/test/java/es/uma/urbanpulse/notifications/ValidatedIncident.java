package es.uma.urbanpulse.notifications;

import es.uma.urbanpulse.TestHistories;
import es.uma.urbanpulse.TestReports;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * A citizen with both channels on and a registered phone, and their incident, which an operator has
 * just validated. Everything is inserted with SQL, so no notification exists until a test hands the
 * validation to {@code CitizenNotifications}.
 */
record ValidatedIncident(Long citizen, Long operator, Long incident, Long validation) {

    private static final Instant REPORTED_AT = Instant.parse("2026-11-02T09:00:00Z");
    private static final Instant VALIDATED_AT = Instant.parse("2026-11-02T10:00:00Z");

    static ValidatedIncident insert(JdbcTemplate jdbc) {
        Long citizen = user(jdbc, "CITIZEN");
        Long operator = user(jdbc, "MUNICIPAL_OPERATOR");
        jdbc.update(
                "UPDATE users SET notify_by_push = true, notify_by_email = true WHERE id = ?",
                citizen);
        jdbc.update(
                "INSERT INTO push_token (user_id, token, created_at, last_registered_at)"
                        + " VALUES (?, ?, ?, ?)",
                citizen,
                "ExponentPushToken[" + UUID.randomUUID() + "]",
                Timestamp.from(REPORTED_AT),
                Timestamp.from(REPORTED_AT));
        Long incident =
                jdbc.queryForObject(
                        "INSERT INTO incident (reporter_id, title, description, status, reported_at,"
                                + " updated_at) VALUES (?, 'Broken streetlight', 'The lamp is off.',"
                                + " 'VALIDATED', ?, ?) RETURNING id",
                        Long.class,
                        citizen,
                        Timestamp.from(REPORTED_AT),
                        Timestamp.from(VALIDATED_AT));
        jdbc.update(
                "INSERT INTO status_change (incident_id, actor_id, instant, previous_status,"
                        + " new_status, visible_to_citizen) VALUES (?, ?, ?, NULL, 'REPORTED', true)",
                incident,
                citizen,
                Timestamp.from(REPORTED_AT));
        Long validation =
                jdbc.queryForObject(
                        "INSERT INTO status_change (incident_id, actor_id, instant, previous_status,"
                                + " new_status, visible_to_citizen)"
                                + " VALUES (?, ?, ?, 'REPORTED', 'VALIDATED', true) RETURNING id",
                        Long.class,
                        incident,
                        operator,
                        Timestamp.from(VALIDATED_AT));
        // The citizens notified of a change are those with a report in the incident (ADR-0029).
        TestReports.openTheIncidentsWithoutOne(jdbc);
        return new ValidatedIncident(citizen, operator, incident, validation);
    }

    /** Deletes the rows of {@link #insert}, with the notifications of the incident. */
    void delete(JdbcTemplate jdbc) {
        TestHistories.delete(jdbc, "incident_id = ?", incident);
        TestReports.deleteOfIncidents(jdbc, "id = ?", incident);
        jdbc.update("DELETE FROM incident WHERE id = ?", incident);
        jdbc.update("DELETE FROM push_token WHERE user_id = ?", citizen);
        jdbc.update("DELETE FROM users WHERE id IN (?, ?)", citizen, operator);
    }

    private static Long user(JdbcTemplate jdbc, String role) {
        return jdbc.queryForObject(
                "INSERT INTO users (name, email, password_hash, role)"
                        + " VALUES (?, ?, '{bcrypt}not-used', ?) RETURNING id",
                Long.class,
                "Test " + role,
                role.toLowerCase() + "-" + UUID.randomUUID() + "@example.com",
                role);
    }
}
