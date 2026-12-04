package es.uma.urbanpulse.notifications.service;

import es.uma.urbanpulse.incidents.entity.IncidentStatus;
import es.uma.urbanpulse.incidents.entity.StatusChange;
import es.uma.urbanpulse.incidents.repository.ReportRecipient;
import es.uma.urbanpulse.incidents.repository.ReportRepository;
import es.uma.urbanpulse.notifications.entity.NotificationChannel;
import es.uma.urbanpulse.notifications.repository.NotificationRepository;
import es.uma.urbanpulse.notifications.repository.PushTokenRepository;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Creates the notifications of a status change, and of a merge, for every citizen with a report in
 * the incident (#373, ADR-0031, ADR-0029), once each: one pending row per channel the citizen has
 * on, push only while the citizen has a registered device. A citizen with several reports in the
 * incident gets the title of the oldest one. A channel off in the deployment ({@code
 * NOTIFICATIONS_PUSH_ENABLED}, {@code NOTIFICATIONS_EMAIL_ENABLED}) gets no row, since nothing
 * would ever send it. It runs in the transaction of the change, so the change and its notifications
 * are saved or rolled back together; the delivery happens later, outside it.
 *
 * <p>The text names the citizen's own report, never another citizen's, and its new status, and the
 * reason only when the citizen already sees it in the history (ADR-0020, "Citizen sees"): never
 * internal notes, staff or departments.
 */
@Service
@Transactional
public class CitizenNotifications {

    private static final String JOINED =
            "Your report \"%s\" was joined to another report of the same problem.";

    private final ReportRepository reports;
    private final NotificationRepository notifications;
    private final PushTokenRepository pushTokens;
    private final NotificationProperties properties;
    private final Clock clock;

    public CitizenNotifications(
            ReportRepository reports,
            NotificationRepository notifications,
            PushTokenRepository pushTokens,
            NotificationProperties properties,
            Clock clock) {
        this.reports = reports;
        this.notifications = notifications;
        this.pushTokens = pushTokens;
        this.properties = properties;
        this.clock = clock;
    }

    /**
     * Creates the notifications of {@code change}, once: calling it again for the same change adds
     * nothing. A change the citizen does not see, a reassignment ({@code ASSIGNED} to {@code
     * ASSIGNED}) and a disabled account get none.
     */
    public void statusChanged(StatusChange change) {
        if (!change.isVisibleToCitizen() || isReassignment(change)) {
            return;
        }
        var recipients = reports.findRecipientsOfIncident(change.getIncident().getId());
        notify(change, recipients, recipient -> message(change, recipient.title()));
    }

    /**
     * Tells the citizens of {@code reportIds}, the reports a merge moved, that their report joined
     * another one. {@code mergeChange} is the {@code MERGED} entry of the merged incident, already
     * flushed. The citizens with reports only in the incident that remains get nothing.
     */
    public void reportsMerged(StatusChange mergeChange, Collection<UUID> reportIds) {
        if (reportIds.isEmpty()) {
            return;
        }
        notify(
                mergeChange,
                reports.findRecipientsOfReports(reportIds),
                recipient -> JOINED.formatted(recipient.title()));
    }

    private void notify(
            StatusChange change,
            List<ReportRecipient> recipients,
            Function<ReportRecipient, String> text) {
        if (recipients.isEmpty()) {
            return;
        }
        var withToken =
                properties.creates(NotificationChannel.PUSH)
                        ? pushTokens.findUserIdsWithToken(
                                recipients.stream().map(r -> r.citizenId()).toList())
                        : Set.<Long>of();
        var now = OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
        for (ReportRecipient recipient : recipients) {
            String message = text.apply(recipient);
            for (NotificationChannel channel : channelsOf(recipient, withToken)) {
                notifications.createPendingUnlessExists(
                        change.getIncident().getId(),
                        recipient.citizenId(),
                        recipient.reportId(),
                        change.getId(),
                        message,
                        channel.name(),
                        now);
            }
        }
    }

    private List<NotificationChannel> channelsOf(ReportRecipient citizen, Set<Long> withToken) {
        var channels = new ArrayList<NotificationChannel>(2);
        if (citizen.notifyByEmail() && properties.creates(NotificationChannel.EMAIL)) {
            channels.add(NotificationChannel.EMAIL);
        }
        if (citizen.notifyByPush() && withToken.contains(citizen.citizenId())) {
            channels.add(NotificationChannel.PUSH);
        }
        return channels;
    }

    private static boolean isReassignment(StatusChange change) {
        return change.getPreviousStatus() == IncidentStatus.ASSIGNED
                && change.getNewStatus() == IncidentStatus.ASSIGNED;
    }

    private static String message(StatusChange change, String title) {
        String reason = change.getReason();
        boolean showsReason = change.citizenSeesReason() && reason != null && !reason.isBlank();
        if (showsReason && change.getNewStatus() == change.getPreviousStatus()) {
            // The status did not change: the staff asked the citizen for more information.
            return "Your report \"%s\" needs more information: %s".formatted(title, reason);
        }
        String text =
                "Your report \"%s\" is now %s.".formatted(title, label(change.getNewStatus()));
        if (showsReason) {
            text += " Message: " + reason;
        }
        return text;
    }

    /** "in progress" for {@code IN_PROGRESS}, and so on. */
    private static String label(IncidentStatus status) {
        return status.name().toLowerCase(Locale.ROOT).replace('_', ' ');
    }
}
