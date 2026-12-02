package es.uma.urbanpulse.urbancontext.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.net.URI;
import java.time.Duration;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;

class WeatherEnrichmentPropertiesTest {

    private static WeatherEnrichmentProperties withBaseUrl(String url) {
        return new WeatherEnrichmentProperties(
                true,
                url == null ? null : URI.create(url),
                null,
                Duration.ofSeconds(10),
                10,
                Duration.ofSeconds(2),
                Duration.ofHours(1),
                Duration.ofMinutes(30));
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "https://api.open-meteo.com",
                "https://api.open-meteo.com/",
                "http://localhost:8089",
                "http://LOCALHOST:1",
                "http://127.0.0.1:9",
                "http://[::1]:8089"
            })
    void acceptsHttpsAndHttpOnLoopback(String url) {
        assertThatCode(() -> withBaseUrl(url)).doesNotThrowAnyException();
    }

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            textBlock =
                    """
                    http://api.open-meteo.com                | must be https, or http only for localhost
                    http://localhost.evil.example            | must be https, or http only for localhost
                    ftp://localhost                          | must be https, or http only for localhost
                    file:///etc/passwd                       | must have a host
                    https:///path                            | must have a host
                    /relative                                | must have a host
                    https://user:secret@api.open-meteo.com   | must not have user info, a query or a fragment
                    https://api.open-meteo.com?apikey=1      | must not have user info, a query or a fragment
                    https://api.open-meteo.com#frag          | must not have user info, a query or a fragment
                    """)
    void rejectsAnUnsafeBaseUrlNamingThePropertyAndTheReason(String url, String reason) {
        assertThatThrownBy(() -> withBaseUrl(url))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("urbanpulse.weather.open-meteo-base-url")
                .hasMessageContaining(reason);
    }

    private static WeatherEnrichmentProperties withProxy(String proxy) {
        return new WeatherEnrichmentProperties(
                true,
                URI.create("https://api.open-meteo.com"),
                proxy == null ? null : URI.create(proxy),
                Duration.ofSeconds(10),
                10,
                Duration.ofSeconds(2),
                Duration.ofHours(1),
                Duration.ofMinutes(30));
    }

    // interval PT30S, so with a grid of PT30M the smallest accepted max-delay is
    // just over 38 min (30 + 7.5 + 0.5).
    private static WeatherEnrichmentProperties withDelays(
            Duration maxDelay, Duration gridInterval) {
        return new WeatherEnrichmentProperties(
                true,
                URI.create("https://api.open-meteo.com"),
                null,
                Duration.ofSeconds(30),
                10,
                Duration.ofSeconds(2),
                maxDelay,
                gridInterval);
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"PT0S", "-PT1M"})
    @DisplayName("rejects a missing, zero or negative grid interval naming the property")
    void gridInterval_notPositive_isRejected(Duration gridInterval) {
        // Act & Assert
        assertThatThrownBy(() -> withDelays(Duration.ofHours(6), gridInterval))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("urbanpulse.weather.grid-interval");
    }

    @ParameterizedTest
    @ValueSource(strings = {"PT35M", "PT38M"})
    @DisplayName("rejects a max-delay not longer than grid interval + 7.5 min + interval")
    void maxDelay_notLongerThanTheGridCycle_isRejected(Duration maxDelay) {
        // Act & Assert
        assertThatThrownBy(() -> withDelays(maxDelay, Duration.ofMinutes(30)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("urbanpulse.weather.max-delay")
                .hasMessageContaining("urbanpulse.weather.grid-interval");
    }

    @ParameterizedTest
    @ValueSource(strings = {"PT38M1S", "PT6H", "P1D"})
    @DisplayName("accepts a max-delay longer than the grid cycle, up to P1D")
    void maxDelay_longerThanTheGridCycleAndUpToOneDay_isAccepted(Duration maxDelay) {
        // Act & Assert
        assertThatCode(() -> withDelays(maxDelay, Duration.ofMinutes(30)))
                .doesNotThrowAnyException();
    }

    @ParameterizedTest
    @ValueSource(strings = {"P1DT1S", "P30D"})
    @DisplayName("rejects a max-delay over one day naming the property and P1D")
    void maxDelay_overOneDay_isRejected(Duration maxDelay) {
        // Act & Assert
        assertThatThrownBy(() -> withDelays(maxDelay, Duration.ofMinutes(30)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("urbanpulse.weather.max-delay")
                .hasMessageContaining("P1D");
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "http://egress-proxy:3128", "http://egress-proxy:3128/"})
    void acceptsNoProxyOrAnHttpProxyWithAPort(String proxy) {
        assertThatCode(() -> withProxy(proxy)).doesNotThrowAnyException();
    }

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            textBlock =
                    """
                    https://egress-proxy:3128         | must be http
                    http://egress-proxy               | must have a host and a port
                    http://user:secret@egress-proxy:3128 | must not have user info
                    http://egress-proxy:3128/path     | must not have user info, a path
                    http://egress-proxy:3128?a=1      | must not have user info, a path
                    http://egress-proxy:3128#frag     | must not have user info, a path
                    """)
    void rejectsAnUnsafeProxyNamingThePropertyAndTheReason(String url, String reason) {
        assertThatThrownBy(() -> withProxy(url))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("urbanpulse.weather.open-meteo-proxy")
                .hasMessageContaining(reason);
    }

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            nullValues = "NONE",
            textBlock =
                    """
                    ''                       | NONE
                    http://egress-proxy:3128 | http://egress-proxy:3128
                    """)
    void bindsTheProxyFromTheEnvironmentWhereEmptyMeansNoProxy(String value, URI expected) {
        var source =
                new MapConfigurationPropertySource(
                        Map.of(
                                "urbanpulse.weather.enabled", "true",
                                "urbanpulse.weather.open-meteo-base-url",
                                        "https://api.open-meteo.com",
                                "urbanpulse.weather.open-meteo-proxy", value,
                                "urbanpulse.weather.interval", "PT30S",
                                "urbanpulse.weather.batch-size", "20",
                                "urbanpulse.weather.open-meteo-timeout", "PT2S",
                                "urbanpulse.weather.max-delay", "PT1H",
                                "urbanpulse.weather.grid-interval", "PT30M"));

        var bound =
                new Binder(source).bind("urbanpulse.weather", WeatherEnrichmentProperties.class);

        assertThat(bound.get().openMeteoProxy()).isEqualTo(expected);
        assertThat(bound.get().gridInterval()).isEqualTo(Duration.ofMinutes(30));
    }

    @Test
    void rejectsAMissingBaseUrl() {
        assertThatThrownBy(() -> withBaseUrl(null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("urbanpulse.weather.open-meteo-base-url");
    }
}
