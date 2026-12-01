package es.uma.urbanpulse.incidents.service;

import es.uma.urbanpulse.shared.storage.EvidenceProperties.DownloadLimit;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicReference;

/**
 * The bytes of photos downloaded in fixed windows, by each user and by every user together, so the
 * monthly credits of the storage provider last the month (ADR-0027, review of #344). The limit of
 * each user keeps one account from using up the shared one; the shared one bounds what every
 * account together spends, whatever the number of accounts. Under both, a download is served; the
 * download that crosses one is still served, and the next ones answer {@code 429} with {@code
 * Retry-After} until that window ends.
 *
 * <p>The check and the count are two steps, around the read of the file: downloads in parallel all
 * pass the check before any of them counts, so a window can end over its limit by those downloads.
 * The limits are a budget, not an exact cap. The counts live in this process, like those of {@code
 * AttemptLimiter}: right with the one backend replica of ADR-0011, and reset by a restart.
 */
class DownloadBudget {

    // Users of ended windows are dropped once the map grows past this size, so the memory stays
    // bounded across windows.
    private static final int PURGE_THRESHOLD = 10_000;

    private final DownloadLimit perUser;
    private final DownloadLimit everyone;
    private final Clock clock;
    private final Map<UUID, Spent> spentByUser = new ConcurrentHashMap<>();
    private final AtomicReference<Spent> spentByEveryone = new AtomicReference<>();

    DownloadBudget(DownloadLimit perUser, DownloadLimit everyone, Clock clock) {
        this.perUser = perUser;
        this.everyone = everyone;
        this.clock = clock;
    }

    /**
     * @throws DownloadLimitReachedException if every user together, or this user, already
     *     downloaded the bytes of the limit in the current window
     */
    void requireRoomFor(UUID userId) {
        var now = clock.instant();
        requireRoomIn(spentByEveryone.get(), everyone, now);
        requireRoomIn(spentByUser.get(userId), perUser, now);
    }

    /** Adds the bytes of a download the user was served. */
    void charge(UUID userId, long bytes) {
        var now = clock.instant();
        spentByEveryone.updateAndGet(current -> add(current, bytes, everyone, now));
        spentByUser.compute(userId, (ignored, current) -> add(current, bytes, perUser, now));
        if (spentByUser.size() > PURGE_THRESHOLD) {
            spentByUser.values().removeIf(window -> window.hasEnded(now));
        }
    }

    private static void requireRoomIn(Spent spent, DownloadLimit limit, Instant now) {
        if (spent != null && !spent.hasEnded(now) && spent.bytes() >= limit.maxBytes().toBytes()) {
            throw new DownloadLimitReachedException(Duration.between(now, spent.end()));
        }
    }

    private static Spent add(Spent current, long bytes, DownloadLimit limit, Instant now) {
        return current == null || current.hasEnded(now)
                ? new Spent(now.plus(limit.window()), bytes)
                : new Spent(current.end(), current.bytes() + bytes);
    }

    private record Spent(Instant end, long bytes) {

        boolean hasEnded(Instant now) {
            return !now.isBefore(end);
        }
    }
}
