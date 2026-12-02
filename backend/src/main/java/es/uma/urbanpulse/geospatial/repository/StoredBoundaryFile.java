package es.uma.urbanpulse.geospatial.repository;

import es.uma.urbanpulse.geospatial.entity.BoundaryKind;
import java.time.Instant;

/**
 * The copy of a file of polygons in use (ADR-0028).
 *
 * @param etag the {@code ETag} the portal gave it, or null if it gave none
 * @param lastModified the {@code Last-Modified} the portal gave it, or null if it gave none
 * @param contentHash SHA-256 of its bytes, in lowercase hexadecimal
 * @param loadedAt when these polygons were stored
 * @param checkedAt when the portal last confirmed this copy, or gave a new one
 * @param polygonCount how many polygons the copy has
 */
public record StoredBoundaryFile(
        BoundaryKind kind,
        String sourceUrl,
        String etag,
        Instant lastModified,
        String contentHash,
        Instant loadedAt,
        Instant checkedAt,
        int polygonCount) {}
