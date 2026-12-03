package es.uma.urbanpulse.incidents;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;

/**
 * T2 of #340 and the first acceptance criterion of #336: after the migration of ADR-0029 every
 * incident has the report that opened it, with what its citizen sent, and nothing else changes. The
 * schema is migrated up to the version before the reports, incidents are stored there as the
 * application stored them (with and without an {@code Idempotency-Key}, photos of the citizen, of
 * staff and of a comment, a history), and then the rest of the migrations run, as on a database
 * that is upgraded in place. The tests share the database, so the one that starts before the
 * reports runs first.
 */
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class ReportMigrationIT {

    // Same image as TestcontainersConfiguration and docker-compose.yaml.
    private static final PostgreSQLContainer DATABASE =
            new PostgreSQLContainer(
                    DockerImageName.parse("postgis/postgis:18-3.6")
                            .asCompatibleSubstituteFor("postgres"));

    /** The last migration before the reports of V32. */
    private static final String BEFORE_THE_REPORTS = "31";

    private static final UUID IDEMPOTENCY_KEY =
            UUID.fromString("9b2d6f4e-1c3a-4e8b-a7d5-0f6e2c4b8a13");
    private static final String REQUEST_HASH = "a".repeat(64);

    // Everything the migration must leave as it was, row by row, in a stable order.
    private static final List<String> UNCHANGED =
            List.of(
                    "SELECT id, public_id, reporter_id, priority_setter_id, category_id, title,"
                            + " description, status, priority, priority_reason, priority_source,"
                            + " reported_at, updated_at, closed_at, version, idempotency_key,"
                            + " idempotency_request_hash FROM incident ORDER BY id",
                    "SELECT incident_id, ST_AsText(coordinates::geometry) AS coordinates, accuracy,"
                            + " address, address_status FROM location ORDER BY incident_id",
                    "SELECT * FROM status_change ORDER BY id",
                    "SELECT id, public_id, incident_id, comment_id, uploader_id, file_name,"
                            + " storage_key, content_hash FROM attachment ORDER BY id",
                    "SELECT * FROM comment ORDER BY id",
                    "SELECT * FROM audit_entry ORDER BY instant, public_id");

    private static JdbcTemplate jdbc;

    @BeforeAll
    static void startTheDatabase() {
        DATABASE.start();
        jdbc =
                new JdbcTemplate(
                        new DriverManagerDataSource(
                                DATABASE.getJdbcUrl(),
                                DATABASE.getUsername(),
                                DATABASE.getPassword()));
    }

    @AfterAll
    static void stopTheDatabase() {
        DATABASE.stop();
    }

    @Test
    @Order(1)
    void everyIncidentGetsTheReportThatOpenedItAndNothingElseChanges() {
        flyway(BEFORE_THE_REPORTS).migrate();
        long citizen = user("CITIZEN");
        long otherCitizen = user("CITIZEN");
        long operator = user("MUNICIPAL_OPERATOR");
        long category =
                jdbc.queryForObject(
                        "INSERT INTO category (name) VALUES ('Lighting') RETURNING id", Long.class);
        long withKey = incident(citizen, category, IDEMPOTENCY_KEY, 12.5);
        long withoutKey = incident(otherCitizen, null, null, null);
        history(withKey, citizen, operator);
        long citizenPhoto = photo(withKey, citizen, null);
        long staffPhoto = photo(withKey, operator, null);
        long comment =
                jdbc.queryForObject(
                        "INSERT INTO comment (incident_id, author_id, text, created_at,"
                                + " visible_to_citizen) VALUES (?, ?, 'Checked.', now(), false)"
                                + " RETURNING id",
                        Long.class,
                        withKey,
                        operator);
        long commentPhoto = photo(withKey, citizen, comment);
        var before = UNCHANGED.stream().map(jdbc::queryForList).toList();

        flyway(null).migrate();

        assertThat(UNCHANGED.stream().map(jdbc::queryForList).toList()).isEqualTo(before);
        assertThat(jdbc.queryForList("SELECT merged_into_id FROM incident", Long.class))
                .containsOnlyNulls();
        assertThat(count("SELECT count(*) FROM report")).isEqualTo(2);
        assertThat(report(withKey))
                .containsEntry("reporter_id", citizen)
                .containsEntry("incident_id", withKey)
                .containsEntry("category_id", category)
                .containsEntry("title", "Broken streetlight " + withKey)
                .containsEntry("description", "The lamp is off.")
                .containsEntry("coordinates", "POINT(-4.4214 36.7213)")
                .containsEntry("accuracy", 12.5)
                .containsEntry("idempotency_key", IDEMPOTENCY_KEY)
                .containsEntry("idempotency_request_hash", REQUEST_HASH)
                .containsEntry("same_time", true);
        assertThat(report(withoutKey))
                .containsEntry("reporter_id", otherCitizen)
                .containsEntry("incident_id", withoutKey)
                .containsEntry("category_id", null)
                .containsEntry("accuracy", null)
                .containsEntry("idempotency_key", null)
                .containsEntry("idempotency_request_hash", null);
        // Only the photos the reporter added to the incident belong to the report.
        assertThat(reportOfPhoto(citizenPhoto)).isEqualTo(reportId(withKey));
        assertThat(reportOfPhoto(staffPhoto)).isNull();
        assertThat(reportOfPhoto(commentPhoto)).isNull();
    }

    @Test
    @Order(2)
    void theNewConstraintsKeepAMergedIncidentPointingToAnother() {
        flyway(null).migrate();
        long citizen = user("CITIZEN");
        long incident = incident(citizen, null, null, null);

        // MERGED only with the incident it joined, and never itself.
        assertThatThrownBy(
                        () ->
                                jdbc.update(
                                        "UPDATE incident SET status = 'MERGED' WHERE id = ?",
                                        incident))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(
                        () ->
                                jdbc.update(
                                        "UPDATE incident SET status = 'MERGED',"
                                                + " merged_into_id = id WHERE id = ?",
                                        incident))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(
                        () ->
                                jdbc.update(
                                        "UPDATE incident SET merged_into_id = ? WHERE id = ?",
                                        incident(citizen, null, null, null),
                                        incident))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    private static long user(String role) {
        return jdbc.queryForObject(
                "INSERT INTO users (name, email, password_hash, role) VALUES ('Test', ?,"
                        + " '{bcrypt}not-used', ?) RETURNING id",
                Long.class,
                role.toLowerCase() + "-" + UUID.randomUUID() + "@example.com",
                role);
    }

    private static long incident(Long reporter, Long category, UUID key, Double accuracy) {
        long incident =
                jdbc.queryForObject(
                        "INSERT INTO incident (reporter_id, category_id, title, description,"
                                + " status, reported_at, updated_at, idempotency_key,"
                                + " idempotency_request_hash) VALUES (?, ?, 'Broken streetlight',"
                                + " 'The lamp is off.', 'REPORTED', now(), now(), ?, ?)"
                                + " RETURNING id",
                        Long.class,
                        reporter,
                        category,
                        key,
                        key == null ? null : REQUEST_HASH);
        jdbc.update("UPDATE incident SET title = title || ' ' || id WHERE id = ?", incident);
        jdbc.update(
                "INSERT INTO location (incident_id, coordinates, accuracy) VALUES"
                        + " (?, ST_SetSRID(ST_MakePoint(-4.4214, 36.7213), 4326)::geography, ?)",
                incident,
                accuracy);
        return incident;
    }

    private static void history(long incident, long citizen, long operator) {
        jdbc.update(
                "INSERT INTO status_change (incident_id, actor_id, instant, previous_status,"
                        + " new_status, visible_to_citizen) VALUES (?, ?, now(), NULL, 'REPORTED',"
                        + " true), (?, ?, now() + interval '1 hour', 'REPORTED', 'REJECTED', true)",
                incident,
                citizen,
                incident,
                operator);
    }

    private static long photo(long incident, long uploader, Long comment) {
        return jdbc.queryForObject(
                "INSERT INTO attachment (incident_id, comment_id, uploader_id, file_name,"
                        + " file_type, file_size, storage_key, content_hash, uploaded_at)"
                        + " VALUES (?, ?, ?, 'photo.jpg', 'image/jpeg', 100, ?, ?, now())"
                        + " RETURNING id",
                Long.class,
                incident,
                comment,
                uploader,
                "test/" + UUID.randomUUID(),
                UUID.randomUUID().toString().replace("-", "")
                        + UUID.randomUUID().toString().replace("-", ""));
    }

    private static Map<String, Object> report(long incident) {
        return jdbc.queryForMap(
                "SELECT r.reporter_id, r.incident_id, r.category_id, r.title, r.description,"
                        + " ST_AsText(r.coordinates::geometry) AS coordinates, r.accuracy,"
                        + " r.idempotency_key, r.idempotency_request_hash,"
                        + " r.reported_at = i.reported_at AS same_time"
                        + " FROM report r JOIN incident i ON i.id = r.origin_incident_id"
                        + " WHERE r.origin_incident_id = ?",
                incident);
    }

    private static Long reportId(long incident) {
        return jdbc.queryForObject(
                "SELECT id FROM report WHERE origin_incident_id = ?", Long.class, incident);
    }

    private static Long reportOfPhoto(long attachment) {
        return jdbc.queryForObject(
                "SELECT report_id FROM attachment WHERE id = ?", Long.class, attachment);
    }

    private static int count(String sql) {
        return jdbc.queryForObject(sql, Integer.class);
    }

    /** The versioned migrations of the backend, up to {@code target}, or all of them if null. */
    private static Flyway flyway(String target) {
        var configuration =
                Flyway.configure()
                        .dataSource(
                                DATABASE.getJdbcUrl(),
                                DATABASE.getUsername(),
                                DATABASE.getPassword())
                        .locations("classpath:db/migration");
        if (target != null) {
            configuration.target(target);
        }
        return configuration.load();
    }
}
