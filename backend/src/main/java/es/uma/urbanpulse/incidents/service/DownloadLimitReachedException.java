package es.uma.urbanpulse.incidents.service;

import es.uma.urbanpulse.shared.web.ApiProblemException;
import java.time.Duration;
import java.util.Optional;
import org.springframework.http.HttpStatus;

/**
 * A download of a photo past the limit of the user or of every user together ({@code 429} {@code
 * TOO_MANY_ATTEMPTS} with {@code Retry-After}), so the credits of the storage provider last the
 * month (ADR-0027).
 */
public class DownloadLimitReachedException extends ApiProblemException {

    private final Duration retryAfter;

    public DownloadLimitReachedException(Duration retryAfter) {
        super(
                HttpStatus.TOO_MANY_REQUESTS,
                "TOO_MANY_ATTEMPTS",
                "Too many downloads. Try again later.");
        this.retryAfter = retryAfter;
    }

    @Override
    public Optional<Duration> retryAfter() {
        return Optional.of(retryAfter);
    }
}
