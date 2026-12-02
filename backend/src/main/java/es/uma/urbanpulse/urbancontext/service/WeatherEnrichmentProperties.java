package es.uma.urbanpulse.urbancontext.service;

import es.uma.urbanpulse.shared.web.OutboundUrls;
import java.net.URI;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * The weather enrichment of ADR-0018, from the environment (docs/deployment.md).
 *
 * @param enabled whether the worker runs ({@code WEATHER_ENRICHMENT_ENABLED}). Off, reports still
 *     create their {@code PENDING} context
 * @param openMeteoBaseUrl where Open-Meteo answers ({@code OPEN_METEO_BASE_URL}), so the tests
 *     point to a fake server
 * @param openMeteoProxy HTTP forward proxy the calls go through ({@code OPEN_METEO_PROXY}), for a
 *     deployment with no other way out (ADR-0011); null, or empty in the environment, calls
 *     Open-Meteo directly
 * @param interval time between two runs of the worker ({@code WEATHER_ENRICHMENT_INTERVAL})
 * @param batchSize contexts per run ({@code WEATHER_ENRICHMENT_BATCH_SIZE}), which also caps the
 *     rate of calls to Open-Meteo
 * @param openMeteoTimeout connection and read timeout of each call ({@code OPEN_METEO_TIMEOUT})
 * @param maxDelay from this age of the report on, the current weather does not stand for the
 *     weather at the report ({@code WEATHER_MAX_DELAY})
 */
@ConfigurationProperties("urbanpulse.weather")
public record WeatherEnrichmentProperties(
        boolean enabled,
        URI openMeteoBaseUrl,
        URI openMeteoProxy,
        Duration interval,
        int batchSize,
        Duration openMeteoTimeout,
        Duration maxDelay) {

    private static final String BASE_URL = "urbanpulse.weather.open-meteo-base-url";
    private static final String PROXY = "urbanpulse.weather.open-meteo-proxy";

    public WeatherEnrichmentProperties {
        // The worker sends the position of reports to this address.
        OutboundUrls.requireSafeBaseUrl(openMeteoBaseUrl, BASE_URL);
        // An unset OPEN_METEO_PROXY reaches the binder as an empty string.
        if (openMeteoProxy != null && openMeteoProxy.toString().isBlank()) {
            openMeteoProxy = null;
        }
        if (openMeteoProxy != null) {
            OutboundUrls.requireProxy(openMeteoProxy, PROXY);
        }
        requirePositive(interval, "urbanpulse.weather.interval");
        requirePositive(openMeteoTimeout, "urbanpulse.weather.open-meteo-timeout");
        requirePositive(maxDelay, "urbanpulse.weather.max-delay");
        if (batchSize < 1) {
            throw new IllegalArgumentException("urbanpulse.weather.batch-size must be at least 1");
        }
    }

    private static void requirePositive(Duration value, String name) {
        if (value == null || value.isNegative() || value.isZero()) {
            throw new IllegalArgumentException(name + " must be a positive duration");
        }
    }
}
