package es.uma.urbanpulse.urbancontext.repository;

import java.time.OffsetDateTime;
import java.util.UUID;
import org.locationtech.jts.geom.Point;

/**
 * A {@code PENDING} context with what the worker needs to enrich it: the position of its incident
 * (WGS 84, in degrees), when it was reported, and its public id for the log context (ADR-0030).
 */
public record PendingContext(
        Long id, double latitude, double longitude, OffsetDateTime reportedAt, UUID incidentId) {

    /** For the query: a JTS point has the longitude as x and the latitude as y. */
    public PendingContext(Long id, Point position, OffsetDateTime reportedAt, UUID incidentId) {
        this(id, position.getY(), position.getX(), reportedAt, incidentId);
    }
}
