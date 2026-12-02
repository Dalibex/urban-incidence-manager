package es.uma.urbanpulse.geospatial.service;

import es.uma.urbanpulse.geospatial.repository.LocationDistrictRepository;
import es.uma.urbanpulse.incidents.entity.DistrictStatus;
import es.uma.urbanpulse.incidents.entity.Location;
import java.util.List;
import org.locationtech.jts.geom.Point;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * The district and neighbourhood of an incident from its position (#59, RF21), with the copy of the
 * official boundaries in the database: no lookup ever calls the portal, so an outage of the portal
 * never delays or fails a report (RF26).
 */
@Service
public class DistrictLookup {

    // The pending locations resolved in each transaction. Resolving 100,000 takes about 24 s, and
    // the address worker writes the same rows every 30 s: in batches of 1,000 each row lock lasts a
    // fraction of a second (docs/datasets.md, "District Lookup").
    static final int BATCH_SIZE = 1_000;

    private final LocationDistrictRepository locations;
    private final TransactionTemplate transactions;

    public DistrictLookup(
            LocationDistrictRepository locations, PlatformTransactionManager transactionManager) {
        this.locations = locations;
        this.transactions = new TransactionTemplate(transactionManager);
    }

    /**
     * Fills in the district, the neighbourhood and their status of a new location, in the
     * transaction of the report: {@code PENDING} while there is no copy of both files.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public void resolve(Location location) {
        Point position = location.getCoordinates();
        // A JTS point keeps x = longitude, y = latitude.
        var covering = locations.findCovering(position.getX(), position.getY());
        if (!covering.loaded()) {
            location.setDistrictStatus(DistrictStatus.PENDING);
        } else if (covering.district() == null) {
            location.setDistrictStatus(DistrictStatus.OUTSIDE_AREA);
        } else {
            location.setDistrictStatus(DistrictStatus.AVAILABLE);
            location.setDistrict(covering.district());
            location.setNeighborhood(covering.neighbourhood());
        }
    }

    /**
     * The names of the districts in the copy in use, ordered by name; empty before the first load.
     */
    @Transactional(readOnly = true)
    public List<String> names() {
        return locations.findDistrictNames();
    }

    /**
     * Resolves the locations reported while there was no copy of the boundaries, or while a load
     * was being committed, a batch per transaction until none is left. A district already set never
     * changes.
     *
     * @return how many it resolved
     */
    public int resolvePending() {
        int total = 0;
        int resolved;
        do {
            Integer batch = transactions.execute(status -> locations.resolvePending(BATCH_SIZE));
            resolved = batch == null ? 0 : batch;
            total += resolved;
        } while (resolved == BATCH_SIZE);
        return total;
    }
}
