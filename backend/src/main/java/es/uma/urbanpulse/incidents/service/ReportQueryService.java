package es.uma.urbanpulse.incidents.service;

import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.incidents.dto.IncidentReportEntryResponse;
import es.uma.urbanpulse.incidents.dto.ReportResponse;
import es.uma.urbanpulse.incidents.dto.StatusChangeResponse;
import es.uma.urbanpulse.incidents.entity.Incident;
import es.uma.urbanpulse.incidents.entity.IncidentStatus;
import es.uma.urbanpulse.incidents.entity.Report;
import es.uma.urbanpulse.incidents.entity.StatusChange;
import es.uma.urbanpulse.incidents.repository.AttachmentRepository;
import es.uma.urbanpulse.incidents.repository.IncidentRepository;
import es.uma.urbanpulse.incidents.repository.ReportRepository;
import es.uma.urbanpulse.incidents.repository.StatusChangeRepository;
import es.uma.urbanpulse.shared.web.PageResponse;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Reading the reports (ADR-0029, "What each person sees"). A citizen reads only their own reports,
 * with the status of the incident each one belongs to now; another citizen's report is a {@code
 * 404}. Staff read the reports of the incidents they may see ({@link IncidentReadAccess}), never
 * who sent them.
 */
@Service
@Transactional(readOnly = true)
public class ReportQueryService {

    // A guard: a chain of merges this long would be a loop, which the merge never creates.
    private static final int MAX_MERGES = 10_000;

    private final ReportRepository reports;
    private final IncidentRepository incidents;
    private final StatusChangeRepository statusChanges;
    private final AttachmentRepository attachments;

    public ReportQueryService(
            ReportRepository reports,
            IncidentRepository incidents,
            StatusChangeRepository statusChanges,
            AttachmentRepository attachments) {
        this.reports = reports;
        this.incidents = incidents;
        this.statusChanges = statusChanges;
        this.attachments = attachments;
    }

    /**
     * One page of the citizen's reports, newest first, each with its first photo.
     *
     * @param statuses only the reports whose incident is now in one of them; {@code null} or empty
     *     for every report
     */
    public PageResponse<ReportResponse> listOwn(
            UUID citizenId, Collection<IncidentStatus> statuses, Pageable page) {
        var found =
                statuses == null || statuses.isEmpty()
                        ? reports.findOwnNewestFirst(citizenId, page)
                        : reports.findOwnInStatusesNewestFirst(citizenId, statuses, page);
        var thumbnails = firstPhotos(found.map(Report::getId).toList());
        return PageResponse.of(
                found, report -> ReportResponse.of(report, thumbnails.get(report.getId())));
    }

    /** One query for the whole page, not one per report: report id to its first photo. */
    private Map<Long, UUID> firstPhotos(List<Long> reportIds) {
        if (reportIds.isEmpty()) {
            return Map.of();
        }
        var firstPerReport = new HashMap<Long, UUID>();
        // They come oldest first: keep the first of each report.
        for (var photo : attachments.findPhotosOfReports(reportIds)) {
            firstPerReport.putIfAbsent(photo.reportId(), photo.attachmentId());
        }
        return firstPerReport;
    }

    /**
     * @throws ReportNotFoundException if it does not exist or another citizen sent it
     */
    public ReportResponse getOwn(UUID reportId, UUID citizenId) {
        var report = own(reportId, citizenId);
        return ReportResponse.of(report, firstPhotos(List.of(report.getId())).get(report.getId()));
    }

    /**
     * One page of the timeline of a citizen's report: the citizen view of the history of every
     * incident it belonged to, each while it belonged to it. Its origin incident until the merge,
     * whose entry {@code MERGED} says it joined another report of the same problem, then the
     * entries of the next incident after the merge. The entries of that incident before the merge
     * were written for its own citizen, so they are left out; the report shows its current status.
     *
     * @throws ReportNotFoundException if it does not exist or another citizen sent it
     */
    public PageResponse<StatusChangeResponse> timeline(
            UUID reportId, UUID citizenId, Pageable page) {
        var report = own(reportId, citizenId);
        var entries = new ArrayList<StatusChange>();
        OffsetDateTime joinedAt = null;
        var incident = report.getOriginIncident();
        // Each incident of the chain was merged into the next one; the last is the report's.
        for (int step = 0; incident != null; step++) {
            var history = statusChanges.findVisibleToCitizen(incident.getId());
            for (var change : history) {
                if (joinedAt == null || change.getInstant().isAfter(joinedAt)) {
                    entries.add(change);
                }
            }
            if (incident.getId().equals(report.getIncident().getId()) || step > MAX_MERGES) {
                break;
            }
            joinedAt = mergedAt(history);
            incident = incident.mergedInto().orElse(null);
        }
        var from = (int) Math.min(page.getOffset(), entries.size());
        var to = Math.min(from + page.getPageSize(), entries.size());
        var content = new PageImpl<>(entries.subList(from, to), page, entries.size());
        return PageResponse.of(content, change -> StatusChangeResponse.of(change, Role.CITIZEN));
    }

    /** The instant of the entry that merged the incident; every merged incident has one. */
    private static OffsetDateTime mergedAt(List<StatusChange> history) {
        return history.stream()
                .filter(change -> change.getNewStatus() == IncidentStatus.MERGED)
                .reduce((first, second) -> second)
                .map(StatusChange::getInstant)
                .orElseThrow(() -> new IllegalStateException("A merged incident has no MERGE"));
    }

    /**
     * One page of the reports of an incident, oldest first, for the staff who may see it.
     *
     * @throws IncidentNotFoundException if it does not exist or the caller may not see it
     */
    public PageResponse<IncidentReportEntryResponse> ofIncident(
            UUID incidentId, UUID userId, Role role, Pageable page) {
        Incident incident =
                incidents
                        .findOne(
                                IncidentReadAccess.visibleTo(userId, role)
                                        .and(IncidentReadAccess.withId(incidentId)))
                        .orElseThrow(() -> new IncidentNotFoundException(incidentId));
        return PageResponse.of(
                reports.findOfIncident(incident.getId(), page), IncidentReportEntryResponse::of);
    }

    private Report own(UUID reportId, UUID citizenId) {
        return reports.findOwn(reportId, citizenId)
                .orElseThrow(() -> new ReportNotFoundException(reportId));
    }
}
