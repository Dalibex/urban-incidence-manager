package es.uma.urbanpulse.shared.storage;

import java.time.Instant;

/**
 * A file of a {@link StorageService}, as {@link StorageService#list()} finds it.
 *
 * @param key its key
 * @param storedAt when the provider stored it
 */
public record StoredFile(String key, Instant storedAt) {}
