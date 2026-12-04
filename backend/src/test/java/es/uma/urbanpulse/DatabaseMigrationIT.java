package es.uma.urbanpulse;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;

/**
 * The schema and the reference data are built only by Flyway, on an empty PostGIS database
 * (ADR-0014).
 */
@SpringBootTest
@Import(TestcontainersConfiguration.class)
@Transactional
class DatabaseMigrationIT {

    private static final List<String> SCHEMA_TABLES =
            List.of(
                    "users",
                    "refresh_token",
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
                    "notification",
                    "push_token",
                    "push_delivery");

    // #369: the tables whose id leaves the database, in the API, in a token or in the audit log.
    private static final List<String> PUBLISHED_TABLES =
            List.of(
                    "users",
                    "refresh_token",
                    "audit_log",
                    "category",
                    "department",
                    "incident",
                    "status_change",
                    "assignment",
                    "comment",
                    "attachment",
                    "report");

    private static final List<String> REFERENCE_CATEGORIES =
            List.of(
                    "Street lighting",
                    "Pavement",
                    "Waste",
                    "Urban furniture",
                    "Parks and green areas",
                    "Signage",
                    "Other");

    private static final List<String> REFERENCE_DEPARTMENTS =
            List.of(
                    "Public Lighting",
                    "Roads and Works",
                    "Cleaning and Waste",
                    "Parks and Gardens",
                    "Mobility");

    // The indexes of the main queries (#132), the staff filters (#182), the classification changes
    // (#47), the address worker (#375) and the map area (#360), measured in docs/database.md,
    // "Indexes".
    private static final List<String> MAIN_QUERY_INDEXES =
            List.of(
                    "ix_location_coordinates_geometry",
                    "ix_incident_reporter_reported_at",
                    "ix_incident_reported_at",
                    "ix_incident_status_reported_at",
                    "ix_assignment_active_technician",
                    "ix_status_change_incident_id",
                    "ix_assignment_active_department",
                    "ix_incident_updated_at",
                    "ix_assignment_incident_id",
                    "ix_audit_log_target_id",
                    "ix_location_address_pending",
                    // The audit read over the incident changes (#355).
                    "ix_audit_log_instant",
                    "ix_status_change_instant",
                    "ix_comment_created_at",
                    "ix_comment_incident_id");

    @Autowired private Flyway flyway;

    @Autowired private JdbcTemplate jdbc;

    @Test
    void appliesEveryMigrationWithoutPendingOrFailedOnes() {
        var info = flyway.info();

        assertThat(info.applied())
                .isNotEmpty()
                .allMatch(migration -> migration.getState().isApplied());
        assertThat(info.pending()).isEmpty();
    }

    @Test
    void enablesPostgis() {
        var extensions =
                jdbc.queryForList(
                        "SELECT extname FROM pg_extension WHERE extname = 'postgis'", String.class);

        assertThat(extensions).containsExactly("postgis");
    }

    @Test
    void createsEveryTableOfTheSchema() {
        var tables =
                jdbc.queryForList(
                        "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'",
                        String.class);

        assertThat(tables).containsAll(SCHEMA_TABLES);
    }

    @Test
    void createsTheIndexesOfTheMainQueries() {
        var indexes =
                jdbc.queryForList(
                        "SELECT indexname FROM pg_indexes WHERE schemaname = 'public'",
                        String.class);

        assertThat(indexes).containsAll(MAIN_QUERY_INDEXES);
    }

    // #355: GET /audit-entries reads this view, which is not a table.
    @Test
    void createsTheAuditEntryView() {
        var views =
                jdbc.queryForList(
                        "SELECT table_name FROM information_schema.views"
                                + " WHERE table_schema = 'public' AND table_name = 'audit_entry'",
                        String.class);

        assertThat(views).containsExactly("audit_entry");
    }

    @Test
    void loadsTheActiveReferenceCategories() {
        var categories =
                jdbc.queryForList("SELECT name FROM category WHERE is_active", String.class);

        assertThat(categories).containsExactlyInAnyOrderElementsOf(REFERENCE_CATEGORIES);
    }

    @Test
    void givesEveryReferenceCategoryAHelpText() {
        var withoutDescription =
                jdbc.queryForObject(
                        "SELECT count(*) FROM category WHERE description IS NULL OR description = ''",
                        Integer.class);

        assertThat(withoutDescription).isZero();
    }

    @Test
    void loadsTheActiveReferenceDepartments() {
        var departments =
                jdbc.queryForList("SELECT name FROM department WHERE is_active", String.class);

        assertThat(departments).containsExactlyInAnyOrderElementsOf(REFERENCE_DEPARTMENTS);
    }

    @Test
    void loadsNoDevelopmentDataWithoutTheDevProfile() {
        var repeatable =
                Arrays.stream(flyway.info().all())
                        .filter(migration -> migration.getVersion() == null);
        var developmentUsers =
                jdbc.queryForObject(
                        "SELECT count(*) FROM users WHERE public_id::text LIKE 'd0000000-%'",
                        Integer.class);
        var developmentIncidents =
                jdbc.queryForObject(
                        "SELECT count(*) FROM incident WHERE public_id::text LIKE 'd1000000-%'",
                        Integer.class);

        assertThat(repeatable).isEmpty();
        assertThat(developmentUsers).isZero();
        assertThat(developmentIncidents).isZero();
    }

    @Test
    void loadsNoDemoDataWithoutTheDemoProfile() {
        var demoUsers =
                jdbc.queryForObject(
                        "SELECT count(*) FROM users WHERE public_id::text LIKE 'e0000000-%'",
                        Integer.class);
        var demoIncidents =
                jdbc.queryForObject(
                        "SELECT count(*) FROM incident WHERE public_id::text LIKE 'e1000000-%'",
                        Integer.class);

        assertThat(demoUsers).isZero();
        assertThat(demoIncidents).isZero();
    }

    @Test
    void loadsNoPerformanceDataWithoutThePerfProfile() {
        var performanceUsers =
                jdbc.queryForObject(
                        "SELECT count(*) FROM users WHERE public_id::text LIKE 'f0000000-%'",
                        Integer.class);
        var performanceIncidents =
                jdbc.queryForObject(
                        "SELECT count(*) FROM incident WHERE public_id::text LIKE 'f1000000-%'",
                        Integer.class);

        assertThat(performanceUsers).isZero();
        assertThat(performanceIncidents).isZero();
    }

    @Test
    void rejectsAnUnknownEnumValue() {
        assertThatThrownBy(
                        () ->
                                jdbc.update(
                                        "INSERT INTO users (name, email, password_hash, role)"
                                                + " VALUES ('Ana', 'ana@example.com', 'hash', 'SUPERUSER')"))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    // #192: two uploads of the same content to one incident cannot both be stored.
    @Test
    void rejectsTheSameContentTwiceOnOneIncident() {
        Long reporter =
                jdbc.queryForObject(
                        "INSERT INTO users (name, email, password_hash, role)"
                                + " VALUES ('Ana', 'ana@example.com', 'hash', 'CITIZEN') RETURNING id",
                        Long.class);
        Long incident =
                jdbc.queryForObject(
                        "INSERT INTO incident (reporter_id, title, description, status, reported_at,"
                                + " updated_at) VALUES (?, 'Pothole', 'Deep pothole', 'REPORTED',"
                                + " now(), now()) RETURNING id",
                        Long.class,
                        reporter);
        String attachment =
                "INSERT INTO attachment (incident_id, uploader_id, file_name, file_type, file_size,"
                        + " storage_key, content_hash, uploaded_at)"
                        + " VALUES (?, ?, 'photo.jpg', 'image/jpeg', 10, ?, ?, now())";
        String hash = "a".repeat(64);
        jdbc.update(attachment, incident, reporter, UUID.randomUUID().toString(), hash);

        assertThatThrownBy(
                        () ->
                                jdbc.update(
                                        attachment,
                                        incident,
                                        reporter,
                                        UUID.randomUUID().toString(),
                                        hash))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void rejectsAnIncidentWhoseReporterDoesNotExist() {
        assertThatThrownBy(
                        () ->
                                jdbc.update(
                                        "INSERT INTO incident (reporter_id, title, description, status,"
                                                + " reported_at, updated_at)"
                                                + " VALUES (?, 'Pothole', 'Deep pothole', 'REPORTED', now(), now())",
                                        Long.MAX_VALUE))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    // T1 of #370: every primary key is a number the database generates.
    @Test
    void everyPrimaryKeyIsAGeneratedNumber() {
        var keys =
                jdbc.queryForList(
                        "SELECT c.table_name, c.data_type, c.is_identity"
                                + " FROM information_schema.table_constraints k"
                                + " JOIN information_schema.key_column_usage u"
                                + " ON u.constraint_name = k.constraint_name"
                                + " AND u.table_schema = k.table_schema"
                                + " JOIN information_schema.columns c"
                                + " ON c.table_schema = u.table_schema AND c.table_name = u.table_name"
                                + " AND c.column_name = u.column_name"
                                + " WHERE k.table_schema = 'public' AND k.constraint_type = 'PRIMARY KEY'"
                                + " AND k.table_name NOT IN ('flyway_schema_history', 'spatial_ref_sys')");

        assertThat(keys)
                .isNotEmpty()
                .allSatisfy(
                        key -> {
                            assertThat(key).containsEntry("data_type", "bigint");
                            assertThat(key).containsEntry("is_identity", "YES");
                        });
    }

    // T1 of #370: every foreign key points to one of those numbers.
    @Test
    void everyForeignKeyIsANumber() {
        var columns =
                jdbc.queryForList(
                        "SELECT c.table_name || '.' || c.column_name AS name, c.data_type"
                                + " FROM information_schema.table_constraints k"
                                + " JOIN information_schema.key_column_usage u"
                                + " ON u.constraint_name = k.constraint_name"
                                + " AND u.table_schema = k.table_schema"
                                + " JOIN information_schema.columns c"
                                + " ON c.table_schema = u.table_schema AND c.table_name = u.table_name"
                                + " AND c.column_name = u.column_name"
                                + " WHERE k.table_schema = 'public' AND k.constraint_type = 'FOREIGN KEY'");

        assertThat(columns)
                .isNotEmpty()
                .allSatisfy(column -> assertThat(column).containsEntry("data_type", "bigint"));
    }

    // T1 of #370: only the tables whose id leaves the database have a public id, a unique UUID.
    @Test
    void onlyThePublishedTablesHaveAUniquePublicId() {
        var withPublicId =
                jdbc.queryForList(
                        "SELECT c.table_name FROM information_schema.columns c"
                                + " JOIN information_schema.tables t ON t.table_schema = c.table_schema"
                                + " AND t.table_name = c.table_name"
                                + " WHERE c.table_schema = 'public' AND c.column_name = 'public_id'"
                                + " AND c.data_type = 'uuid' AND c.is_nullable = 'NO'"
                                // The audit_entry view (#355) has a public_id; it is not a table.
                                + " AND t.table_type = 'BASE TABLE'",
                        String.class);
        var unique =
                jdbc.queryForList(
                        "SELECT conrelid::regclass::text FROM pg_constraint"
                                + " WHERE contype = 'u' AND conname LIKE 'uq_%_public_id'",
                        String.class);

        assertThat(withPublicId).containsExactlyInAnyOrderElementsOf(PUBLISHED_TABLES);
        assertThat(unique).containsExactlyInAnyOrderElementsOf(PUBLISHED_TABLES);
    }

    // T3 of #370: a row inserted without a public id gets a UUIDv7 from the database.
    @Test
    void theDatabaseGivesANewRowAVersion7PublicId() {
        UUID publicId =
                jdbc.queryForObject(
                        "INSERT INTO users (name, email, password_hash, role)"
                                + " VALUES ('Ana', 'ana@example.com', 'hash', 'CITIZEN')"
                                + " RETURNING public_id",
                        UUID.class);

        assertThat(publicId.version()).isEqualTo(7);
    }

    // T8 of #370: V25 turned the triggers that keep the history off while it changed the keys,
    // and on again.
    @Test
    void theTriggersThatKeepTheHistoryAreOn() {
        var triggers =
                jdbc.queryForList(
                        "SELECT tgname FROM pg_trigger WHERE tgenabled = 'O' AND tgname IN"
                                + " ('audit_log_append_only', 'audit_log_no_truncate',"
                                + " 'status_change_unchangeable', 'comment_unchangeable')",
                        String.class);

        assertThat(triggers)
                .containsExactlyInAnyOrder(
                        "audit_log_append_only",
                        "audit_log_no_truncate",
                        "status_change_unchangeable",
                        "comment_unchangeable");
    }

    // #355: a comment is read by the audit view, so an edit or a delete would rewrite the audit.
    @Test
    void rejectsAnUpdateOfAComment() {
        commentOfAnIncident();

        assertThatThrownBy(() -> jdbc.update("UPDATE comment SET text = 'Rewritten'"))
                .isInstanceOf(DataAccessException.class)
                .hasMessageContaining("comment is append-only: UPDATE");
    }

    @Test
    void rejectsADeleteOfAComment() {
        commentOfAnIncident();

        assertThatThrownBy(() -> jdbc.update("DELETE FROM comment"))
                .isInstanceOf(DataAccessException.class)
                .hasMessageContaining("comment is append-only: DELETE");
    }

    // The datasets empty it with TRUNCATE, together with attachment, which references it (V17).
    @Test
    void allowsToTruncateTheComments() {
        commentOfAnIncident();

        jdbc.execute("TRUNCATE comment, attachment");

        assertThat(jdbc.queryForObject("SELECT count(*) FROM comment", Integer.class)).isZero();
    }

    // #355: the four actions of the audit view are derived on read; a stored row would show twice.
    @ParameterizedTest
    @ValueSource(
            strings = {
                "CHANGE_INCIDENT_STATUS",
                "ASSIGN_INCIDENT",
                "REQUEST_INCIDENT_INFORMATION",
                "COMMENT_INCIDENT"
            })
    void rejectsADerivedActionInTheAuditLog(String action) {
        Long actor = persistedUser();

        assertThatThrownBy(
                        () ->
                                jdbc.update(
                                        "INSERT INTO audit_log (actor_id, instant, action)"
                                                + " VALUES (?, now(), ?)",
                                        actor,
                                        action))
                .isInstanceOf(DataIntegrityViolationException.class)
                .hasMessageContaining("ck_audit_log_not_derived");
    }

    private Long persistedUser() {
        return jdbc.queryForObject(
                "INSERT INTO users (name, email, password_hash, role)"
                        + " VALUES ('Ana', 'ana@example.com', 'hash', 'CITIZEN') RETURNING id",
                Long.class);
    }

    private void commentOfAnIncident() {
        Long author = persistedUser();
        Long incident =
                jdbc.queryForObject(
                        "INSERT INTO incident (reporter_id, title, description, status, reported_at,"
                                + " updated_at) VALUES (?, 'Pothole', 'Deep pothole', 'REPORTED',"
                                + " now(), now()) RETURNING id",
                        Long.class,
                        author);
        jdbc.update(
                "INSERT INTO comment (incident_id, author_id, text, created_at,"
                        + " visible_to_citizen) VALUES (?, ?, 'Called the owner', now(), false)",
                incident,
                author);
    }
}
