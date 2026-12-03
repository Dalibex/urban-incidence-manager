package es.uma.urbanpulse.identity.dto;

import es.uma.urbanpulse.incidents.entity.IncidentStatus;

/**
 * {@code AuditStatusTime}: the closed stays in one status. Each duration is the one of a real stay,
 * in whole seconds rounded down.
 *
 * @param stays the closed stays counted
 * @param medianSeconds the shortest stay with at least half of the stays at or below it
 * @param p90Seconds the shortest stay with at least 90 % of the stays at or below it
 */
public record AuditStatusTime(
        IncidentStatus status, long stays, long medianSeconds, long p90Seconds) {}
