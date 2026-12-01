/**
 * The fields the structured logs carry besides those of Spring Boot's ECS format: {@code requestId}
 * ({@link es.uma.urbanpulse.shared.web.RequestIdFilter}) and {@code incidentId} ({@link
 * es.uma.urbanpulse.shared.logging.IncidentLogContext}).
 *
 * <p>Decisions: ADR-0030 ({@code docs/adr/}).
 */
package es.uma.urbanpulse.shared.logging;
