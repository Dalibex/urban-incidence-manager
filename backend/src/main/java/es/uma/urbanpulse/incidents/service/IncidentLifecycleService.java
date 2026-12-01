package es.uma.urbanpulse.incidents.service;

import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.identity.repository.UserRepository;
import es.uma.urbanpulse.incidents.dto.IncidentResponse;
import es.uma.urbanpulse.incidents.entity.Incident;
import es.uma.urbanpulse.incidents.entity.IncidentTransition;
import es.uma.urbanpulse.incidents.entity.InvalidIncidentDataException;
import es.uma.urbanpulse.incidents.entity.InvalidTransitionException;
import es.uma.urbanpulse.incidents.entity.TransitionDetails;
import es.uma.urbanpulse.incidents.repository.IncidentRepository;
import es.uma.urbanpulse.notifications.service.CitizenNotifications;
import java.time.Clock;
import java.util.UUID;
import java.util.function.Supplier;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.security.authentication.InsufficientAuthenticationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Changes the status of an incident (ADR-0020). Every lifecycle action goes through here, so all of
 * them apply the same access rule, the same conflict control and the same transaction.
 *
 * <p>The status, the history entry, the assignment and the citizen's notifications (#373) are
 * written in one transaction: if anything fails, nothing is saved. Conflicts are detected with the
 * incident's {@code version}: the caller sends the version it read, and a change made since then
 * answers {@code 409} with the code {@code CONCURRENT_MODIFICATION} instead of overwriting it.
 */
@Service
@Transactional
public class IncidentLifecycleService {

    private final IncidentRepository incidents;
    private final UserRepository users;
    private final CitizenNotifications notifications;
    private final Clock clock;

    public IncidentLifecycleService(
            IncidentRepository incidents,
            UserRepository users,
            CitizenNotifications notifications,
            Clock clock) {
        this.incidents = incidents;
        this.users = users;
        this.notifications = notifications;
        this.clock = clock;
    }

    /**
     * Applies the transition to the incident, as the given user.
     *
     * @param expectedVersion the {@code version} of the incident the caller read, as the request
     *     sent it. Missing or negative is invalid data: a {@code 422} on {@code version}, answered
     *     only when the transition would be allowed, after the role, the access and the transition
     *     (ADR-0020). It is checked here and not with Bean Validation, which would answer before
     *     the access and the transition.
     * @return the incident after the change, with its new {@code version}
     * @throws InsufficientAuthenticationException if the user of the token does not exist
     * @throws IncidentNotFoundException if it does not exist or the caller may not see it
     * @throws ObjectOptimisticLockingFailureException if the incident changed since the caller read
     *     it, now or while this change was being saved
     * @throws InvalidTransitionException if the table does not allow it from the current status or
     *     for this user
     * @throws InvalidIncidentDataException if data the transition needs is missing or not valid
     */
    public IncidentResponse changeStatus(
            UUID incidentId,
            Integer expectedVersion,
            IncidentTransition transition,
            TransitionDetails details,
            UUID userId,
            Role role) {
        return changeStatus(incidentId, expectedVersion, transition, () -> details, userId, role);
    }

    /**
     * The same, for a transition whose data the caller has to look up first, such as the department
     * and the technician of an assignment. {@code details} runs only after the incident, its {@code
     * version} and the transition have been checked, so a stale or forbidden change is refused
     * before its data, in the order of ADR-0020, and an unknown id in the data is a {@code 422}
     * like any other invalid data.
     *
     * @param expectedVersion as the request sent it; missing or negative is a {@code 422} on {@code
     *     version}, answered only when the transition would be allowed, as in the other overload
     * @param details looks up the data; it may throw {@link InvalidIncidentDataException}
     * @throws InsufficientAuthenticationException if the user of the token does not exist
     */
    public IncidentResponse changeStatus(
            UUID incidentId,
            Integer expectedVersion,
            IncidentTransition transition,
            Supplier<TransitionDetails> details,
            UUID userId,
            Role role) {
        // The actor first, as createIncident does: without a user there is no access to check, and
        // a technician who no longer exists would otherwise get 404 instead of 401. The assigned
        // technician's row is locked, as UserAdministrationService.update locks it: an
        // administrator who disables the account or changes its role at the same time either
        // finishes first, and the transition is refused, or waits and sees the incident IN_PROGRESS
        // (#274).
        var lockActor = transition.performer() == IncidentTransition.Performer.ASSIGNED_TECHNICIAN;
        var actor =
                (lockActor ? users.findLockedByPublicId(userId) : users.findByPublicId(userId))
                        .orElseThrow(
                                () ->
                                        new InsufficientAuthenticationException(
                                                "The user does not exist"));
        var incident =
                incidents
                        .findOne(
                                IncidentReadAccess.visibleTo(userId, role)
                                        .and(IncidentReadAccess.withId(incidentId)))
                        .orElseThrow(() -> new IncidentNotFoundException(incidentId));
        if (expectedVersion == null || expectedVersion < 0) {
            // Without a version there is no conflict to detect: like any other invalid data, it
            // is a 422 only if the transition itself is allowed.
            incident.checkAllowed(transition, actor);
            throw InvalidIncidentDataException.invalidVersion();
        }
        // Checked before the transition: a stale caller must reload, even if the change would
        // still be allowed in the new status.
        if (incident.getVersion().intValue() != expectedVersion.intValue()) {
            throw new ObjectOptimisticLockingFailureException(Incident.class, incidentId);
        }

        var change = incident.changeStatus(transition, actor, details, clock.instant());
        // Writes now, so a change committed by someone else after the read above fails here, and
        // the response carries the new version.
        incidents.flush();
        // After the flush: the notifications reference the history entry, which now exists, and
        // a conflict above never reaches them. Same transaction, so they roll back with the change.
        notifications.statusChanged(change);

        return IncidentResponse.of(incident, role);
    }
}
