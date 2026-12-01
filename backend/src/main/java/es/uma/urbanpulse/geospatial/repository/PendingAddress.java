package es.uma.urbanpulse.geospatial.repository;

import java.time.OffsetDateTime;
import java.util.UUID;
import org.locationtech.jts.geom.Point;

/**
 * A location whose address is {@code PENDING}, with what the worker needs to resolve it: its
 * position (WGS 84, in degrees), when its incident was reported, and the incident's public id for
 * the log context (ADR-0030).
 */
public record PendingAddress(
        Long locationId,
        double latitude,
        double longitude,
        OffsetDateTime reportedAt,
        UUID incidentId) {

    /** For the query: a JTS point has the longitude as x and the latitude as y. */
    public PendingAddress(
            Long locationId, Point position, OffsetDateTime reportedAt, UUID incidentId) {
        this(locationId, position.getY(), position.getX(), reportedAt, incidentId);
    }
}
