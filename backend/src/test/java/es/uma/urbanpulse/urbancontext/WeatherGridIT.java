package es.uma.urbanpulse.urbancontext;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

import es.uma.urbanpulse.TestcontainersConfiguration;
import es.uma.urbanpulse.urbancontext.FakeOpenMeteo.GridStep;
import es.uma.urbanpulse.urbancontext.entity.WeatherGridPoint;
import es.uma.urbanpulse.urbancontext.repository.WeatherGridPointRepository;
import es.uma.urbanpulse.urbancontext.service.GridWeather;
import es.uma.urbanpulse.urbancontext.service.WeatherGridWriter;
import es.uma.urbanpulse.urbancontext.service.WeatherProvider;
import es.uma.urbanpulse.urbancontext.service.WeatherReading;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * Acceptance criterion 1 of #451 against PostgreSQL and a fake Open-Meteo ({@link FakeOpenMeteo}):
 * a run is {@code gridWeather} followed by {@code WeatherGridWriter.store}. The readings are read
 * back with SQL, and the clock that stamps {@code stored_at} is {@link MutableClock}, so a second
 * run is provably newer. No test reaches the real Open-Meteo.
 */
@SpringBootTest
@Import({TestcontainersConfiguration.class, WeatherGridIT.Clocks.class})
class WeatherGridIT {

    // The 20 points seeded by V27, in the order of docs of ADR-0028 (latitude,longitude).
    private static final List<String> SEEDED_POINTS =
            List.of(
                    "36.855,-4.365",
                    "36.855,-4.320",
                    "36.810,-4.455",
                    "36.810,-4.410",
                    "36.810,-4.365",
                    "36.810,-4.320",
                    "36.765,-4.545",
                    "36.765,-4.500",
                    "36.765,-4.455",
                    "36.765,-4.410",
                    "36.765,-4.365",
                    "36.765,-4.320",
                    "36.720,-4.545",
                    "36.720,-4.500",
                    "36.720,-4.455",
                    "36.720,-4.410",
                    "36.720,-4.365",
                    "36.720,-4.320",
                    "36.675,-4.500",
                    "36.675,-4.455");

    private static final Instant FROM = Instant.parse("2026-12-01T10:00:00Z");
    private static final Instant TO = Instant.parse("2026-12-01T10:30:00Z");
    private static final List<String> STEPS =
            List.of("2026-12-01T10:00", "2026-12-01T10:15", "2026-12-01T10:30");
    private static final Duration BETWEEN_RUNS = Duration.ofMinutes(15);

    private static final FakeOpenMeteo OPEN_METEO = FakeOpenMeteo.start();

    @DynamicPropertySource
    static void pointToTheFakeOpenMeteo(DynamicPropertyRegistry registry) {
        registry.add("urbanpulse.weather.open-meteo-base-url", () -> OPEN_METEO.baseUrl());
    }

    @TestConfiguration
    static class Clocks {
        @Bean
        @Primary
        MutableClock mutableClock() {
            return new MutableClock();
        }
    }

    @Autowired private JdbcTemplate jdbc;
    @Autowired private WeatherProvider provider;
    @Autowired private WeatherGridWriter writer;
    @Autowired private WeatherGridPointRepository points;
    @Autowired private MutableClock clock;

    @BeforeEach
    void startClean() {
        OPEN_METEO.reset();
        clock.reset();
        jdbc.update("DELETE FROM weather_grid_reading");
    }

    @AfterEach
    void deleteTheReadingsOfTheTest() {
        clock.reset();
        jdbc.update("DELETE FROM weather_grid_reading");
    }

    @AfterAll
    static void stopTheFakeOpenMeteo() {
        OPEN_METEO.close();
    }

    private List<WeatherGridPoint> seededPointsWithOneAnswerReady() {
        var seeded = points.findAllByOrderByIdAsc();
        OPEN_METEO.answerNext(FakeOpenMeteo.grid(valuesFor(seeded.size(), 0)));
        return seeded;
    }

    @Test
    void theSeededPointsAreTheTwentyOfTheDesignInOrder() {
        // Act
        var seeded = points.findAllByOrderByIdAsc();

        // Assert
        assertThat(seeded)
                .extracting(
                        point ->
                                String.format(
                                        Locale.ROOT,
                                        "%.3f,%.3f",
                                        point.latitude(),
                                        point.longitude()))
                .containsExactlyElementsOf(SEEDED_POINTS);
    }

    @Test
    void aRunIsOneCallWithEveryPointInOrder() {
        // Arrange
        var seeded = seededPointsWithOneAnswerReady();

        // Act
        writer.store(provider.gridWeather(seeded, FROM, TO));

        // Assert
        assertThat(OPEN_METEO.calls()).isEqualTo(1);
        var query = URLDecoder.decode(OPEN_METEO.queries().get(0), StandardCharsets.UTF_8);
        assertThat(query)
                .contains("latitude=36.855,36.855,36.81,36.81,36.81,36.81,36.765,")
                .contains("longitude=-4.365,-4.32,-4.455,-4.41,-4.365,-4.32,-4.545,");
    }

    @Test
    void aRunStoresEveryStepOfEveryPoint() {
        // Arrange
        var seeded = seededPointsWithOneAnswerReady();

        // Act
        writer.store(provider.gridWeather(seeded, FROM, TO));

        // Assert
        assertThat(readingCount()).isEqualTo(seeded.size() * STEPS.size());
        for (int p = 0; p < seeded.size(); p++) {
            for (int s = 0; s < STEPS.size(); s++) {
                var row = readingOf(seeded.get(p), Instant.parse(STEPS.get(s) + ":00Z"));
                assertThat(row.weatherCode()).isEqualTo(p * 10 + s);
                assertThat(row.windSpeedKmh()).isEqualTo(p + s / 10.0);
                assertThat(row.precipitationMm()).isEqualTo(s / 10.0);
            }
        }
    }

    @Test
    void aSecondRunWithTheSameStepsLeavesOneReadingPerPointAndStep() {
        // Arrange
        var seeded = points.findAllByOrderByIdAsc();
        OPEN_METEO.answerEveryCall(FakeOpenMeteo.grid(valuesFor(seeded.size(), 0)));
        writer.store(provider.gridWeather(seeded, FROM, TO));

        // Act
        writer.store(provider.gridWeather(seeded, FROM, TO));

        // Assert
        assertThat(readingCount()).isEqualTo(seeded.size() * STEPS.size());
        assertThat(distinctPointAndStepCount()).isEqualTo(seeded.size() * STEPS.size());
    }

    @Test
    void aSecondRunWithNewValuesReplacesThemWithTheNewestValueAndStoredAt() {
        // Arrange
        var seeded = points.findAllByOrderByIdAsc();
        OPEN_METEO.answerNext(
                FakeOpenMeteo.grid(valuesFor(seeded.size(), 0)),
                FakeOpenMeteo.grid(valuesFor(seeded.size(), 5)));
        var firstRunLatest = storeFirstRunAndLetTimePass(seeded);

        // Act
        writer.store(provider.gridWeather(seeded, FROM, TO));

        // Assert
        assertThat(readingCount()).isEqualTo(seeded.size() * STEPS.size());
        var row = readingOf(seeded.get(3), Instant.parse("2026-12-01T10:15:00Z"));
        assertThat(row.weatherCode()).isEqualTo(3 * 10 + 1 + 5);
        assertThat(oldestStoredAt()).isAfter(firstRunLatest);
    }

    @Test
    void aValueSentAsNullIsStoredAsNullAndNeverZero() {
        // Arrange
        var seeded = points.findAllByOrderByIdAsc();
        var answer =
                withFirstPoint(
                        seeded.size(),
                        new GridStep(STEPS.get(0), null, null, 0.0),
                        new GridStep(STEPS.get(1), 3, 4.0, null),
                        new GridStep(STEPS.get(2), 3, 4.0, 0.2));
        OPEN_METEO.answerNext(FakeOpenMeteo.grid(answer));

        // Act
        writer.store(provider.gridWeather(seeded, FROM, TO));

        // Assert
        var first = readingOf(seeded.get(0), Instant.parse("2026-12-01T10:00:00Z"));
        assertThat(first.weatherCode()).isNull();
        assertThat(first.windSpeedKmh()).isNull();
        assertThat(first.precipitationMm()).isZero();
        var second = readingOf(seeded.get(0), Instant.parse("2026-12-01T10:15:00Z"));
        assertThat(second.precipitationMm()).isNull();
    }

    @Test
    void aRunWithAStepOffTheQuarterHourIsNotStoredAtAll() {
        // Arrange
        var seeded = points.findAllByOrderByIdAsc();
        var onTheQuarter = new WeatherReading(Instant.parse("2026-12-01T10:00:00Z"), 3, 4.0, 0.1);
        var offTheQuarter = new WeatherReading(Instant.parse("2026-12-01T10:07:00Z"), 3, 4.0, 0.1);
        var run =
                List.of(
                        new GridWeather(seeded.get(0), List.of(onTheQuarter)),
                        new GridWeather(seeded.get(1), List.of(onTheQuarter, offTheQuarter)));

        // Act
        Throwable thrown = catchThrowable(() -> writer.store(run));

        // Assert
        // The CHECK rejects the last step: without the transaction of store, the first steps
        // would stay stored (and without any transaction, upsert would throw another exception).
        assertThat(thrown)
                .isInstanceOf(DataIntegrityViolationException.class)
                .hasMessageContaining("ck_weather_grid_reading_step_quarter_hour");
        assertThat(readingCount()).isZero();
    }

    @Test
    void aNullForAStepThatHadAValueLeavesNullWithTheNewerStoredAt() {
        // Arrange
        var seeded = points.findAllByOrderByIdAsc();
        var withNull =
                withFirstPoint(
                        seeded.size(),
                        new GridStep(STEPS.get(0), null, 4.0, 0.0),
                        new GridStep(STEPS.get(1), 3, 4.0, 0.1),
                        new GridStep(STEPS.get(2), 3, 4.0, 0.2));
        OPEN_METEO.answerNext(
                FakeOpenMeteo.grid(valuesFor(seeded.size(), 0)), FakeOpenMeteo.grid(withNull));
        var firstRunLatest = storeFirstRunAndLetTimePass(seeded);

        // Act
        writer.store(provider.gridWeather(seeded, FROM, TO));

        // Assert
        // One stored_at per row: keeping the old code beside the new values would show a value of
        // the first run as current (AGENTS.md section 3, unknown data is not an old value).
        var step = Instant.parse("2026-12-01T10:00:00Z");
        assertThat(readingOf(seeded.get(0), step).weatherCode()).isNull();
        assertThat(storedAtOf(seeded.get(0), step)).isAfter(firstRunLatest);
    }

    private Instant storeFirstRunAndLetTimePass(List<WeatherGridPoint> seeded) {
        writer.store(provider.gridWeather(seeded, FROM, TO));
        var latest = latestStoredAt();
        clock.advance(BETWEEN_RUNS);
        return latest;
    }

    // Like valuesFor(.., 0), but the first point answers the given steps.
    private static List<List<GridStep>> withFirstPoint(int pointCount, GridStep... steps) {
        var perPoint = valuesFor(pointCount, 0);
        perPoint.set(0, List.of(steps));
        return perPoint;
    }

    // Per point p and step s: code p*10+s+shift, wind p+s/10, precipitation s/10.
    private static List<List<GridStep>> valuesFor(int pointCount, int shift) {
        var perPoint = new ArrayList<List<GridStep>>();
        for (int p = 0; p < pointCount; p++) {
            var steps = new ArrayList<GridStep>();
            for (int s = 0; s < STEPS.size(); s++) {
                steps.add(new GridStep(STEPS.get(s), p * 10 + s + shift, p + s / 10.0, s / 10.0));
            }
            perPoint.add(steps);
        }
        return perPoint;
    }

    private record Reading(Integer weatherCode, Double windSpeedKmh, Double precipitationMm) {}

    private Reading readingOf(WeatherGridPoint point, Instant step) {
        return jdbc.queryForObject(
                "SELECT weather_code, wind_speed_kmh, precipitation_mm FROM weather_grid_reading"
                        + " WHERE grid_point_id = ? AND step = ?",
                (rs, row) ->
                        new Reading(
                                (Integer) rs.getObject("weather_code"),
                                (Double) rs.getObject("wind_speed_kmh"),
                                (Double) rs.getObject("precipitation_mm")),
                point.getId(),
                OffsetDateTime.ofInstant(step, java.time.ZoneOffset.UTC));
    }

    private Instant storedAtOf(WeatherGridPoint point, Instant step) {
        return jdbc.queryForObject(
                        "SELECT stored_at FROM weather_grid_reading"
                                + " WHERE grid_point_id = ? AND step = ?",
                        OffsetDateTime.class,
                        point.getId(),
                        OffsetDateTime.ofInstant(step, java.time.ZoneOffset.UTC))
                .toInstant();
    }

    private int readingCount() {
        return jdbc.queryForObject("SELECT count(*) FROM weather_grid_reading", Integer.class);
    }

    private int distinctPointAndStepCount() {
        return jdbc.queryForObject(
                "SELECT count(DISTINCT (grid_point_id, step)) FROM weather_grid_reading",
                Integer.class);
    }

    private Instant latestStoredAt() {
        return jdbc.queryForObject(
                        "SELECT max(stored_at) FROM weather_grid_reading", OffsetDateTime.class)
                .toInstant();
    }

    private Instant oldestStoredAt() {
        return jdbc.queryForObject(
                        "SELECT min(stored_at) FROM weather_grid_reading", OffsetDateTime.class)
                .toInstant();
    }
}
