package es.uma.urbanpulse.urbancontext.service;

import es.uma.urbanpulse.geospatial.entity.BoundaryKind;
import es.uma.urbanpulse.geospatial.repository.StoredBoundaryFile;
import es.uma.urbanpulse.geospatial.service.BoundaryStore;
import es.uma.urbanpulse.geospatial.service.DistrictLookup;
import es.uma.urbanpulse.urbancontext.service.BoundaryDownload.Downloaded;
import es.uma.urbanpulse.urbancontext.service.BoundaryDownload.NotModified;
import java.time.Clock;
import java.util.Locale;
import java.util.Optional;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/**
 * Keeps the district and neighbourhood polygons of the Málaga open data portal up to date
 * (ADR-0028). It wakes up at startup and then every hour, and checks each file that has no copy yet
 * or whose last successful check is older than {@code OPEN_DATA_REFRESH_INTERVAL}. The instant of
 * that check is a row, so a restart does not move the next check, and a check that fails is tried
 * again an hour later.
 *
 * <p>Each file is checked on its own: one that fails does not stop the other. A file that fails
 * leaves the copy in use as it was, and the cause goes to the log. No transaction is open during a
 * download.
 *
 * <p>Each run ends by resolving the district of the locations reported while there was no copy
 * (#59).
 */
@Service
public class BoundaryRefreshJob {

    private static final Logger log = LoggerFactory.getLogger(BoundaryRefreshJob.class);

    private final OpenDataProperties properties;
    private final BoundarySource source;
    private final BoundaryStore store;
    private final DistrictLookup districts;
    private final Clock clock;

    public BoundaryRefreshJob(
            OpenDataProperties properties,
            BoundarySource source,
            BoundaryStore store,
            DistrictLookup districts,
            Clock clock) {
        this.properties = properties;
        this.source = source;
        this.store = store;
        this.districts = districts;
        this.clock = clock;
    }

    @Scheduled(initialDelay = 0, fixedDelay = 1, timeUnit = TimeUnit.HOURS)
    void scheduledRun() {
        if (properties.enabled()) {
            refreshDue();
        }
    }

    /** One run of the job. Public for the tests, which call it instead of waiting. */
    public void refreshDue() {
        for (var kind : BoundaryKind.values()) {
            var inUse = store.file(kind);
            if (isDue(inUse)) {
                refresh(kind, inUse);
            }
        }
        resolvePendingDistricts();
    }

    // On every run, not only after a load that replaced a copy: a report whose transaction was
    // still
    // open while the first load committed saw no copy, so it is PENDING and waits for the next run.
    private void resolvePendingDistricts() {
        try {
            int resolved = districts.resolvePending();
            if (resolved > 0) {
                log.info("Resolved the district of {} pending locations", resolved);
            }
        } catch (DataAccessException e) {
            log.warn(
                    "The pending districts were not resolved, they stay pending: {}",
                    e.getMostSpecificCause().getMessage());
        }
    }

    private boolean isDue(Optional<StoredBoundaryFile> inUse) {
        return inUse.isEmpty()
                || !inUse.get()
                        .checkedAt()
                        .plus(properties.refreshInterval())
                        .isAfter(clock.instant());
    }

    private void refresh(BoundaryKind kind, Optional<StoredBoundaryFile> inUse) {
        var name = kind.name().toLowerCase(Locale.ROOT);
        BoundaryDownload download;
        try {
            download = source.download(kind, inUse.map(StoredBoundaryFile::etag));
        } catch (BoundaryDownloadException e) {
            log.warn(
                    "The {} polygons were not checked, the copy in use stays: {}",
                    name,
                    e.getMessage());
            return;
        }
        try {
            switch (download) {
                case NotModified notModified -> recordNotModified(kind, name);
                case Downloaded downloaded -> store(downloaded, inUse, name);
            }
        } catch (DataAccessException e) {
            // A geometry PostGIS cannot read, for example: the transaction is rolled back.
            log.warn(
                    "The {} polygons could not be stored, the copy in use stays: {}",
                    name,
                    e.getMostSpecificCause().getMessage());
        }
    }

    private void recordNotModified(BoundaryKind kind, String name) {
        if (store.recordNotModified(kind, clock.instant())) {
            log.info("The {} polygons did not change (304)", name);
        } else {
            // Only an ETag of a copy is sent, so a 304 without a copy means it was just deleted.
            log.warn("The portal answered 304 for the {} polygons, but there is no copy", name);
        }
    }

    private void store(Downloaded downloaded, Optional<StoredBoundaryFile> inUse, String name) {
        var copy = downloaded.copy();
        var polygons = copy.polygons().size();
        if (inUse.isPresent() && polygons * 2 < inUse.get().polygonCount()) {
            log.warn(
                    "The {} polygons were rejected, the copy in use stays: the file has {}, fewer"
                            + " than half of the {} in use",
                    name,
                    polygons,
                    inUse.get().polygonCount());
            return;
        }
        switch (store.store(copy, clock.instant())) {
            case REPLACED ->
                    log.info("Loaded {} {} polygons from {}", polygons, name, copy.sourceUrl());
            case UNCHANGED -> log.info("The {} polygons did not change (same content)", name);
        }
    }
}
