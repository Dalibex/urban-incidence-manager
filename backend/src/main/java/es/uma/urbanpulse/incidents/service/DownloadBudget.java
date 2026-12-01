package es.uma.urbanpulse.incidents.service;

import es.uma.urbanpulse.identity.service.TooManyAttemptsException;
import es.uma.urbanpulse.shared.storage.EvidenceProperties.DownloadLimit;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * The bytes of photos each user downloaded in a fixed window, so one account cannot spend the
 * monthly credits of the storage provider by downloading the same photo again and again (ADR-0027,
 * review of #344). A user under the limit is served; the download that crosses it is still served,
 * and the next ones answer {@code 429} with {@code Retry-After} until the window ends.
 *
 * <p>The counts live in this process, like those of {@code AttemptLimiter}: right with the one
 * backend replica of ADR-0011, and reset by a restart.
 */
class DownloadBudget {

    // Users of ended windows are dropped once the map grows past this size, so the memory stays
    // bounded across windows.
    private static final int PURGE_THRESHOLD = 10_000;

    private final DownloadLimit limit;
    private final Clock clock;
    private final Map<UUID, Spent> spent = new ConcurrentHashMap<>();

    DownloadBudget(DownloadLimit limit, Clock clock) {
        this.limit = limit;
        this.clock = clock;
    }

    /**
     * @throws TooManyAttemptsException if the user already downloaded the bytes of the limit in
     *     their window
     */
    void requireRoomFor(UUID userId) {
        var now = clock.instant();
        var current = spent.get(userId);
        if (current != null
                && !current.hasEnded(now)
                && current.bytes() >= limit.maxBytes().toBytes()) {
            throw new TooManyAttemptsException(Duration.between(now, current.end()));
        }
    }

    /** Adds the bytes of a download the user was served. */
    void charge(UUID userId, long bytes) {
        var now = clock.instant();
        spent.compute(
                userId,
                (ignored, current) ->
                        current == null || current.hasEnded(now)
                                ? new Spent(now.plus(limit.window()), bytes)
                                : new Spent(current.end(), current.bytes() + bytes));
        if (spent.size() > PURGE_THRESHOLD) {
            spent.values().removeIf(window -> window.hasEnded(now));
        }
    }

    private record Spent(Instant end, long bytes) {

        boolean hasEnded(Instant now) {
            return !now.isBefore(end);
        }
    }
}
