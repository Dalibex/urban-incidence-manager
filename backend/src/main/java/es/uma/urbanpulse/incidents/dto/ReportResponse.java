package es.uma.urbanpulse.incidents.dto;

import es.uma.urbanpulse.incidents.entity.AddressStatus;
import es.uma.urbanpulse.incidents.entity.DistrictStatus;
import es.uma.urbanpulse.incidents.entity.Incident;
import es.uma.urbanpulse.incidents.entity.IncidentStatus;
import es.uma.urbanpulse.incidents.entity.Report;
import es.uma.urbanpulse.urbancontext.dto.ContextSource;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * {@code ReportResponse}: a citizen's own report (ADR-0029, "What each person sees"): what they
 * sent, with the place of the position they sent, and the status, category and dates of the
 * incident it belongs to now. It never carries the title, description or place of that incident,
 * which may be another citizen's, nor any staff field.
 *
 * @param category the category the citizen chose; {@code null} when they chose none
 * @param place the address, neighbourhood and district of the position the citizen sent, from the
 *     incident the report opened, which keeps that position after a merge
 * @param thumbnailAttachmentId the first photo of the report, for the thumbnail of a listing
 *     (#279); {@code null} when it has none
 */
public record ReportResponse(
        UUID id,
        String title,
        String description,
        CategorySummary category,
        ReportPosition location,
        ReportPlace place,
        Instant reportedAt,
        UUID thumbnailAttachmentId,
        ReportIncident incident) {

    public static ReportResponse of(Report report, UUID thumbnailAttachmentId) {
        return new ReportResponse(
                report.getPublicId(),
                report.getTitle(),
                report.getDescription(),
                CategorySummary.of(report.getCategory()),
                ReportPosition.of(report),
                ReportPlace.of(report.getOriginIncident()),
                report.getReportedAt().toInstant(),
                thumbnailAttachmentId,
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

    /**
     * {@code ReportPlace}: what is known about the place of the position the citizen sent, with the
     * same properties and rules as in {@link IncidentLocationResponse} but without the position,
     * which the report has of its own. It is read from the incident the report opened, whose
     * location is that position, never from the incident it was merged into, whose place comes from
     * another citizen's position. {@code addressStatus} says why there is no {@code address} (#375)
     * and {@code districtStatus} why there is no {@code district} or {@code neighborhood} (#59).
     */
    public record ReportPlace(
            String address,
            AddressStatus addressStatus,
            ContextSource addressSource,
            String neighborhood,
            String district,
            DistrictStatus districtStatus,
            ContextSource districtSource) {

        static ReportPlace of(Incident incident) {
            var location = incident.getLocation();
            if (location == null) {
                // The schema allows it, although a report always saves a location. Both statuses
                // are
                // final, so a client does not wait for a district that never comes: no district
                // covers a position that is not there.
                return new ReportPlace(
                        null,
                        AddressStatus.UNAVAILABLE,
                        null,
                        null,
                        null,
                        DistrictStatus.OUTSIDE_AREA,
                        null);
            }
            var full = IncidentLocationResponse.of(location);
            return new ReportPlace(
                    full.address(),
                    full.addressStatus(),
                    full.addressSource(),
                    full.neighborhood(),
                    full.district(),
                    full.districtStatus(),
                    full.districtSource());
        }
    }

    private static Instant instantOrNull(OffsetDateTime dateTime) {
        return dateTime == null ? null : dateTime.toInstant();
    }
}
