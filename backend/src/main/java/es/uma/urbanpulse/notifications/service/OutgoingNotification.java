package es.uma.urbanpulse.notifications.service;

import java.util.List;
import java.util.UUID;

/**
 * A notification on its way to a provider.
 *
 * @param reportPublicId the recipient's report the notification is about
 * @param originIncidentPublicId the incident that report opened, which the citizen can always read
 * @param pushTokens the devices of the recipient at send time; empty for an email
 */
public record OutgoingNotification(
        Long id,
        UUID reportPublicId,
        UUID originIncidentPublicId,
        String message,
        String email,
        List<String> pushTokens) {

    public OutgoingNotification {
        pushTokens = List.copyOf(pushTokens);
    }
}
