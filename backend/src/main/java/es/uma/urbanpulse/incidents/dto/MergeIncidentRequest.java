package es.uma.urbanpulse.incidents.dto;

import java.util.UUID;

/**
 * {@code MergeIncidentRequest}: the incident this one joins, the versions of both as the operator
 * read them, and the reason (ADR-0029). Nothing is checked with Bean Validation: the merge service
 * checks every field after the access, the versions and the status rules, in the order of ADR-0020.
 *
 * @param version the {@code version} of the incident that is merged (the path)
 * @param targetIncidentId the incident that remains
 * @param targetVersion the {@code version} of the incident that remains
 */
public record MergeIncidentRequest(
        Integer version, UUID targetIncidentId, Integer targetVersion, String reason) {}
