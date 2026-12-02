package es.uma.urbanpulse.urbancontext.service;

import es.uma.urbanpulse.geospatial.service.BoundaryCopy;

/** What a check of a file of polygons found (ADR-0028). */
public sealed interface BoundaryDownload {

    /** The portal answered {@code 304 Not Modified}: the copy in use is still current. */
    record NotModified() implements BoundaryDownload {}

    /**
     * The portal answered the file, and it passed the checks. Its content may still be the same as
     * the copy in use: the hash tells.
     */
    record Downloaded(BoundaryCopy copy) implements BoundaryDownload {}
}
