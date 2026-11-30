package es.uma.urbanpulse.incidents.service;

import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.incidents.dto.IncidentPositionResponse;
import es.uma.urbanpulse.incidents.dto.IncidentResponse;
import es.uma.urbanpulse.incidents.dto.IncidentStatisticsResponse;
import es.uma.urbanpulse.incidents.dto.IncidentSummaryResponse;
import es.uma.urbanpulse.incidents.dto.StatusChangeResponse;
import es.uma.urbanpulse.incidents.entity.Incident;
import es.uma.urbanpulse.incidents.repository.AttachmentRepository;
import es.uma.urbanpulse.incidents.repository.IncidentRepository;
import es.uma.urbanpulse.incidents.repository.StatusChangeRepository;
import es.uma.urbanpulse.shared.web.PageResponse;
import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Reading incidents and their history. Every read goes through {@link IncidentReadAccess}, and the
 * response is built for the caller's role, so a citizen never receives staff-only data.
 */
@Service
@Transactional(readOnly = true)
public class IncidentQueryService {

    /**
     * The order of {@code listIncidentStatusChanges}, oldest first; {@code PageRequests} adds the
     * id, which breaks ties between entries of the same instant.
     */
    public static final Sort HISTORY_ORDER = Sort.by("instant");

    private final IncidentRepository incidents;
    private final StatusChangeRepository statusChanges;
    private final AttachmentRepository attachments;

    public IncidentQueryService(
            IncidentRepository incidents,
            StatusChangeRepository statusChanges,
            AttachmentRepository attachments) {
        this.incidents = incidents;
        this.statusChanges = statusChanges;
        this.attachments = attachments;
    }

    /**
     * @throws AccessDeniedException if a citizen uses a staff filter, any but the status and the
     *     text: ignoring it would give a misleading list, and accepting {@code priority} would
     *     reveal a staff-only value
     */
    public PageResponse<IncidentSummaryResponse> list(
            UUID userId, Role role, IncidentFilter filter, Pageable page) {
        if (role == Role.CITIZEN && filter.usesStaffFilters()) {
            throw new AccessDeniedException(
                    "Citizens can only filter their reports by status and search them by text.");
        }
        planForTheText(filter);
        var visible = IncidentReadAccess.visibleTo(userId, role).and(filter.specification());
        var found = incidents.findAll(visible, page);
        var thumbnails =
                role == Role.CITIZEN ? firstOwnPhotos(userId, found) : Map.<Long, UUID>of();
        return PageResponse.of(
                found,
                incident ->
                        IncidentSummaryResponse.of(
                                incident, role, thumbnails.get(incident.getId())));
    }

    /** One query for the whole page, not one per incident: incident id to its first own photo. */
    private Map<Long, UUID> firstOwnPhotos(UUID citizenId, Page<Incident> found) {
        if (found.isEmpty()) {
            return Map.of();
        }
        var ids = found.map(Incident::getId).toList();
        var firstPerIncident = new HashMap<Long, UUID>();
        // They come oldest first: keep the first of each incident.
        for (var photo : attachments.findPhotosOfIncidentsUploadedBy(ids, citizenId)) {
            firstPerIncident.putIfAbsent(photo.incidentId(), photo.attachmentId());
        }
        return firstPerIncident;
    }

    /**
     * One page of the positions for the map, with the same scope and filters as {@link #list}. They
     * are ordered by {@code id} descending only, the newest reported first, so a map that stops at
     * its limit keeps the newest. An incident reported while the map reads its pages moves the rest
     * one place, and one that leaves or joins the filters between two pages moves them too, so a
     * position can repeat or be skipped across pages. The controller only lets staff in; a citizen
     * has no map.
     *
     * @param box empty for every position, whatever its place
     * @param page ordered by {@code id} descending; any other order is ignored
     */
    public PageResponse<IncidentPositionResponse> locations(
            UUID userId,
            Role role,
            IncidentFilter filter,
            Optional<BoundingBox> box,
            Pageable page) {
        planForTheText(filter);
        var matching = IncidentReadAccess.visibleTo(userId, role).and(filter.specification());
        if (box.isPresent()) {
            matching = matching.and(box.get().specification());
        }
        return PageResponse.of(incidents.findPositions(matching, page), position -> position);
    }

    /**
     * The counts of the incidents the map would draw, with the same scope and filters as {@link
     * #locations} but without a box. The controller only lets staff in.
     */
    // Four queries, one per dimension: REPEATABLE_READ gives them one snapshot, so an incident that
    // changes meanwhile is in the same group in all of them and each list adds up to the total.
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public IncidentStatisticsResponse statistics(UUID userId, Role role, IncidentFilter filter) {
        planForTheText(filter);
        var matching = IncidentReadAccess.visibleTo(userId, role).and(filter.specification());
        return IncidentStatisticsAssembler.assemble(
                filter,
                incidents.countByStatus(matching),
                incidents.countByPriority(matching),
                incidents.countByCategory(matching),
                incidents.countByDepartment(matching));
    }

    // The text is bound, never written into the SQL; a generic plan cannot see it (#266).
    private void planForTheText(IncidentFilter filter) {
        if (filter.text() != null) {
            incidents.planForTheBoundValues();
        }
    }

    /**
     * @throws IncidentNotFoundException if it does not exist or the caller may not see it
     */
    public IncidentResponse get(UUID incidentId, UUID userId, Role role) {
        return IncidentResponse.of(visibleIncident(incidentId, userId, role), role);
    }

    /**
     * One page of the history, in the order of {@code page}. A citizen only gets the entries
     * visible to them.
     *
     * @throws IncidentNotFoundException if it does not exist or the caller may not see it
     */
    public PageResponse<StatusChangeResponse> history(
            UUID incidentId, UUID userId, Role role, Pageable page) {
        var incident = visibleIncident(incidentId, userId, role);
        return PageResponse.of(
                statusChanges.findHistory(incident.getId(), role == Role.CITIZEN, page),
                change -> StatusChangeResponse.of(change, role));
    }

    /**
     * For the reads of other modules about one incident, such as its urban context, so they apply
     * the same access rule without loading it.
     *
     * @throws IncidentNotFoundException if it does not exist or the caller may not see it
     */
    public void requireVisible(UUID incidentId, UUID userId, Role role) {
        var visible =
                IncidentReadAccess.visibleTo(userId, role)
                        .and(IncidentReadAccess.withId(incidentId));
        if (!incidents.exists(visible)) {
            throw new IncidentNotFoundException(incidentId);
        }
    }

    private Incident visibleIncident(UUID incidentId, UUID userId, Role role) {
        return incidents
                .findOne(
                        IncidentReadAccess.visibleTo(userId, role)
                                .and(IncidentReadAccess.withId(incidentId)))
                .orElseThrow(() -> new IncidentNotFoundException(incidentId));
    }
}
