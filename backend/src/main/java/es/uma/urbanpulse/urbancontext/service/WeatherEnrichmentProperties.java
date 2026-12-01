package es.uma.urbanpulse.urbancontext.service;

import java.net.URI;
import java.time.Duration;
import java.util.Locale;
import java.util.Set;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * The weather enrichment of ADR-0018, from the environment (docs/deployment.md).
 *
 * @param enabled whether the grid job and the worker run ({@code WEATHER_ENRICHMENT_ENABLED}). Off,
 *     reports still create their {@code PENDING} context
 * @param openMeteoBaseUrl where Open-Meteo answers ({@code OPEN_METEO_BASE_URL}), so the tests
 *     point to a fake server
 * @param openMeteoProxy HTTP forward proxy the calls go through ({@code OPEN_METEO_PROXY}), for a
 *     deployment with no other way out (ADR-0011); null, or empty in the environment, calls
 *     Open-Meteo directly
 * @param interval time between two runs of the worker ({@code WEATHER_ENRICHMENT_INTERVAL})
 * @param batchSize contexts per run ({@code WEATHER_ENRICHMENT_BATCH_SIZE}), which also caps the
 *     rate of calls to Open-Meteo
 * @param openMeteoTimeout connection and read timeout of each call ({@code OPEN_METEO_TIMEOUT})
 * @param maxDelay how long a context waits for its reading, and how far back a run of the grid
 *     makes up missed steps ({@code WEATHER_MAX_DELAY}); longer than {@code gridInterval} plus 7.5
 *     minutes plus {@code interval}, and at most {@code P1D}
 * @param gridInterval time between two runs of the grid ({@code WEATHER_GRID_INTERVAL})
 */
@ConfigurationProperties("urbanpulse.weather")
public record WeatherEnrichmentProperties(
        boolean enabled,
        URI openMeteoBaseUrl,
        URI openMeteoProxy,
        Duration interval,
        int batchSize,
        Duration openMeteoTimeout,
        Duration maxDelay,
        Duration gridInterval) {

    // Half a step of the grid: a report is matched to its nearest quarter hour (#451).
    private static final Duration ROUNDING_HALF_STEP = Duration.ofSeconds(450);
    // 97 steps of 20 points stay well under the 1 MiB limit of an Open-Meteo answer.
    private static final Duration LONGEST_MAX_DELAY = Duration.ofDays(1);
    private static final String BASE_URL = "urbanpulse.weather.open-meteo-base-url";
    private static final Set<String> LOOPBACK_HOSTS = Set.of("localhost", "127.0.0.1", "[::1]");

    private static final String PROXY = "urbanpulse.weather.open-meteo-proxy";

    public WeatherEnrichmentProperties {
        requireSafeBaseUrl(openMeteoBaseUrl);
        // An unset OPEN_METEO_PROXY reaches the binder as an empty string.
        if (openMeteoProxy != null && openMeteoProxy.toString().isBlank()) {
            openMeteoProxy = null;
        }
        if (openMeteoProxy != null) {
            requireProxy(openMeteoProxy);
        }
        requirePositive(interval, "urbanpulse.weather.interval");
        requirePositive(openMeteoTimeout, "urbanpulse.weather.open-meteo-timeout");
        requirePositive(maxDelay, "urbanpulse.weather.max-delay");
        requirePositive(gridInterval, "urbanpulse.weather.grid-interval");
        if (batchSize < 1) {
            throw new IllegalArgumentException("urbanpulse.weather.batch-size must be at least 1");
        }
        if (maxDelay.compareTo(gridInterval.plus(ROUNDING_HALF_STEP).plus(interval)) <= 0) {
            throw new IllegalArgumentException(
                    "urbanpulse.weather.max-delay must be longer than"
                            + " urbanpulse.weather.grid-interval plus 7.5 minutes plus"
                            + " urbanpulse.weather.interval");
        }
        if (maxDelay.compareTo(LONGEST_MAX_DELAY) > 0) {
            throw new IllegalArgumentException("urbanpulse.weather.max-delay must be at most P1D");
        }
    }

    // The worker sends the position of reports to this address, so a mistaken value must not send
    // it in clear text to a remote host, to a place the URL smuggles in (user info, query) or to
    // anything but HTTP. Plain http is only for a fake server on this machine.
    private static void requireSafeBaseUrl(URI url) {
        if (url == null) {
            throw new IllegalArgumentException(BASE_URL + " is required");
        }
        if (url.getHost() == null) {
            throw new IllegalArgumentException(BASE_URL + " must have a host");
        }
        boolean https = "https".equalsIgnoreCase(url.getScheme());
        boolean loopbackHttp =
                "http".equalsIgnoreCase(url.getScheme())
                        && LOOPBACK_HOSTS.contains(url.getHost().toLowerCase(Locale.ROOT));
        if (!https && !loopbackHttp) {
            throw new IllegalArgumentException(
                    BASE_URL + " must be https, or http only for localhost");
        }
        if (url.getRawUserInfo() != null
                || url.getRawQuery() != null
                || url.getRawFragment() != null) {
            throw new IllegalArgumentException(
                    BASE_URL + " must not have user info, a query or a fragment");
        }
    }

    // The proxy only tunnels the HTTPS calls with CONNECT, so TLS stays end to end with Open-Meteo
    // and the proxy never sees the position of a report.
    private static void requireProxy(URI url) {
        if (!"http".equalsIgnoreCase(url.getScheme())) {
            throw new IllegalArgumentException(PROXY + " must be http");
        }
        if (url.getHost() == null || url.getPort() < 0) {
            throw new IllegalArgumentException(PROXY + " must have a host and a port");
        }
        boolean emptyPath =
                url.getRawPath() == null
                        || url.getRawPath().isEmpty()
                        || "/".equals(url.getRawPath());
        if (url.getRawUserInfo() != null
                || !emptyPath
                || url.getRawQuery() != null
                || url.getRawFragment() != null) {
            throw new IllegalArgumentException(
                    PROXY + " must not have user info, a path, a query or a fragment");
        }
    }

    private static void requirePositive(Duration value, String name) {
        if (value == null || value.isNegative() || value.isZero()) {
            throw new IllegalArgumentException(name + " must be a positive duration");
        }
    }
}
