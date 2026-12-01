package es.uma.urbanpulse.shared.storage;

import es.uma.urbanpulse.shared.web.OutboundUrls;
import java.net.URI;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * The Cloudinary account of ADR-0027, from the environment (docs/deployment.md). Only read when
 * {@code STORAGE_PROVIDER=cloudinary}, or when the copy process names it: with the local storage
 * the credentials stay empty.
 *
 * @param cloudName the cloud of the account ({@code CLOUDINARY_CLOUD_NAME})
 * @param apiKey the key of the account ({@code CLOUDINARY_API_KEY})
 * @param apiSecret the secret of the account ({@code CLOUDINARY_API_SECRET}): it signs every call
 *     and every delivery URL, and is never logged
 * @param prefix the folder of the account under which every file is stored ({@code
 *     CLOUDINARY_PREFIX}): one per environment that shares the account, so the cleanup of one never
 *     lists the files of another; it must not change while photos exist (ADR-0027, *Keys*)
 * @param apiBaseUrl where the upload and admin APIs answer, so the tests point to a fake server
 * @param deliveryBaseUrl where the files are delivered, so the tests point to a fake server
 * @param proxy HTTP forward proxy the calls go through ({@code CLOUDINARY_PROXY}), for a deployment
 *     with no other way out (ADR-0011); null, or empty in the environment, calls Cloudinary
 *     directly
 * @param connectTimeout the longest wait for a connection
 * @param uploadTimeout the longest an upload may take, from the request to the end of the answer
 * @param readTimeout the longest any other call may take, from the request to the end of the answer
 */
@ConfigurationProperties("urbanpulse.storage.cloudinary")
public record CloudinaryProperties(
        String cloudName,
        String apiKey,
        String apiSecret,
        String prefix,
        URI apiBaseUrl,
        URI deliveryBaseUrl,
        URI proxy,
        Duration connectTimeout,
        Duration uploadTimeout,
        Duration readTimeout) {

    private static final String PROPERTIES = "urbanpulse.storage.cloudinary.";

    public CloudinaryProperties {
        // An unset CLOUDINARY_PROXY reaches the binder as an empty string.
        if (proxy != null && proxy.toString().isBlank()) {
            proxy = null;
        }
        requirePositive(connectTimeout, "connect-timeout");
        requirePositive(uploadTimeout, "upload-timeout");
        requirePositive(readTimeout, "read-timeout");
    }

    /**
     * Checks what only the Cloudinary storage needs, when it is created, so the local storage
     * starts without an account.
     *
     * @throws IllegalArgumentException naming the first missing or unsafe value
     */
    void requireComplete() {
        requireText(cloudName, "CLOUDINARY_CLOUD_NAME");
        requireText(apiKey, "CLOUDINARY_API_KEY");
        requireText(apiSecret, "CLOUDINARY_API_SECRET");
        if (prefix == null || !prefix.matches("[a-z0-9_-]+(/[a-z0-9_-]+)*")) {
            throw new IllegalArgumentException(
                    PROPERTIES + "prefix must be folder names of a-z, 0-9, _ and -, split by /");
        }
        // The calls carry the secret's signature and the photos.
        OutboundUrls.requireSafeBaseUrl(apiBaseUrl, PROPERTIES + "api-base-url");
        OutboundUrls.requireSafeBaseUrl(deliveryBaseUrl, PROPERTIES + "delivery-base-url");
        if (proxy != null) {
            OutboundUrls.requireProxy(proxy, PROPERTIES + "proxy");
        }
    }

    /** Without the key and the secret, so that logging the properties never leaks them. */
    @Override
    public String toString() {
        return "CloudinaryProperties[cloudName="
                + cloudName
                + ", apiKey="
                + masked(apiKey)
                + ", apiSecret="
                + masked(apiSecret)
                + ", prefix="
                + prefix
                + ", apiBaseUrl="
                + apiBaseUrl
                + ", deliveryBaseUrl="
                + deliveryBaseUrl
                + ", proxy="
                + proxy
                + ", connectTimeout="
                + connectTimeout
                + ", uploadTimeout="
                + uploadTimeout
                + ", readTimeout="
                + readTimeout
                + "]";
    }

    private static String masked(String value) {
        return value == null || value.isEmpty() ? "" : "******";
    }

    private static void requireText(String value, String variable) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(
                    variable + " is required when the storage is Cloudinary");
        }
    }

    private static void requirePositive(Duration value, String name) {
        if (value == null || value.isNegative() || value.isZero()) {
            throw new IllegalArgumentException(PROPERTIES + name + " must be positive");
        }
    }
}
