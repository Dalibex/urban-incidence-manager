package es.uma.urbanpulse.urbancontext.client;

import es.uma.urbanpulse.urbancontext.dto.ContextSource;
import es.uma.urbanpulse.urbancontext.entity.WeatherGridPoint;
import es.uma.urbanpulse.urbancontext.service.GridWeather;
import es.uma.urbanpulse.urbancontext.service.WeatherAnswerRejectedException;
import es.uma.urbanpulse.urbancontext.service.WeatherEnrichmentProperties;
import es.uma.urbanpulse.urbancontext.service.WeatherProvider;
import es.uma.urbanpulse.urbancontext.service.WeatherReading;
import es.uma.urbanpulse.urbancontext.service.WeatherSourceUnavailableException;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.net.InetSocketAddress;
import java.net.ProxySelector;
import java.net.URI;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.util.UriBuilder;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The weather from Open-Meteo's forecast endpoint (ADR-0018, ADR-0028): no key, coordinates in, the
 * WMO code, the wind and the precipitation out, in UTC. Every HTTP call is counted by its outcome
 * in {@code urbanpulse.open_meteo.calls}.
 */
@Component
class OpenMeteoClient implements WeatherProvider {

    private static final String VALUES = "weather_code,wind_speed_10m,precipitation";
    private static final String QUARTER_HOURLY = "minutely_15";
    private static final long QUARTER_HOUR_SECONDS = 15 * 60;
    private static final DateTimeFormatter STEP = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm");
    private static final int TOO_MANY_REQUESTS = 429;
    // The limits keep a hostile or misrouted answer from filling the memory of the backend. A
    // current answer is well under 1 KiB; the grid answer, 20 points of up to 25 steps, is a few
    // hundred KiB at most.
    private static final int MAX_CURRENT_BODY_BYTES = 64 * 1024;
    private static final int MAX_GRID_BODY_BYTES = 1024 * 1024;

    private final RestClient http;
    private final JsonMapper json;
    private final Counter answered;
    private final Counter unavailable;
    private final Counter rejected;

    OpenMeteoClient(WeatherEnrichmentProperties properties, JsonMapper json, MeterRegistry meters) {
        // The JDK client never follows a redirect by default, so a 3xx is an answer it cannot read.
        var builder = HttpClient.newBuilder().connectTimeout(properties.openMeteoTimeout());
        var proxy = properties.openMeteoProxy();
        if (proxy != null) {
            // The deployment has no other way out (ADR-0011): the proxy is the only service with
            // internet. Unresolved, so the name is resolved by the JDK when it connects.
            builder.proxy(
                    ProxySelector.of(
                            InetSocketAddress.createUnresolved(proxy.getHost(), proxy.getPort())));
        }
        var client = builder.build();
        var requests = new JdkClientHttpRequestFactory(client);
        requests.setReadTimeout(properties.openMeteoTimeout());
        this.http =
                RestClient.builder()
                        .baseUrl(properties.openMeteoBaseUrl().toString())
                        .requestFactory(requests)
                        .build();
        this.json = json;
        this.answered = callsCounter(meters, "answered");
        this.unavailable = callsCounter(meters, "unavailable");
        this.rejected = callsCounter(meters, "rejected");
    }

    private static Counter callsCounter(MeterRegistry meters, String outcome) {
        return Counter.builder("urbanpulse.open_meteo.calls")
                .tag("outcome", outcome)
                .register(meters);
    }

    @Override
    public String source() {
        return ContextSource.OPEN_METEO.name();
    }

    @Override
    public WeatherReading currentWeather(double latitude, double longitude) {
        return call(
                uri ->
                        uri.path("/v1/forecast")
                                .queryParam("latitude", plain(latitude))
                                .queryParam("longitude", plain(longitude))
                                .queryParam("current", VALUES)
                                .queryParam("timezone", "GMT")
                                .build(),
                MAX_CURRENT_BODY_BYTES,
                this::read);
    }

    @Override
    public List<GridWeather> gridWeather(List<WeatherGridPoint> points, Instant from, Instant to) {
        return call(
                uri ->
                        uri.path("/v1/forecast")
                                .queryParam("latitude", coordinates(points, true))
                                .queryParam("longitude", coordinates(points, false))
                                .queryParam(QUARTER_HOURLY, VALUES)
                                .queryParam("timezone", "GMT")
                                .queryParam("start_minutely_15", step(from))
                                .queryParam("end_minutely_15", step(to))
                                .build(),
                MAX_GRID_BODY_BYTES,
                body -> readGrid(body, points));
    }

    // One HTTP call, counted once by its outcome. A 200 with a body that cannot be used is
    // rejected,
    // not answered.
    private <T> T call(Function<UriBuilder, URI> uri, int maxBodyBytes, Function<String, T> read) {
        try {
            T result =
                    http.get()
                            .uri(uri)
                            .exchange(
                                    (request, response) -> {
                                        rejectErrors(response.getStatusCode());
                                        return read.apply(
                                                boundedBody(response.getBody(), maxBodyBytes));
                                    });
            answered.increment();
            return result;
        } catch (WeatherSourceUnavailableException e) {
            unavailable.increment();
            throw e;
        } catch (WeatherAnswerRejectedException e) {
            rejected.increment();
            throw e;
        } catch (ResourceAccessException e) {
            unavailable.increment();
            throw unreachable("Open-Meteo could not be reached", e);
        } catch (RestClientException e) {
            // The headers arrived but the body did not, for example past the read timeout.
            unavailable.increment();
            throw unreachable("Open-Meteo stopped answering", e);
        }
    }

    private static void rejectErrors(HttpStatusCode status) {
        // 429 is taken before the other 4xx.
        if (status.value() == TOO_MANY_REQUESTS || status.is5xxServerError()) {
            throw new WeatherSourceUnavailableException("Open-Meteo answered " + status.value());
        }
        if (status.isError()) {
            throw new WeatherAnswerRejectedException("Open-Meteo answered " + status.value());
        }
    }

    // Content-Length can be missing (chunked) or false, so the limit is on the bytes actually read.
    private static String boundedBody(InputStream stream, int maxBytes) throws IOException {
        byte[] bytes = stream.readNBytes(maxBytes + 1);
        if (bytes.length > maxBytes) {
            throw new WeatherAnswerRejectedException("Open-Meteo answered more than the limit");
        }
        return new String(bytes, StandardCharsets.UTF_8);
    }

    // The message names the type of the cause (a timeout, a refused connection) but never the URL,
    // which holds the position of the report: the cause itself is dropped because its message
    // carries that URL.
    private static WeatherSourceUnavailableException unreachable(String what, Exception e) {
        Throwable cause = e;
        while (cause.getCause() != null) {
            cause = cause.getCause();
        }
        return new WeatherSourceUnavailableException(
                what + " (" + cause.getClass().getSimpleName() + ")");
    }

    // Double.toString writes 1.0E-4 for a value near 0, which Open-Meteo does not read.
    private static String plain(double degrees) {
        return BigDecimal.valueOf(degrees).toPlainString();
    }

    private static String coordinates(List<WeatherGridPoint> points, boolean latitude) {
        return points.stream()
                .map(point -> plain(latitude ? point.latitude() : point.longitude()))
                .collect(Collectors.joining(","));
    }

    private static String step(Instant instant) {
        return STEP.format(instant.atOffset(ZoneOffset.UTC));
    }

    private JsonNode parse(String body) {
        if (body == null || body.isBlank()) {
            throw new WeatherAnswerRejectedException("Open-Meteo answered without a body");
        }
        try {
            return json.readTree(body);
        } catch (JacksonException e) {
            throw new WeatherAnswerRejectedException("Open-Meteo answered JSON it cannot read", e);
        }
    }

    private WeatherReading read(String body) {
        var current = parse(body).path("current");
        if (!current.isObject()) {
            throw new WeatherAnswerRejectedException("Open-Meteo answered without current values");
        }
        try {
            var code = current.path("weather_code");
            return new WeatherReading(
                    instant(current.path("time")),
                    weatherCode(code),
                    measure(current.path("wind_speed_10m")),
                    measure(current.path("precipitation")));
        } catch (JacksonException e) {
            throw new WeatherAnswerRejectedException("Open-Meteo answered values it cannot map", e);
        }
    }

    // One object per location, in the order of the request; a request with one location is
    // answered with the object alone, not with an array of one.
    private List<GridWeather> readGrid(String body, List<WeatherGridPoint> points) {
        var root = parse(body);
        int locations = root.isArray() ? root.size() : 1;
        if (locations != points.size()) {
            throw new WeatherAnswerRejectedException(
                    "Open-Meteo answered " + locations + " locations for " + points.size());
        }
        var answers = new ArrayList<GridWeather>(locations);
        for (int i = 0; i < locations; i++) {
            var location = root.isArray() ? root.get(i) : root;
            answers.add(new GridWeather(points.get(i), readSteps(location.path(QUARTER_HOURLY))));
        }
        return answers;
    }

    private static List<WeatherReading> readSteps(JsonNode block) {
        if (!block.isObject()) {
            throw new WeatherAnswerRejectedException(
                    "Open-Meteo answered a location without " + QUARTER_HOURLY);
        }
        var times = block.path("time");
        var codes = block.path("weather_code");
        var winds = block.path("wind_speed_10m");
        var precipitations = block.path("precipitation");
        if (!times.isArray()
                || !codes.isArray()
                || !winds.isArray()
                || !precipitations.isArray()
                || codes.size() != times.size()
                || winds.size() != times.size()
                || precipitations.size() != times.size()) {
            throw new WeatherAnswerRejectedException(
                    "Open-Meteo answered " + QUARTER_HOURLY + " arrays that do not match");
        }
        var steps = new ArrayList<WeatherReading>(times.size());
        for (int i = 0; i < times.size(); i++) {
            var time = instant(times.get(i));
            if (time == null) {
                throw new WeatherAnswerRejectedException("Open-Meteo answered a step without time");
            }
            // The table only takes 15-minute steps (V27): such an answer is rejected here, under
            // the contract of WeatherProvider, not later as a database error.
            if (time.getEpochSecond() % QUARTER_HOUR_SECONDS != 0 || time.getNano() != 0) {
                throw new WeatherAnswerRejectedException(
                        "Open-Meteo answered a step off the quarter hour");
            }
            steps.add(
                    new WeatherReading(
                            time,
                            weatherCode(codes.get(i)),
                            measure(winds.get(i)),
                            measure(precipitations.get(i))));
        }
        return steps;
    }

    // With timezone=GMT, Open-Meteo writes the time in UTC without its offset (2026-11-17T20:45).
    private static Instant instant(JsonNode time) {
        if (!time.isString()) {
            return null;
        }
        try {
            return LocalDateTime.parse(time.asString()).toInstant(ZoneOffset.UTC);
        } catch (DateTimeParseException e) {
            throw new WeatherAnswerRejectedException(
                    "Open-Meteo answered a time it cannot read", e);
        }
    }

    // A code that is not a whole number inside the range of an int cannot be a WMO code, and
    // asInt() would throw on it. A missing code stays null.
    private static Integer weatherCode(JsonNode code) {
        if (!code.isNumber()) {
            return null;
        }
        if (!code.isIntegralNumber() || !code.canConvertToInt()) {
            throw new WeatherAnswerRejectedException(
                    "Open-Meteo answered a weather code that is not an int");
        }
        return code.asInt();
    }

    // Wind and precipitation cannot be negative, and 1e400 would read as Infinity: such an answer
    // is not a measurement. A missing value stays null, because unknown is not zero.
    private static Double measure(JsonNode value) {
        if (!value.isNumber()) {
            return null;
        }
        double measure = value.asDouble();
        if (!Double.isFinite(measure) || measure < 0) {
            throw new WeatherAnswerRejectedException(
                    "Open-Meteo answered a measure that is not a finite, non-negative number");
        }
        return measure;
    }
}
