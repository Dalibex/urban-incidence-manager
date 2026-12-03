package es.uma.urbanpulse.incidents.dto;

import es.uma.urbanpulse.incidents.entity.Report;
import java.time.Instant;
import java.util.UUID;

/**
 * {@code IncidentReportEntryResponse}: one report of an incident, for staff (ADR-0029): what its
 * citizen sent, and the incident it opened. It never says who the citizen is, as no staff response
 * does.
 *
 * @param category the category the citizen chose; {@code null} when they chose none
 * @param originIncidentId the incident the report opened; the same as the path until a merge
 */
public record IncidentReportEntryResponse(
        UUID id,
        String title,
        String description,
        CategorySummary category,
        ReportPosition location,
        Instant reportedAt,
        UUID originIncidentId) {

    public static IncidentReportEntryResponse of(Report report) {
        return new IncidentReportEntryResponse(
                report.getPublicId(),
                report.getTitle(),
                report.getDescription(),
                CategorySummary.of(report.getCategory()),
                ReportPosition.of(report),
                report.getReportedAt().toInstant(),
                report.getOriginIncident().getPublicId());
    }
}
