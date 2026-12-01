package es.uma.urbanpulse.shared.storage;

import java.util.UUID;

/**
 * The form of every key (ADR-0027): the canonical form of a random UUID, the same in every
 * provider. A key in any other form can never name a path or an asset outside the storage.
 */
final class StorageKeys {

    private StorageKeys() {}

    static String newKey() {
        return UUID.randomUUID().toString();
    }

    static boolean isKey(String key) {
        if (key == null) {
            return false;
        }
        try {
            return UUID.fromString(key).toString().equals(key);
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    /**
     * @throws IllegalArgumentException if a storage could not have generated the key
     */
    static String require(String key) {
        if (!isKey(key)) {
            throw new IllegalArgumentException("Not a storage key: " + key);
        }
        return key;
    }
}
