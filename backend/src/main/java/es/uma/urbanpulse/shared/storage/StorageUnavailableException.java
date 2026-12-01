package es.uma.urbanpulse.shared.storage;

/**
 * The storage provider is down, too slow or limiting the calls: no network, a timeout, a {@code
 * 5xx} or a {@code 429}. The same call may pass later, so the API answers it with {@code 503}
 * {@code STORAGE_UNAVAILABLE} (ADR-0027, *Failures*).
 *
 * <p>The message names the operation and the key, never a URL of the provider: a delivery URL is
 * signed and must not reach a log.
 */
public class StorageUnavailableException extends StorageException {

    public StorageUnavailableException(String message) {
        super(message);
    }
}
