package es.uma.urbanpulse.geospatial.service;

import es.uma.urbanpulse.geospatial.entity.BoundaryKind;
import es.uma.urbanpulse.geospatial.repository.BoundaryRepository;
import es.uma.urbanpulse.geospatial.repository.StoredBoundaryFile;
import java.time.Instant;
import java.util.Optional;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Keeps the copy of the district and neighbourhood polygons (ADR-0028). The urbancontext module
 * downloads and checks each file; this service only stores it.
 *
 * <p>Each write is one short transaction, never open during a download, and takes the lock of its
 * kind first: two checks at the same time are serialised, and the second finds the content the
 * first stored, so they leave one copy.
 */
@Service
public class BoundaryStore {

    /** What a new copy did to the one in use. */
    public enum Outcome {
        /** The polygons were replaced, or stored for the first time. */
        REPLACED,
        /** The content was the same: only the check was recorded. */
        UNCHANGED
    }

    private final BoundaryRepository boundaries;

    public BoundaryStore(BoundaryRepository boundaries) {
        this.boundaries = boundaries;
    }

    /** The copy in use of this kind, or empty before its first load. */
    @Transactional(readOnly = true)
    public Optional<StoredBoundaryFile> file(BoundaryKind kind) {
        return boundaries.findFile(kind);
    }

    /**
     * Replaces the copy of this kind with a new one, in one transaction: a failure in the middle
     * leaves the copy in use as it was. A copy with the same hash changes no polygon.
     *
     * @param checkedAt the instant of the check that downloaded it
     */
    @Transactional
    public Outcome store(BoundaryCopy copy, Instant checkedAt) {
        boundaries.lockKind(copy.kind());
        var inUse = boundaries.findFile(copy.kind());
        if (inUse.isPresent() && inUse.get().contentHash().equals(copy.contentHash())) {
            boundaries.recordCheck(
                    copy.kind(), copy.sourceUrl(), copy.etag(), copy.lastModified(), checkedAt);
            return Outcome.UNCHANGED;
        }
        long fileId =
                boundaries.saveFile(
                        copy.kind(),
                        copy.sourceUrl(),
                        copy.etag(),
                        copy.lastModified(),
                        copy.contentHash(),
                        checkedAt,
                        checkedAt);
        boundaries.deletePolygons(fileId);
        for (var polygon : copy.polygons()) {
            boundaries.insertPolygon(
                    fileId, polygon.number(), polygon.name(), polygon.geoJsonGeometry());
        }
        return Outcome.REPLACED;
    }

    /**
     * Records a check the portal answered with {@code 304 Not Modified}.
     *
     * @return whether there is a copy of this kind to confirm
     */
    @Transactional
    public boolean recordNotModified(BoundaryKind kind, Instant checkedAt) {
        boundaries.lockKind(kind);
        return boundaries.recordNotModified(kind, checkedAt);
    }
}
