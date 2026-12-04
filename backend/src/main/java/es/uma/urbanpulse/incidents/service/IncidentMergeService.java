package es.uma.urbanpulse.incidents.service;

import es.uma.urbanpulse.identity.entity.AuditAction;
import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.identity.repository.UserRepository;
import es.uma.urbanpulse.identity.service.AuditService;
import es.uma.urbanpulse.identity.service.AuditTarget;
import es.uma.urbanpulse.incidents.dto.IncidentResponse;
import es.uma.urbanpulse.incidents.dto.MergeIncidentRequest;
import es.uma.urbanpulse.incidents.entity.Incident;
import es.uma.urbanpulse.incidents.entity.IncidentStatus;
import es.uma.urbanpulse.incidents.entity.InvalidIncidentDataException;
import es.uma.urbanpulse.incidents.entity.InvalidTransitionException;
import es.uma.urbanpulse.incidents.repository.AttachmentRepository;
import es.uma.urbanpulse.incidents.repository.IncidentRepository;
import es.uma.urbanpulse.incidents.repository.ReportRepository;
import es.uma.urbanpulse.notifications.service.CitizenNotifications;
import es.uma.urbanpulse.shared.error.FieldError;
import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
import java.time.Clock;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.security.authentication.InsufficientAuthenticationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * An operator merges an incident into another one (ADR-0029, "The merge"): the merged incident ends
 * {@code MERGED}, pointing to the one that remains, and its reports, with their citizens' photos,
 * move there. Both histories and the audit say who, when and why. Everything happens in one
 * transaction: if anything fails, nothing changes.
 *
 * <p>The errors follow the order of ADR-0020: {@code 403} from the security filters, then {@code
 * 404} for an incident the caller cannot see, {@code 409 CONCURRENT_MODIFICATION} for a stale
 * version, {@code 409 INVALID_TRANSITION} for a status rule, and {@code 422} for missing or invalid
 * data, every field at once.
 */
@Service
@Transactional
public class IncidentMergeService {

    // The keys of the audit details.
    private static final String STATUS = "status";
    private static final String MERGED_INTO_ID = "mergedIntoId";
    private static final String REASON = "reason";
    private static final String REPORTS_MOVED = "reportsMoved";

    private final IncidentRepository incidents;
    private final ReportRepository reports;
    private final AttachmentRepository attachments;
    private final UserRepository users;
    private final AuditService audit;
    private final CitizenNotifications notifications;
    private final EntityManager entityManager;
    private final Clock clock;

    public IncidentMergeService(
            IncidentRepository incidents,
            ReportRepository reports,
            AttachmentRepository attachments,
            UserRepository users,
            AuditService audit,
            CitizenNotifications notifications,
            EntityManager entityManager,
            Clock clock) {
        this.incidents = incidents;
        this.notifications = notifications;
        this.reports = reports;
        this.attachments = attachments;
        this.users = users;
        this.audit = audit;
        this.entityManager = entityManager;
        this.clock = clock;
    }

    /**
     * Merges the incident {@code incidentId} into {@code request.targetIncidentId()}.
     *
     * @return the merged incident, now {@code MERGED} and pointing to the one that remains
     * @throws InsufficientAuthenticationException if the user of the token does not exist
     * @throws IncidentNotFoundException if either incident does not exist or the caller may not see
     *     it
     * @throws ObjectOptimisticLockingFailureException if either incident changed since the caller
     *     read it
     * @throws InvalidTransitionException if a status rule forbids the merge
     * @throws InvalidIncidentDataException if the reason, the target or a version is missing or not
     *     valid, or the target is the merged incident itself
     */
    public IncidentResponse merge(
            UUID incidentId, MergeIncidentRequest request, UUID userId, Role role) {
        var actor =
                users.findByPublicId(userId)
                        .orElseThrow(
                                () ->
                                        new InsufficientAuthenticationException(
                                                "The user does not exist"));
        var merged = visibleIncident(incidentId, userId, role);
        var targetId = request.targetIncidentId();
        Incident target = null;
        if (targetId != null) {
            target = targetId.equals(incidentId) ? merged : visibleIncident(targetId, userId, role);
        }
        lockInKeyOrder(merged, target);

        // A stale caller must reload, even if the merge would still be allowed.
        requireCurrent(merged, request.version(), incidentId);
        if (target != merged) {
            requireCurrent(target, request.targetVersion(), targetId);
        }
        merged.checkMergeable(target, actor);
        requireData(merged, target, request);
        // requireData refuses a merge without a target, so it is here.
        var remains = Objects.requireNonNull(target);

        var previousStatus = merged.getStatus();
        var reportIds = reports.findPublicIdsOfIncident(merged.getId());
        var change = merged.mergeInto(remains, actor, request.reason(), reportIds, clock.instant());
        // The photos first: they are found by the reports, which still belong to the merged one.
        attachments.movePhotosOfReports(merged, remains);
        reports.moveReports(merged, remains);
        audit.record(
                userId,
                AuditAction.MERGE_INCIDENT,
                AuditTarget.incident(incidentId),
                Map.of(STATUS, previousStatus),
                details(remains, request.reason(), reportIds.size()));
        // Writes now, so a change committed by someone else after the lock fails here, and the
        // response carries the new version.
        incidents.flush();
        // After the flush, which gives the status change its id, and the last write of this
        // transaction, so a merge that fails leaves no notification behind.
        notifications.reportsMerged(change, reportIds);
        return IncidentResponse.of(merged, role);
    }

    /**
     * Locks both incidents, the lower key first, so two merges in opposite directions cannot
     * deadlock, and reads them again: a merge that waited for another one sees its result.
     */
    private void lockInKeyOrder(Incident merged, Incident target) {
        if (target == null || target == merged) {
            entityManager.refresh(merged, LockModeType.PESSIMISTIC_WRITE);
            return;
        }
        var first = merged.getId() < target.getId() ? merged : target;
        var second = first == merged ? target : merged;
        entityManager.refresh(first, LockModeType.PESSIMISTIC_WRITE);
        entityManager.refresh(second, LockModeType.PESSIMISTIC_WRITE);
    }

    /** A version that is sent and differs from the incident's is a conflict. */
    private static void requireCurrent(Incident incident, Integer expected, UUID incidentId) {
        if (incident != null
                && expected != null
                && expected >= 0
                && incident.getVersion().intValue() != expected.intValue()) {
            throw new ObjectOptimisticLockingFailureException(Incident.class, incidentId);
        }
    }

    private static void requireData(
            Incident merged, Incident target, MergeIncidentRequest request) {
        var invalid = new ArrayList<FieldError>();
        if (request.version() == null || request.version() < 0) {
            invalid.add(new FieldError("version", "Send the version of the incident you read."));
        }
        if (target == null) {
            invalid.add(new FieldError("targetIncidentId", "Choose the incident it joins."));
        }
        if (target != merged && (request.targetVersion() == null || request.targetVersion() < 0)) {
            invalid.add(
                    new FieldError("targetVersion", "Send the version of the incident it joins."));
        }
        invalid.addAll(merged.mergeErrors(target, request.reason()));
        if (!invalid.isEmpty()) {
            throw InvalidIncidentDataException.of(invalid);
        }
    }

    private static Map<String, Object> details(Incident target, String reason, int reportsMoved) {
        var after = new LinkedHashMap<String, Object>();
        after.put(STATUS, IncidentStatus.MERGED);
        after.put(MERGED_INTO_ID, target.getPublicId());
        after.put(REASON, reason);
        after.put(REPORTS_MOVED, reportsMoved);
        return after;
    }

    private Incident visibleIncident(UUID incidentId, UUID userId, Role role) {
        return incidents
                .findOne(
                        IncidentReadAccess.visibleTo(userId, role)
                                .and(IncidentReadAccess.withId(incidentId)))
                .orElseThrow(() -> new IncidentNotFoundException(incidentId));
    }
}
