package es.uma.urbanpulse.notifications.repository;

import es.uma.urbanpulse.notifications.entity.DeliveryStatus;
import es.uma.urbanpulse.notifications.entity.Notification;
import es.uma.urbanpulse.notifications.entity.NotificationChannel;
import java.time.OffsetDateTime;
import java.util.List;
import org.springframework.data.domain.Limit;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface NotificationRepository extends JpaRepository<Notification, Long> {

    /**
     * Stores a pending notification, due at {@code now}, unless the change already has one for that
     * recipient and channel: processing the same change twice leaves one row and never throws, so
     * it can never roll back the change it runs with.
     *
     * @return 1 if it stored the row, 0 if it already existed
     */
    @Modifying
    @Query(
            value =
                    """
                    INSERT INTO notification (incident_id, recipient_id, report_id,
                                              status_change_id, message, channel,
                                              delivery_status, attempts, next_attempt_at,
                                              created_at)
                    VALUES (:incidentId, :recipientId, :reportId, :statusChangeId, :message,
                            :channel, 'PENDING', 0, :now, :now)
                    ON CONFLICT (status_change_id, recipient_id, channel) DO NOTHING
                    """,
            nativeQuery = true)
    int createPendingUnlessExists(
            @Param("incidentId") Long incidentId,
            @Param("recipientId") Long recipientId,
            @Param("reportId") Long reportId,
            @Param("statusChangeId") Long statusChangeId,
            @Param("message") String message,
            @Param("channel") String channel,
            @Param("now") OffsetDateTime now);

    /**
     * The {@code PENDING} notifications of {@code channel} due at {@code now}, the longest waiting
     * first, of the recipients who still have that channel on: a row created before the citizen
     * turned it off is never sent (ADR-0031, Consent). {@link #endTurnedOff} ends those rows.
     */
    @Query(
            """
            SELECT new es.uma.urbanpulse.notifications.repository.PendingNotification(
                n.id, n.report.publicId, n.report.originIncident.publicId, n.recipient.id, n.recipient.email, n.channel, n.attempts,
                n.message)
            FROM Notification n
            WHERE n.deliveryStatus = es.uma.urbanpulse.notifications.entity.DeliveryStatus.PENDING
              AND n.nextAttemptAt <= :now
              AND n.channel = :channel
              AND ((n.channel = es.uma.urbanpulse.notifications.entity.NotificationChannel.PUSH
                    AND n.recipient.notifyByPush = true)
                OR (n.channel = es.uma.urbanpulse.notifications.entity.NotificationChannel.EMAIL
                    AND n.recipient.notifyByEmail = true))
            ORDER BY n.nextAttemptAt, n.id
            """)
    List<PendingNotification> findDue(
            @Param("channel") NotificationChannel channel,
            @Param("now") OffsetDateTime now,
            Limit limit);

    /**
     * Ends {@code FAILED}, without another attempt, every {@code PENDING} notification whose
     * channel is now off: the recipient turned it off after it was created, or the deployment did
     * ({@code pushOff}, {@code emailOff}). The attempts stay as they were, and {@code sent_at} is
     * the instant it ended.
     *
     * @return the number of rows it ended
     */
    @Modifying
    @Query(
            value =
                    """
                    UPDATE notification n
                    SET delivery_status = 'FAILED', sent_at = :now
                    FROM users u
                    WHERE u.id = n.recipient_id
                      AND n.delivery_status = 'PENDING'
                      AND ((n.channel = 'PUSH' AND (:pushOff OR NOT u.notify_by_push))
                        OR (n.channel = 'EMAIL' AND (:emailOff OR NOT u.notify_by_email)))
                    """,
            nativeQuery = true)
    int endTurnedOff(
            @Param("pushOff") boolean pushOff,
            @Param("emailOff") boolean emailOff,
            @Param("now") OffsetDateTime now);

    /**
     * Ends a {@code PENDING} notification as {@code DELIVERED} or {@code FAILED}.
     *
     * @return 1 if it changed the row, 0 if another run ended it first
     */
    @Modifying
    @Query(
            """
            UPDATE Notification n
            SET n.deliveryStatus = :status, n.attempts = :attempts, n.sentAt = :sentAt
            WHERE n.id = :id
              AND n.deliveryStatus = es.uma.urbanpulse.notifications.entity.DeliveryStatus.PENDING
            """)
    int endIfPending(
            @Param("id") Long id,
            @Param("status") DeliveryStatus status,
            @Param("attempts") short attempts,
            @Param("sentAt") OffsetDateTime sentAt);

    /**
     * Leaves a {@code PENDING} notification for a later attempt.
     *
     * @return 1 if it changed the row, 0 if another run ended it first
     */
    @Modifying
    @Query(
            """
            UPDATE Notification n
            SET n.attempts = :attempts, n.nextAttemptAt = :nextAttemptAt
            WHERE n.id = :id
              AND n.deliveryStatus = es.uma.urbanpulse.notifications.entity.DeliveryStatus.PENDING
            """)
    int retryLaterIfPending(
            @Param("id") Long id,
            @Param("attempts") short attempts,
            @Param("nextAttemptAt") OffsetDateTime nextAttemptAt);
}
