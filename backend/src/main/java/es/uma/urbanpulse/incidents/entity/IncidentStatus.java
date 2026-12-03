package es.uma.urbanpulse.incidents.entity;

/**
 * The statuses of an incident (ADR-0020). {@code MERGED} is final, like {@code REJECTED} and {@code
 * CLOSED}: an operator merged the incident into another one, which holds its reports now
 * (ADR-0029).
 */
public enum IncidentStatus {
    REPORTED,
    VALIDATED,
    REJECTED,
    ASSIGNED,
    IN_PROGRESS,
    RESOLVED,
    REOPENED,
    CLOSED,
    MERGED
}
