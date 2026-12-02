package es.uma.urbanpulse.urbancontext.service;

import es.uma.urbanpulse.shared.web.OutboundUrls;
import java.net.URI;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * The load of the district and neighbourhood polygons of ADR-0028, from the environment
 * (docs/deployment.md).
 *
 * @param enabled whether the scheduled check runs. Not an environment variable: only the tests turn
 *     it off, so no context of theirs reaches the real portal
 * @param baseUrl where the portal answers ({@code OPEN_DATA_BASE_URL}), so the tests point to a
 *     fake server
 * @param proxy HTTP forward proxy the downloads go through ({@code OPEN_DATA_PROXY}), for a
 *     deployment with no other way out (ADR-0011); null, or empty in the environment, downloads
 *     directly
 * @param refreshInterval how old the last successful check of a file may be before it is checked
 *     again ({@code OPEN_DATA_REFRESH_INTERVAL})
 * @param timeout connection and read timeout of each download ({@code OPEN_DATA_TIMEOUT}). The read
 *     timeout covers the whole answer, its body included: Spring closes the body when it runs out
 *     (JdkClientHttpRequestFactory), so it bounds each download
 */
@ConfigurationProperties("urbanpulse.open-data")
public record OpenDataProperties(
        boolean enabled, URI baseUrl, URI proxy, Duration refreshInterval, Duration timeout) {

    public OpenDataProperties {
        OutboundUrls.requireSafeBaseUrl(baseUrl, "urbanpulse.open-data.base-url");
        // An unset OPEN_DATA_PROXY reaches the binder as an empty string.
        if (proxy != null && proxy.toString().isBlank()) {
            proxy = null;
        }
        if (proxy != null) {
            OutboundUrls.requireProxy(proxy, "urbanpulse.open-data.proxy");
        }
        requirePositive(refreshInterval, "urbanpulse.open-data.refresh-interval");
        requirePositive(timeout, "urbanpulse.open-data.timeout");
    }

    private static void requirePositive(Duration value, String name) {
        if (value == null || value.isNegative() || value.isZero()) {
            throw new IllegalArgumentException(name + " must be a positive duration");
        }
    }
}
