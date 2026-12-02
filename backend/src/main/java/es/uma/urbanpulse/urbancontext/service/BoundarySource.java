package es.uma.urbanpulse.urbancontext.service;

import es.uma.urbanpulse.geospatial.entity.BoundaryKind;
import java.util.Optional;

/**
 * Where the district and neighbourhood polygons come from (ADR-0028). The Málaga open data portal
 * is the only implementation.
 */
public interface BoundarySource {

    /**
     * Downloads the file of this kind, if it changed, and checks it before anyone uses it.
     *
     * @param etag the {@code ETag} of the copy in use, sent as {@code If-None-Match}; empty before
     *     the first load, or when the portal gave none
     * @return that the file did not change, or the new copy, already checked
     * @throws BoundaryDownloadException if the portal does not answer in time, answers an error, or
     *     the file does not pass the checks: the copy in use stays
     */
    BoundaryDownload download(BoundaryKind kind, Optional<String> etag);
}
