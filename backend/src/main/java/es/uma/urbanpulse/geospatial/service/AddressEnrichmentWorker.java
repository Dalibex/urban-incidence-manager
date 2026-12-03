package es.uma.urbanpulse.geospatial.service;

import es.uma.urbanpulse.geospatial.repository.LocationAddressRepository;
import es.uma.urbanpulse.geospatial.repository.PendingAddress;
import es.uma.urbanpulse.incidents.entity.AddressStatus;
import es.uma.urbanpulse.shared.logging.IncidentLogContext;
import java.time.Clock;
import java.time.Duration;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.TransientDataAccessException;
import org.springframework.data.domain.Limit;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/**
 * Resolves the {@code PENDING} addresses from their position (#375), with the mechanism of the
 * weather worker (ADR-0018). An address that waits survives a restart, because it is a row; the
 * next run takes it.
 *
 * <p>Retries are bounded by time: an address whose call fails stays {@code PENDING} for the next
 * run until {@code urbanpulse.address.max-delay}. Two failures in a row mean that the source itself
 * is failing, and the rest of the batch waits. Calls are at least {@code
 * urbanpulse.address.request-spacing} apart, as the Nominatim usage policy asks.
 */
@Service
public class AddressEnrichmentWorker {

    private static final Logger log = LoggerFactory.getLogger(AddressEnrichmentWorker.class);

    /** Two failures in a row mean that the source is failing, not one position. */
    static final int FAILURES_IN_A_ROW_THAT_STOP_A_RUN = 2;

    private final AddressEnrichmentProperties properties;
    private final AddressProvider provider;
    private final LocationAddressRepository locations;
    private final AddressWriter writer;
    private final Clock clock;

    public AddressEnrichmentWorker(
            AddressEnrichmentProperties properties,
            AddressProvider provider,
            LocationAddressRepository locations,
            AddressWriter writer,
            Clock clock) {
        this.properties = properties;
        this.provider = provider;
        this.locations = locations;
        this.writer = writer;
        this.clock = clock;
    }

    @Scheduled(
            initialDelayString = "${urbanpulse.address.interval}",
            fixedDelayString = "${urbanpulse.address.interval}")
    void scheduledRun() {
        if (properties.enabled()) {
            resolvePending();
        }
    }

    /** One run of the worker. Public for the tests, which call it instead of waiting. */
    public void resolvePending() {
        var cutoff = clock.instant().minus(properties.maxDelay());
        writer.expireReportedBefore(cutoff);

        var failuresInARow = 0;
        var first = true;
        for (var pending : locations.findOldestPending(Limit.of(properties.batchSize()))) {
            if (!first && !waitBetweenCalls()) {
                return;
            }
            first = false;
            switch (resolveInItsLogContext(pending)) {
                case SOURCE_ANSWERED -> failuresInARow = 0;
                // Not about the source: the streak of its failures neither grows nor ends.
                case ADDRESS_FAILED -> {}
                case SOURCE_FAILED -> {
                    failuresInARow++;
                    if (failuresInARow == FAILURES_IN_A_ROW_THAT_STOP_A_RUN) {
                        log.warn(
                                "Address enrichment stopped this run: {} failures in a row",
                                failuresInARow);
                        return;
                    }
                }
            }
        }
    }

    /**
     * @return {@code false} if the thread was interrupted (the backend is stopping), so the run
     *     ends
     */
    private boolean waitBetweenCalls() {
        Duration spacing = properties.requestSpacing();
        if (spacing.isZero()) {
            return true;
        }
        try {
            Thread.sleep(spacing);
            return true;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
    }

    /** What one address tells about the source, for the count of its failures in a row. */
    private enum Outcome {
        SOURCE_ANSWERED,
        SOURCE_FAILED,
        ADDRESS_FAILED
    }

    private Outcome resolveInItsLogContext(PendingAddress pending) {
        try (var ignored = IncidentLogContext.about(pending.incidentId())) {
            // A fault caught here is not the source's: the rest of the batch goes on. Caught
            // inside the log context, so the lines name the incident.
            try {
                return resolveAndTellIfTheSourceAnswered(pending)
                        ? Outcome.SOURCE_ANSWERED
                        : Outcome.SOURCE_FAILED;
            } catch (TransientDataAccessException e) {
                // A brief fault of the database (a timeout, a lock, a lost connection): the address
                // stays PENDING and the next run tries it again (#490).
                log.error(
                        "Address enrichment of location {} hit a transient database fault",
                        pending.locationId(),
                        e);
                return Outcome.ADDRESS_FAILED;
            } catch (RuntimeException e) {
                // Any other fault of this address is a bug that would fail again: it ends, so it
                // does not come back to the head of the queue on every run (#490).
                log.error("Address enrichment failed for location {}", pending.locationId(), e);
                endAfterAFailure(pending);
                return Outcome.ADDRESS_FAILED;
            }
        }
    }

    /**
     * Ends the address that failed instead of retrying it: the batch takes the oldest first, so it
     * would call the source for it on every run. If even that fails (the database is down), it
     * stays PENDING until max-delay.
     */
    private void endAfterAFailure(PendingAddress pending) {
        try {
            end(pending, AddressStatus.UNAVAILABLE);
        } catch (RuntimeException e) {
            log.error(
                    "Address of location {} left pending after a failure", pending.locationId(), e);
        }
    }

    /**
     * @return {@code false} only if the source did not answer, so the address waits for the next
     *     run
     */
    private boolean resolveAndTellIfTheSourceAnswered(PendingAddress pending) {
        AddressLookup lookup;
        try {
            lookup = provider.lookUp(pending.latitude(), pending.longitude());
        } catch (AddressSourceUnavailableException e) {
            // The location id is enough to find the incident; the position of a report is not
            // written to the log.
            log.warn("No address for location {}: {}", pending.locationId(), e.getMessage());
            return false;
        } catch (AddressAnswerRejectedException e) {
            log.warn("Address refused for location {}: {}", pending.locationId(), e.getMessage());
            end(pending, AddressStatus.UNAVAILABLE);
            return true;
        }

        switch (lookup) {
            case AddressLookup.Found found -> store(pending, found.address());
            case AddressLookup.OutsideArea _ -> end(pending, AddressStatus.OUTSIDE_AREA);
            case AddressLookup.NoStreet _ -> end(pending, AddressStatus.UNAVAILABLE);
        }
        return true;
    }

    private void store(PendingAddress pending, String address) {
        writer.resolve(pending.locationId(), address, provider.source(), clock.instant());
    }

    private void end(PendingAddress pending, AddressStatus status) {
        writer.end(pending.locationId(), status);
    }
}
