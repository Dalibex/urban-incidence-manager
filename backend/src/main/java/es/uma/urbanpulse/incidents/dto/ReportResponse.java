package es.uma.urbanpulse.incidents.dto;

import es.uma.urbanpulse.incidents.entity.Incident;
import es.uma.urbanpulse.incidents.entity.IncidentStatus;
import es.uma.urbanpulse.incidents.entity.Report;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * {@code ReportResponse}: a citizen's own report (ADR-0029, "What each person sees"): what they
 * sent, and the status, category and dates of the incident it belongs to now. It never carries the
 * title or description of that incident, which may be another citizen's text, nor any staff field.
 *
 * @param category the category the citizen chose; {@code null} when they chose none
 */
public record ReportResponse(
        UUID id,
        String title,
        String description,
        CategorySummary category,
        ReportPosition location,
        Instant reportedAt,
        ReportIncident incident) {

    public static ReportResponse of(Report report) {
        return new ReportResponse(
                report.getPublicId(),
                report.getTitle(),
                report.getDescription(),
                CategorySummary.of(report.getCategory()),
                ReportPosition.of(report),
                report.getReportedAt().toInstant(),
                ReportIncident.of(report.getIncident()));
    }

    /**
     * {@code ReportIncident}: the incident the report belongs to now, as the citizen sees it.
     *
     * @param category {@code null} while the incident has no category
     * @param closedAt {@code null} while it is not closed
     */
    public record ReportIncident(
            IncidentStatus status,
            CategorySummary category,
            Instant reportedAt,
            Instant updatedAt,
            Instant closedAt) {

        static ReportIncident of(Incident incident) {
            return new ReportIncident(
                    incident.getStatus(),
                    CategorySummary.of(incident.getCategory()),
                    incident.getReportedAt().toInstant(),
                    incident.getUpdatedAt().toInstant(),
                    instantOrNull(incident.getClosedAt()));
        }
    }

    private static Instant instantOrNull(OffsetDateTime dateTime) {
        return dateTime == null ? null : dateTime.toInstant();
    }
}
