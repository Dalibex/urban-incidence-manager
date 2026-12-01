package es.uma.urbanpulse.shared.storage;

import java.nio.file.Path;
import java.time.Clock;
import java.util.Locale;
import tools.jackson.databind.json.JsonMapper;

/**
 * Creates a {@link StorageService} by the name of its provider (ADR-0027): the one of the
 * application ({@code STORAGE_PROVIDER}), and the source and the target of the copy process.
 */
public class StorageProviders {

    /** The files under {@code STORAGE_BASE_PATH}, the {@code evidence_data} volume. */
    public static final String LOCAL = "local";

    /** The Cloudinary account of {@code CLOUDINARY_*}. */
    public static final String CLOUDINARY = "cloudinary";

    private final Path basePath;
    private final CloudinaryProperties cloudinary;
    private final JsonMapper json;
    private final Clock clock;

    StorageProviders(Path basePath, CloudinaryProperties cloudinary, JsonMapper json, Clock clock) {
        this.basePath = basePath;
        this.cloudinary = cloudinary;
        this.json = json;
        this.clock = clock;
    }

    /**
     * @throws IllegalArgumentException if the name is not {@value #LOCAL} or {@value #CLOUDINARY},
     *     or the Cloudinary account is incomplete
     */
    public StorageService create(String provider) {
        var name = provider == null ? "" : provider.trim().toLowerCase(Locale.ROOT);
        return switch (name) {
            case LOCAL -> new LocalFsStorage(basePath);
            case CLOUDINARY -> new CloudinaryStorage(cloudinary, json, clock);
            default ->
                    throw new IllegalArgumentException(
                            "Unknown storage provider '"
                                    + provider
                                    + "': use "
                                    + LOCAL
                                    + " or "
                                    + CLOUDINARY);
        };
    }
}
