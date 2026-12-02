package es.uma.urbanpulse.geospatial.service;

import es.uma.urbanpulse.geospatial.entity.BoundaryKind;
import java.time.Instant;
import java.util.List;

/**
 * A file of polygons downloaded from the portal and checked, ready to replace the copy in use.
 *
 * @param etag its {@code ETag}, or null if the portal gave none
 * @param lastModified its {@code Last-Modified}, or null if the portal gave none
 * @param contentHash SHA-256 of its bytes, in lowercase hexadecimal
 */
public record BoundaryCopy(
        BoundaryKind kind,
        String sourceUrl,
        String etag,
        Instant lastModified,
        String contentHash,
        List<BoundaryPolygon> polygons) {

    public BoundaryCopy {
        polygons = List.copyOf(polygons);
    }
}
