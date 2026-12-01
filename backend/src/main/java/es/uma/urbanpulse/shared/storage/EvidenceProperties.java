package es.uma.urbanpulse.shared.storage;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.util.unit.DataSize;

/**
 * Limits of the evidence policy (ADR-0013), read from the environment (Twelve-Factor III): {@code
 * EVIDENCE_MAX_FILE_SIZE} and {@code EVIDENCE_MAX_FILES_PER_INCIDENT}. They are checked when the
 * application starts, so a limit that would refuse every photo stops the start instead.
 *
 * @param maxFileSize the largest photo accepted
 * @param maxFilesPerIncident how many photos an incident may have
 * @param downloadsPerUser how many bytes of photos and thumbnails each user may download in a
 *     window, so one account cannot spend the monthly credits of the storage provider (ADR-0027)
 */
@ConfigurationProperties("urbanpulse.storage.evidence")
public record EvidenceProperties(
        DataSize maxFileSize, int maxFilesPerIncident, DownloadLimit downloadsPerUser) {

    public EvidenceProperties {
        if (maxFileSize == null || maxFileSize.toBytes() <= 0) {
            throw new IllegalArgumentException("EVIDENCE_MAX_FILE_SIZE must be a positive size");
        }
        if (maxFilesPerIncident < 1) {
            throw new IllegalArgumentException("EVIDENCE_MAX_FILES_PER_INCIDENT must be 1 or more");
        }
        if (downloadsPerUser == null) {
            throw new IllegalArgumentException(
                    "urbanpulse.storage.evidence.downloads-per-user is required");
        }
    }

    /**
     * @param maxBytes the bytes a user may download in a window; the download that reaches it is
     *     still served, the next ones answer {@code 429} until the window ends
     * @param window how long the count of a user lasts, from their first download
     */
    public record DownloadLimit(DataSize maxBytes, Duration window) {

        public DownloadLimit {
            if (maxBytes == null || maxBytes.toBytes() <= 0) {
                throw new IllegalArgumentException(
                        "urbanpulse.storage.evidence.downloads-per-user.max-bytes must be positive");
            }
            if (window == null || window.isZero() || window.isNegative()) {
                throw new IllegalArgumentException(
                        "urbanpulse.storage.evidence.downloads-per-user.window must be positive");
            }
        }
    }
}
