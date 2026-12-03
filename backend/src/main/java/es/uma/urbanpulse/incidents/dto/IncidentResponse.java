package es.uma.urbanpulse.incidents.dto;

import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.incidents.entity.Incident;
import es.uma.urbanpulse.incidents.entity.IncidentStatus;
import es.uma.urbanpulse.incidents.entity.Location;
import es.uma.urbanpulse.incidents.entity.Priority;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * {@code IncidentResponse}: the full incident. {@code priority}, {@code priorityReason}, {@code
 * assignment} and {@code version} are staff-only, so a citizen gets a type without them rather than
 * a {@code null} (docs/api.md, "Absent and null"). Only staff change the status, so only they need
 * the {@code version} (ADR-0020). {@code mergedIntoId} is the incident a {@code MERGED} one joined
 * (ADR-0029), {@code null} otherwise.
 */
public sealed interface IncidentResponse {

    static IncidentResponse of(Incident incident, Role role) {
        var location = incident.getLocation();
        return role == Role.CITIZEN ? Citizen.of(incident, location) : Staff.of(incident, location);
    }

    record Staff(
            UUID id,
            String title,
            String description,
            IncidentStatus status,
            Priority priority,
            String priorityReason,
            AssignmentResponse assignment,
            CategorySummary category,
            IncidentLocationResponse location,
            Instant reportedAt,
            Instant updatedAt,
            Instant closedAt,
            UUID mergedIntoId,
            int version)
            implements IncidentResponse {

        static Staff of(Incident incident, Location location) {
            return new Staff(
                    incident.getPublicId(),
                    incident.getTitle(),
                    incident.getDescription(),
                    incident.getStatus(),
                    incident.getPriority(),
                    incident.getPriorityReason(),
                    incident.activeAssignment().map(AssignmentResponse::of).orElse(null),
                    CategorySummary.of(incident.getCategory()),
                    IncidentLocationResponse.of(location),
                    incident.getReportedAt().toInstant(),
                    incident.getUpdatedAt().toInstant(),
                    instantOrNull(incident.getClosedAt()),
                    idOfMergedInto(incident),
                    incident.getVersion());
        }
    }

    record Citizen(
            UUID id,
            String title,
            String description,
            IncidentStatus status,
            CategorySummary category,
            IncidentLocationResponse location,
            Instant reportedAt,
            Instant updatedAt,
            Instant closedAt,
            UUID mergedIntoId)
            implements IncidentResponse {

        static Citizen of(Incident incident, Location location) {
            return new Citizen(
                    incident.getPublicId(),
                    incident.getTitle(),
                    incident.getDescription(),
                    incident.getStatus(),
                    CategorySummary.of(incident.getCategory()),
                    IncidentLocationResponse.of(location),
                    incident.getReportedAt().toInstant(),
                    incident.getUpdatedAt().toInstant(),
                    instantOrNull(incident.getClosedAt()),
                    // Never the incident it joined, which another citizen may have reported, as in
                    // the reports (ADR-0029).
                    null);
        }
    }

    private static UUID idOfMergedInto(Incident incident) {
        return incident.mergedInto().map(Incident::getPublicId).orElse(null);
    }

    private static Instant instantOrNull(OffsetDateTime dateTime) {
        return dateTime == null ? null : dateTime.toInstant();
    }
}
