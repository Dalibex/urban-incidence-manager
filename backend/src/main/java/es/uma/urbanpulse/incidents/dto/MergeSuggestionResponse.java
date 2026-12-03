package es.uma.urbanpulse.incidents.dto;

import es.uma.urbanpulse.incidents.entity.AddressStatus;
import es.uma.urbanpulse.incidents.entity.Incident;
import es.uma.urbanpulse.incidents.entity.IncidentStatus;
import es.uma.urbanpulse.incidents.entity.Priority;
import java.time.Instant;
import java.util.UUID;

/**
 * {@code MergeSuggestionResponse}: an incident that the incident that asks may be merged into
 * (ADR-0029, #337), as staff see it in a listing, with its {@code version} for the {@code
 * targetVersion} of the merge and how far it is. Only operators and administrators read it, so it
 * has no citizen variant.
 */
public record MergeSuggestionResponse(
        UUID id,
        String title,
        IncidentStatus status,
        Priority priority,
        CategorySummary category,
        String address,
        AddressStatus addressStatus,
        Instant reportedAt,
        int version,
        double distanceMeters) {

    /**
     * @param distanceMeters the distance between the positions of both incidents, in metres
     */
    public static MergeSuggestionResponse of(Incident incident, double distanceMeters) {
        var address = IncidentLocationResponse.AddressView.of(incident.getLocation());
        return new MergeSuggestionResponse(
                incident.getPublicId(),
                incident.getTitle(),
                incident.getStatus(),
                incident.getPriority(),
                CategorySummary.of(incident.getCategory()),
                address.address(),
                address.status(),
                incident.getReportedAt().toInstant(),
                incident.getVersion(),
                distanceMeters);
    }
}
