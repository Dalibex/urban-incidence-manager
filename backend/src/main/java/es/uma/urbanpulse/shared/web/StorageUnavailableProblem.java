package es.uma.urbanpulse.shared.web;

import java.time.Duration;
import java.util.Optional;
import org.springframework.http.HttpStatus;

/**
 * The storage of the photos is down, too slow or limiting the calls ({@code 503} {@code
 * STORAGE_UNAVAILABLE}, ADR-0027). Nothing was stored and no row was written, so the client may
 * send the same photo again later; the report itself never depends on it (RF26).
 */
class StorageUnavailableProblem extends ApiProblemException {

    static final String CODE = "STORAGE_UNAVAILABLE";
    static final String DETAIL = "The photos are not available now. Try again in a few minutes.";

    // Long enough for a provider that answered 429 or 5xx, short enough for a citizen who waits.
    private static final Duration RETRY_AFTER = Duration.ofSeconds(30);

    StorageUnavailableProblem() {
        super(HttpStatus.SERVICE_UNAVAILABLE, CODE, DETAIL);
    }

    @Override
    public Optional<Duration> retryAfter() {
        return Optional.of(RETRY_AFTER);
    }
}
