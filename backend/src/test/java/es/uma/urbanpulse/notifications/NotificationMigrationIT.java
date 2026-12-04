package es.uma.urbanpulse.notifications;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.FlywayException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;

/**
 * #373, existing users: the citizens who signed up before the notification channels existed keep
 * hearing about their incidents by email, and push stays off until they turn it on in the app
 * (plan, section 1; ADR-0031). The schema is migrated up to the version before the channels, a user
 * is stored there, and then the rest of the migrations run, as on a database upgraded in place.
 */
@DisplayName("The notification migration on a database upgraded in place")
class NotificationMigrationIT {

    /** The last migration before the notification channels of V33. */
    private static final String BEFORE_THE_CHANNELS = "32";

    /** The last migration before the report of each notification of V34. */
    private static final String BEFORE_THE_REPORT_OF_EACH_NOTIFICATION = "33";

    private static final String AT = "2026-11-02T09:00:00Z";

    // Same image as TestcontainersConfiguration and docker-compose.yaml. One database per test:
    // each test starts the schema at the version it needs, so they do not depend on each other.
    private PostgreSQLContainer database;
    private JdbcTemplate jdbc;

    @BeforeEach
    void startTheDatabase() {
        database =
                new PostgreSQLContainer(
                        DockerImageName.parse("postgis/postgis:18-3.6")
                                .asCompatibleSubstituteFor("postgres"));
        database.start();
        jdbc =
                new JdbcTemplate(
                        new DriverManagerDataSource(
                                database.getJdbcUrl(),
                                database.getUsername(),
                                database.getPassword()));
    }

    @AfterEach
    void stopTheDatabase() {
        database.stop();
    }

    @Test
    @DisplayName("an existing user gets email on and push off")
    void anExistingUserGetsEmailOnAndPushOff() {
        // Arrange
        flyway(BEFORE_THE_CHANNELS).migrate();
        Long citizen =
                jdbc.queryForObject(
                        "INSERT INTO users (name, email, password_hash, role)"
                                + " VALUES ('Test citizen', 'citizen@example.com',"
                                + " '{bcrypt}not-used', 'CITIZEN') RETURNING id",
                        Long.class);

        // Act
        flyway(null).migrate();

        // Assert
        assertThat(
                        jdbc.queryForMap(
                                "SELECT notify_by_push, notify_by_email FROM users WHERE id = ?",
                                citizen))
                .containsEntry("notify_by_push", false)
                .containsEntry("notify_by_email", true);
    }

    /**
     * #373 part 2b: each notification stores the report of its recipient, so the push can carry the
     * report id and the incident that report opened. The rows of a database that already ran V33
     * get the report by the rules of the plan: the recipient's oldest report in the row's incident
     * (a), else the one that opened the row's incident (b), else the oldest anywhere (c).
     */
    @Test
    @DisplayName("every notification gets the report of its recipient, and the column is NOT NULL")
    void everyNotificationGetsTheReportOfItsRecipient() {
        // Arrange
        flyway(BEFORE_THE_REPORT_OF_EACH_NOTIFICATION).migrate();
        long operator = citizen("operator");

        // (a) a status change of an incident that still holds the report of the recipient.
        long statusCitizen = citizen("status");
        long statusIncident = incident(statusCitizen);
        long statusReport = report(statusCitizen, statusIncident, statusIncident, AT);
        long statusNotice =
                notification(statusIncident, statusCitizen, statusChange(statusIncident, operator));

        // (b) a merge notice: the row is on the merged incident, whose report moved to the target.
        long mergeCitizen = citizen("merge");
        long mergedIncident = incident(mergeCitizen);
        long mergeReport = report(mergeCitizen, mergedIncident, mergedIncident, AT);
        merge(mergedIncident, incident(citizen("target")));
        long mergeNotice =
                notification(mergedIncident, mergeCitizen, statusChange(mergedIncident, operator));

        // (c) an incident merged twice: the report is neither in the row's incident now, nor did it
        // open it.
        long twiceCitizen = citizen("twice");
        long firstIncident = incident(twiceCitizen);
        long secondIncident = incident(citizen("second"));
        long thirdIncident = incident(citizen("third"));
        long twiceReport = report(twiceCitizen, firstIncident, firstIncident, AT);
        merge(firstIncident, secondIncident);
        merge(secondIncident, thirdIncident);
        long twiceNotice =
                notification(secondIncident, twiceCitizen, statusChange(secondIncident, operator));

        // (a) with two reports in the incident: the older one has the higher id, so neither the
        // lowest id nor the newest report gives the expected one.
        long pairCitizen = citizen("pair");
        long keptIncident = incident(pairCitizen);
        long joinedIncident = incident(pairCitizen);
        report(pairCitizen, joinedIncident, joinedIncident, "2026-11-02T10:00:00Z");
        long olderReport = report(pairCitizen, keptIncident, keptIncident, "2026-11-02T08:00:00Z");
        merge(joinedIncident, keptIncident);
        long pairNotice =
                notification(keptIncident, pairCitizen, statusChange(keptIncident, operator));

        // Act
        flyway(null).migrate();

        // Assert
        assertThat(
                        jdbc.queryForList(
                                "SELECT is_nullable FROM information_schema.columns"
                                        + " WHERE table_name = 'notification'"
                                        + " AND column_name = 'report_id'",
                                String.class))
                .as("the report_id column, and whether it is nullable")
                .containsExactly("NO");
        assertThat(reportIdOf(statusNotice)).as("status change notice").isEqualTo(statusReport);
        assertThat(reportIdOf(mergeNotice)).as("merge notice").isEqualTo(mergeReport);
        assertThat(reportIdOf(twiceNotice)).as("incident merged twice").isEqualTo(twiceReport);
        assertThat(reportIdOf(pairNotice)).as("two reports in the incident").isEqualTo(olderReport);
    }

    /**
     * Fran's decision on the pre-mortem of #373 part 2b: a row whose recipient has no report at all
     * stops V34; nothing is deleted, and the developer resets the local database.
     */
    @Test
    @DisplayName("a notification whose recipient has no report fails the migration and stays")
    void aNotificationWithoutAReportFailsTheMigration() {
        // Arrange
        flyway(BEFORE_THE_REPORT_OF_EACH_NOTIFICATION).migrate();
        long operator = citizen("operator");
        long reporter = citizen("reporter");
        long withoutReport = citizen("without-report");
        long incident = incident(reporter);
        report(reporter, incident, incident, AT);
        notification(incident, withoutReport, statusChange(incident, operator));

        // Act
        Throwable thrown = catchThrowable(() -> flyway(null).migrate());

        // Assert
        assertThat(thrown).isInstanceOf(FlywayException.class);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM notification", Integer.class))
                .isEqualTo(1);
    }

    private long reportIdOf(long notification) {
        return jdbc.queryForObject(
                "SELECT report_id FROM notification WHERE id = ?", Long.class, notification);
    }

    private long citizen(String label) {
        return jdbc.queryForObject(
                "INSERT INTO users (name, email, password_hash, role)"
                        + " VALUES (?, ?, '{bcrypt}not-used', 'CITIZEN') RETURNING id",
                Long.class,
                "Test " + label,
                label + "@example.com");
    }

    private long incident(long reporter) {
        return jdbc.queryForObject(
                "INSERT INTO incident (reporter_id, title, description, status, reported_at,"
                        + " updated_at) VALUES (?, 'Broken streetlight', 'The lamp is off.',"
                        + " 'REPORTED', ?::timestamptz, ?::timestamptz) RETURNING id",
                Long.class,
                reporter,
                AT,
                AT);
    }

    private long report(long reporter, long incident, long origin, String reportedAt) {
        return jdbc.queryForObject(
                "INSERT INTO report (reporter_id, incident_id, origin_incident_id, title,"
                        + " description, coordinates, reported_at) VALUES (?, ?, ?,"
                        + " 'Broken streetlight', 'The lamp is off.',"
                        + " ST_SetSRID(ST_MakePoint(-4.4214, 36.7213), 4326)::geography,"
                        + " ?::timestamptz) RETURNING id",
                Long.class,
                reporter,
                incident,
                origin,
                reportedAt);
    }

    /** An operator merges {@code incident} into {@code target}: its reports move there. */
    private void merge(long incident, long target) {
        jdbc.update(
                "UPDATE incident SET status = 'MERGED', merged_into_id = ? WHERE id = ?",
                target,
                incident);
        jdbc.update("UPDATE report SET incident_id = ? WHERE incident_id = ?", target, incident);
    }

    private long statusChange(long incident, long actor) {
        return jdbc.queryForObject(
                "INSERT INTO status_change (incident_id, actor_id, instant, previous_status,"
                        + " new_status, visible_to_citizen)"
                        + " VALUES (?, ?, ?::timestamptz, 'REPORTED', 'VALIDATED', true)"
                        + " RETURNING id",
                Long.class,
                incident,
                actor,
                AT);
    }

    /** A notification as V33 leaves it: one row of the status change, with no report. */
    private long notification(long incident, long recipient, long statusChange) {
        return jdbc.queryForObject(
                "INSERT INTO notification (incident_id, recipient_id, status_change_id, message,"
                        + " channel, delivery_status, next_attempt_at, created_at)"
                        + " VALUES (?, ?, ?, 'Your incident changed.', 'PUSH', 'PENDING',"
                        + " ?::timestamptz, ?::timestamptz) RETURNING id",
                Long.class,
                incident,
                recipient,
                statusChange,
                AT,
                AT);
    }

    /** The versioned migrations of the backend, up to {@code target}, or all of them if null. */
    private Flyway flyway(String target) {
        var configuration =
                Flyway.configure()
                        .dataSource(
                                database.getJdbcUrl(),
                                database.getUsername(),
                                database.getPassword())
                        .locations("classpath:db/migration");
        if (target != null) {
            configuration.target(target);
        }
        return configuration.load();
    }
}
