package es.uma.urbanpulse.shared.storage;

/**
 * The storage provider refused the content itself, such as an image Cloudinary cannot process: the
 * same file will be refused again, so the API answers it with {@code 422}, never with a {@code 500}
 * that a client would retry (ADR-0027, #344).
 */
public class StorageRefusedContentException extends StorageException {

    public StorageRefusedContentException(String message) {
        super(message);
    }
}
