package es.uma.urbanpulse.notifications;

import static org.assertj.core.api.Assertions.assertThat;

import es.uma.urbanpulse.TestReports;
import es.uma.urbanpulse.TestcontainersConfiguration;
import es.uma.urbanpulse.incidents.repository.StatusChangeRepository;
import es.uma.urbanpulse.notifications.service.CitizenNotifications;
import es.uma.urbanpulse.notifications.service.NotificationDeliveryWorker;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * A channel off in the deployment creates no rows (decision of the product owner, 2026-12-01): as
 * in a deployment, push is on and email is off ({@code NOTIFICATIONS_EMAIL_ENABLED=false}), and
 * nothing logs the rows of the channel that is off ({@code log-off-channels=false}). Before, the
 * logging sender ended those rows {@code DELIVERED}, so emails nobody sent read as delivered.
 *
 * <p>Expo's base URL stays a closed port: no test here sends a push.
 */
@SpringBootTest(
        properties = {
            "urbanpulse.notifications.log-off-channels=false",
            "urbanpulse.notifications.push-enabled=true",
            "urbanpulse.notifications.expo-access-token=test-expo-access-token"
        })
@Import(TestcontainersConfiguration.class)
@DisplayName("Notifications with a channel off in the deployment")
class NotificationsOffInTheDeploymentIT {

    @Autowired private CitizenNotifications notifications;
    @Autowired private NotificationDeliveryWorker worker;
    @Autowired private StatusChangeRepository statusChanges;
    @Autowired private TransactionTemplate transaction;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private Clock clock;

    private ValidatedIncident fixture;
    private Long validation;

    @BeforeEach
    void validateAnIncidentOfACitizenWithBothChannels() {
        fixture = ValidatedIncident.insert(jdbc);
        validation = fixture.validation();
    }

    @AfterEach
    void deleteTheRowsOfTheTest() {
        fixture.delete(jdbc);
    }

    @Test
    @DisplayName("a status change creates a row only on the channel that is on in the deployment")
    void aChangeCreatesNoRowOfTheChannelOff() {
        // Arrange: the validation inserted above, with no notification yet.

        // Act
        transaction.executeWithoutResult(
                status ->
                        notifications.statusChanged(
                                statusChanges.findById(validation).orElseThrow()));

        // Assert
        assertThat(
                        jdbc.queryForList(
                                "SELECT channel FROM notification WHERE status_change_id = ?",
                                String.class,
                                validation))
                .containsExactly("PUSH");
    }

    @Test
    @DisplayName(
            "a pending email from before the channel was turned off ends FAILED, not DELIVERED")
    void aPendingRowOfTheChannelOffEndsFailed() {
        // Arrange: created while email was still on in the deployment.
        Long email = pendingEmail();

        // Act
        worker.deliverPending();

        // Assert
        Map<String, Object> row =
                jdbc.queryForMap(
                        "SELECT delivery_status, attempts, sent_at FROM notification WHERE id = ?",
                        email);
        assertThat(row).containsEntry("delivery_status", "FAILED").containsEntry("attempts", 0);
        assertThat(row.get("sent_at")).isNotNull();
    }

    private Long pendingEmail() {
        Instant due = clock.instant().minusSeconds(1);
        return jdbc.queryForObject(
                "INSERT INTO notification (incident_id, recipient_id, status_change_id, message,"
                        + " channel, delivery_status, attempts, next_attempt_at, created_at,"
                        + " report_id)"
                        + " VALUES (?, ?, ?, 'Your incident is now validated.', 'EMAIL', 'PENDING',"
                        + " 0, ?, ?, ?) RETURNING id",
                Long.class,
                fixture.incident(),
                fixture.citizen(),
                validation,
                Timestamp.from(due),
                Timestamp.from(due),
                TestReports.oldestOf(jdbc, fixture.incident()));
    }
}
