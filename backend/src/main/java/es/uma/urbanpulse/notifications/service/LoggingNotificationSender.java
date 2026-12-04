package es.uma.urbanpulse.notifications.service;

import es.uma.urbanpulse.notifications.entity.NotificationChannel;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * The sender of a channel that is off, in local development and tests only ({@code
 * NOTIFICATIONS_LOG_OFF_CHANNELS}, ADR-0031: "Local and test profiles use a logging sender"): it
 * sends nothing and ends every row {@code DELIVERED}, because there the provider is simulated. The
 * log names the channel and the notification, never its text, address or device.
 *
 * <p>A deployment never uses it: there a channel that is off creates no rows, so nothing is marked
 * delivered that nobody sent.
 */
final class LoggingNotificationSender implements NotificationSender {

    private static final Logger log = LoggerFactory.getLogger(LoggingNotificationSender.class);

    private final NotificationChannel channel;

    LoggingNotificationSender(NotificationChannel channel) {
        this.channel = channel;
    }

    @Override
    public NotificationChannel channel() {
        return channel;
    }

    @Override
    public Map<Long, DeliveryOutcome> send(List<OutgoingNotification> batch) {
        var outcomes = new LinkedHashMap<Long, DeliveryOutcome>();
        for (var notification : batch) {
            log.info("{} is off: notification {} only logged", channel, notification.id());
            outcomes.put(notification.id(), DeliveryOutcome.delivered());
        }
        return outcomes;
    }
}
