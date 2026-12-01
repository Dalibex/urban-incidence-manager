package es.uma.urbanpulse;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.FlywayException;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;

/**
 * #369: V25 turns the UUID keys into numbers on a database that already holds data. Every table
 * gets a row with a UUID key before V25, and after it each row keeps its UUID as its public id (or
 * loses it, in a table whose id never leaves the database) and still points to the same rows (T2 of
 * #370). A V25 that fails halfway leaves the schema as it was.
 */
class NumericKeysMigrationIT {

    // Same image as TestcontainersConfiguration and docker-compose.yaml.
    private static final PostgreSQLContainer DATABASE =
            new PostgreSQLContainer(
                    DockerImageName.parse("postgis/postgis:18-3.6")
                            .asCompatibleSubstituteFor("postgres"));

    /** The last migration with UUID keys. */
    private static final String BEFORE_THE_NUMERIC_KEYS = "24";

    /** The migration under test; later ones (V27 deletes the notifications) are not its concern. */
    private static final String NUMERIC_KEYS = "25";

    private static final UUID CITIZEN = UUID.fromString("a0000000-0000-4000-8000-000000000001");
    private static final UUID OPERATOR = UUID.fromString("a0000000-0000-4000-8000-000000000002");
    private static final UUID SESSION = UUID.fromString("a0000000-0000-4000-8000-000000000003");
    private static final UUID INCIDENT = UUID.fromString("a1000000-0000-4000-8000-000000000001");
    private static final UUID HISTORY = UUID.fromString("a2000000-0000-4000-8000-000000000001");
    private static final UUID LOCATION = UUID.fromString("a3000000-0000-4000-8000-000000000001");
    private static final UUID ASSIGNMENT = UUID.fromString("a4000000-0000-4000-8000-000000000001");
    private static final UUID COMMENT = UUID.fromString("a5000000-0000-4000-8000-000000000001");
    private static final UUID PHOTO = UUID.fromString("a6000000-0000-4000-8000-000000000001");
    private static final UUID CONTEXT = UUID.fromString("a7000000-0000-4000-8000-000000000001");
    private static final UUID OBSERVATION = UUID.fromString("a8000000-0000-4000-8000-000000000001");
    private static final UUID ASSET = UUID.fromString("a9000000-0000-4000-8000-000000000001");
    private static final UUID ASSET_LINK = UUID.fromString("aa000000-0000-4000-8000-000000000001");
    private static final UUID NOTIFICATION =
            UUID.fromString("ab000000-0000-4000-8000-000000000001");
    private static final UUID AUDIT_ENTRY = UUID.fromString("ac000000-0000-4000-8000-000000000001");
    private static final UUID CHALLENGE = UUID.fromString("ad000000-0000-4000-8000-000000000001");
    private static final UUID SOURCE = UUID.fromString("ae000000-0000-4000-8000-000000000001");

    /** Every table that holds data, which V25 must not lose. */
    private static final List<String> TABLES =
            List.of(
                    "users",
                    "refresh_token",
                    "mfa_challenges",
                    "audit_log",
                    "category",
                    "department",
                    "incident",
                    "location",
                    "status_change",
                    "assignment",
                    "comment",
                    "attachment",
                    "urban_context",
                    "external_observation",
                    "urban_asset",
                    "incident_asset",
                    "data_source_config",
                    "notification");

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

    /** Each test starts from an empty database, migrated up to the last version with UUID keys. */
    @BeforeEach
    void migrateUpToTheUuidKeys() {
        jdbc.execute("DROP SCHEMA public CASCADE");
        jdbc.execute("CREATE SCHEMA public");
        flyway(BEFORE_THE_NUMERIC_KEYS).migrate();
        storeARowInEveryTable();
    }

    // T2 of #370: nothing is lost, and each row keeps its UUID as its public id.
    @Test
    void everyRowKeepsItsPublicIdAndNothingIsLost() {
        Map<String, Integer> before = rowsPerTable();
        UUID category = category();
        UUID department = department();

        flyway(NUMERIC_KEYS).migrate();

        assertThat(rowsPerTable()).isEqualTo(before);
        assertThat(publicIds("users")).contains(CITIZEN, OPERATOR);
        assertThat(publicIds("refresh_token")).containsExactly(SESSION);
        assertThat(publicIds("incident")).containsExactly(INCIDENT);
        assertThat(publicIds("status_change")).containsExactly(HISTORY);
        assertThat(publicIds("assignment")).containsExactly(ASSIGNMENT);
        assertThat(publicIds("comment")).containsExactly(COMMENT);
        assertThat(publicIds("attachment")).containsExactly(PHOTO);
        assertThat(publicIds("audit_log")).containsExactly(AUDIT_ENTRY);
        // The reference data of V7 keeps the ids the datasets and the clients know.
        assertThat(publicIds("category")).contains(category);
        assertThat(publicIds("department")).contains(department);
    }

    // T2 of #370: every foreign key points to the same row as before.
    @Test
    void everyForeignKeyPointsToTheSameRow() {
        UUID category = category();
        UUID department = department();

        flyway(NUMERIC_KEYS).migrate();

        assertThat(
                        jdbc.queryForMap(
                                "SELECT r.public_id AS reporter, s.public_id AS setter,"
                                        + " c.public_id AS category FROM incident i"
                                        + " JOIN users r ON r.id = i.reporter_id"
                                        + " JOIN users s ON s.id = i.priority_setter_id"
                                        + " JOIN category c ON c.id = i.category_id"))
                .containsEntry("reporter", CITIZEN)
                .containsEntry("setter", OPERATOR)
                .containsEntry("category", category);
        assertThat(incidentOf("location")).isEqualTo(INCIDENT);
        assertThat(incidentOf("urban_context")).isEqualTo(INCIDENT);
        assertThat(incidentOf("incident_asset")).isEqualTo(INCIDENT);
        assertThat(incidentOf("notification")).isEqualTo(INCIDENT);
        assertThat(
                        jdbc.queryForMap(
                                "SELECT i.public_id AS incident, u.public_id AS actor"
                                        + " FROM status_change s"
                                        + " JOIN incident i ON i.id = s.incident_id"
                                        + " JOIN users u ON u.id = s.actor_id"))
                .containsEntry("incident", INCIDENT)
                .containsEntry("actor", CITIZEN);
        assertThat(
                        jdbc.queryForMap(
                                "SELECT i.public_id AS incident, d.public_id AS department,"
                                        + " u.public_id AS technician FROM assignment a"
                                        + " JOIN incident i ON i.id = a.incident_id"
                                        + " JOIN department d ON d.id = a.department_id"
                                        + " JOIN users u ON u.id = a.technician_id"))
                .containsEntry("incident", INCIDENT)
                .containsEntry("department", department)
                .containsEntry("technician", OPERATOR);
        assertThat(
                        jdbc.queryForMap(
                                "SELECT i.public_id AS incident, u.public_id AS author"
                                        + " FROM comment k"
                                        + " JOIN incident i ON i.id = k.incident_id"
                                        + " JOIN users u ON u.id = k.author_id"))
                .containsEntry("incident", INCIDENT)
                .containsEntry("author", OPERATOR);
        assertThat(
                        jdbc.queryForMap(
                                "SELECT i.public_id AS incident, k.public_id AS comment,"
                                        + " u.public_id AS uploader FROM attachment a"
                                        + " JOIN incident i ON i.id = a.incident_id"
                                        + " JOIN comment k ON k.id = a.comment_id"
                                        + " JOIN users u ON u.id = a.uploader_id"))
                .containsEntry("incident", INCIDENT)
                .containsEntry("comment", COMMENT)
                .containsEntry("uploader", CITIZEN);
        // The target of an audit entry is the public id of the record, as the API shows it.
        assertThat(
                        jdbc.queryForMap(
                                "SELECT u.public_id AS actor, a.target_id FROM audit_log a"
                                        + " JOIN users u ON u.id = a.actor_id"))
                .containsEntry("actor", OPERATOR)
                .containsEntry("target_id", INCIDENT);
        assertThat(userOf("refresh_token")).isEqualTo(CITIZEN);
        assertThat(userOf("mfa_challenges")).isEqualTo(OPERATOR);
        assertThat(
                        jdbc.queryForObject(
                                "SELECT i.public_id FROM external_observation o"
                                        + " JOIN urban_context c ON c.id = o.urban_context_id"
                                        + " JOIN incident i ON i.id = c.incident_id",
                                UUID.class))
                .isEqualTo(INCIDENT);
        assertThat(
                        jdbc.queryForObject(
                                "SELECT u.external_id FROM incident_asset l"
                                        + " JOIN urban_asset u ON u.id = l.urban_asset_id",
                                String.class))
                .isEqualTo("MLG-FOUNTAIN-0412");
        assertThat(
                        jdbc.queryForObject(
                                "SELECT u.public_id FROM notification n"
                                        + " JOIN users u ON u.id = n.recipient_id",
                                UUID.class))
                .isEqualTo(CITIZEN);
    }

    // T8 of #370: the history stays append-only once V25 has run.
    @Test
    void theHistoryCannotBeRewrittenAfterTheMigration() {
        flyway(NUMERIC_KEYS).migrate();

        assertThatThrownBy(() -> jdbc.update("UPDATE audit_log SET action = 'REWRITTEN'"))
                .isInstanceOf(DataAccessException.class)
                .hasMessageContaining("audit_log is append-only: UPDATE");
        assertThatThrownBy(() -> jdbc.update("DELETE FROM status_change"))
                .isInstanceOf(DataAccessException.class)
                .hasMessageContaining("status_change is append-only: DELETE");
    }

    // T3 of #370: a row stored after the migration gets a version 7 public id; the old ones keep
    // theirs, whatever their version.
    @Test
    void aRowStoredAfterTheMigrationGetsAVersion7PublicId() {
        flyway(NUMERIC_KEYS).migrate();

        UUID stored =
                jdbc.queryForObject(
                        "INSERT INTO incident (reporter_id, title, description, status,"
                                + " reported_at, updated_at) VALUES"
                                + " ((SELECT id FROM users WHERE public_id = ?), 'Pothole',"
                                + " 'Deep pothole', 'REPORTED', now(), now()) RETURNING public_id",
                        UUID.class,
                        CITIZEN);

        assertThat(stored.version()).isEqualTo(7);
        assertThat(INCIDENT.version()).isEqualTo(4);
    }

    // #369, failure case: a V25 that fails halfway changes nothing, because it runs in one
    // transaction. A view that reads an old foreign key stops V25 when it drops that column.
    @Test
    void aMigrationThatFailsHalfwayLeavesTheSchemaAsItWas() {
        jdbc.execute("CREATE VIEW located_incident AS SELECT incident_id FROM location");

        assertThatThrownBy(() -> flyway(null).migrate()).isInstanceOf(FlywayException.class);

        assertThat(columnType("incident", "id")).isEqualTo("uuid");
        assertThat(columnType("location", "incident_id")).isEqualTo("uuid");
        assertThat(columnType("incident", "public_id")).isNull();
        assertThat(columnType("incident", "new_id")).isNull();
        assertThat(publicIdsBefore("incident")).containsExactly(INCIDENT);
        assertThat(
                        jdbc.queryForList(
                                "SELECT tgname FROM pg_trigger WHERE tgenabled = 'O' AND tgname IN"
                                        + " ('audit_log_append_only', 'status_change_unchangeable')",
                                String.class))
                .hasSize(2);
        assertThat(
                        jdbc.queryForObject(
                                "SELECT version FROM flyway_schema_history WHERE success"
                                        + " ORDER BY installed_rank DESC LIMIT 1",
                                String.class))
                .isEqualTo(BEFORE_THE_NUMERIC_KEYS);
    }

    /** One row in every table, each pointing to the others, with the UUID keys before V25. */
    private static void storeARowInEveryTable() {
        jdbc.update(
                "INSERT INTO users (id, name, email, password_hash, role) VALUES"
                        + " (?, 'Ana', 'ana@example.com', 'x', 'CITIZEN'),"
                        + " (?, 'Raúl', 'raul@example.com', 'x', 'MUNICIPAL_OPERATOR')",
                CITIZEN,
                OPERATOR);
        jdbc.update(
                "INSERT INTO refresh_token (id, user_id, token_hash, expires_at)"
                        + " VALUES (?, ?, 'session-hash', now() + interval '1 day')",
                SESSION,
                CITIZEN);
        jdbc.update(
                "INSERT INTO mfa_challenges (id, user_id, token_hash, enrollment, expires_at,"
                        + " created_at) VALUES (?, ?, 'challenge-hash', true,"
                        + " now() + interval '5 minutes', now())",
                CHALLENGE,
                OPERATOR);
        jdbc.update(
                "INSERT INTO incident (id, reporter_id, priority_setter_id, category_id, title,"
                        + " description, status, priority, priority_reason, priority_source,"
                        + " reported_at, updated_at) VALUES (?, ?, ?, ?, 'Broken streetlight',"
                        + " 'The lamp is off.', 'ASSIGNED', 'HIGH', 'Near a school', 'MANUAL',"
                        + " now(), now())",
                INCIDENT,
                CITIZEN,
                OPERATOR,
                category());
        jdbc.update(
                "INSERT INTO location (id, incident_id, coordinates, address_status) VALUES"
                        + " (?, ?, ST_SetSRID(ST_MakePoint(-4.4214, 36.7213), 4326)::geography,"
                        + " 'PENDING')",
                LOCATION,
                INCIDENT);
        jdbc.update(
                "INSERT INTO status_change (id, incident_id, actor_id, instant, new_status,"
                        + " visible_to_citizen) VALUES (?, ?, ?, now(), 'REPORTED', true)",
                HISTORY,
                INCIDENT,
                CITIZEN);
        jdbc.update(
                "INSERT INTO assignment (id, incident_id, department_id, technician_id,"
                        + " assigned_at, is_active) VALUES (?, ?, ?, ?, now(), true)",
                ASSIGNMENT,
                INCIDENT,
                department(),
                OPERATOR);
        jdbc.update(
                "INSERT INTO comment (id, incident_id, author_id, text, created_at,"
                        + " visible_to_citizen) VALUES (?, ?, ?, 'Checked on site.', now(), false)",
                COMMENT,
                INCIDENT,
                OPERATOR);
        jdbc.update(
                "INSERT INTO attachment (id, incident_id, comment_id, uploader_id, file_name,"
                        + " file_type, file_size, storage_key, content_hash, uploaded_at)"
                        + " VALUES (?, ?, ?, ?, 'photo.jpg', 'image/jpeg', 10, 'photo-key', ?,"
                        + " now())",
                PHOTO,
                INCIDENT,
                COMMENT,
                CITIZEN,
                "a".repeat(64));
        jdbc.update(
                "INSERT INTO audit_log (id, actor_id, instant, action, target_id, target_type)"
                        + " VALUES (?, ?, now(), 'CLASSIFY_INCIDENT', ?, 'INCIDENT')",
                AUDIT_ENTRY,
                OPERATOR,
                INCIDENT);
        jdbc.update(
                "INSERT INTO urban_context (id, incident_id, status) VALUES (?, ?, 'PENDING')",
                CONTEXT,
                INCIDENT);
        jdbc.update(
                "INSERT INTO external_observation (id, urban_context_id, source,"
                        + " measurement_type, ingestion_date, status)"
                        + " VALUES (?, ?, 'open-meteo', 'TEMPERATURE', now(), 'VALID')",
                OBSERVATION,
                CONTEXT);
        jdbc.update(
                "INSERT INTO urban_asset (id, external_id, type, source, geometry) VALUES"
                        + " (?, 'MLG-FOUNTAIN-0412', 'FOUNTAIN', 'malaga-open-data',"
                        + " ST_SetSRID(ST_MakePoint(-4.4215, 36.7214), 4326)::geography)",
                ASSET);
        jdbc.update(
                "INSERT INTO incident_asset (id, incident_id, urban_asset_id, status)"
                        + " VALUES (?, ?, ?, 'CANDIDATE')",
                ASSET_LINK,
                INCIDENT,
                ASSET);
        jdbc.update(
                "INSERT INTO data_source_config (id, name, endpoint_url)"
                        + " VALUES (?, 'Open-Meteo', 'https://api.open-meteo.com')",
                SOURCE);
        jdbc.update(
                "INSERT INTO notification (id, incident_id, recipient_id, message, channel,"
                        + " delivery_status) VALUES (?, ?, ?, 'Your report was assigned.', 'APP',"
                        + " 'PENDING')",
                NOTIFICATION,
                INCIDENT,
                CITIZEN);
    }

    private static UUID category() {
        return jdbc.queryForObject(
                "SELECT id FROM category WHERE name = 'Street lighting'", UUID.class);
    }

    private static UUID department() {
        return jdbc.queryForObject(
                "SELECT id FROM department WHERE name = 'Public Lighting'", UUID.class);
    }

    private static Map<String, Integer> rowsPerTable() {
        return TABLES.stream()
                .collect(
                        Collectors.toMap(
                                table -> table,
                                table ->
                                        jdbc.queryForObject(
                                                "SELECT count(*) FROM " + table, Integer.class)));
    }

    private static List<UUID> publicIds(String table) {
        return jdbc.queryForList("SELECT public_id FROM " + table, UUID.class);
    }

    private static List<UUID> publicIdsBefore(String table) {
        return jdbc.queryForList("SELECT id FROM " + table, UUID.class);
    }

    private static UUID incidentOf(String table) {
        return jdbc.queryForObject(
                "SELECT i.public_id FROM " + table + " t JOIN incident i ON i.id = t.incident_id",
                UUID.class);
    }

    private static UUID userOf(String table) {
        return jdbc.queryForObject(
                "SELECT u.public_id FROM " + table + " t JOIN users u ON u.id = t.user_id",
                UUID.class);
    }

    private static String columnType(String table, String column) {
        return jdbc
                .queryForList(
                        "SELECT data_type FROM information_schema.columns"
                                + " WHERE table_schema = 'public' AND table_name = ?"
                                + " AND column_name = ?",
                        String.class,
                        table,
                        column)
                .stream()
                .findFirst()
                .orElse(null);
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
