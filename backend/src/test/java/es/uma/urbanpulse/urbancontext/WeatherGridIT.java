package es.uma.urbanpulse.urbancontext;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;
import static org.assertj.core.api.Assertions.within;

import es.uma.urbanpulse.TestcontainersConfiguration;
import es.uma.urbanpulse.urbancontext.FakeOpenMeteo.GridStep;
import es.uma.urbanpulse.urbancontext.entity.WeatherGridPoint;
import es.uma.urbanpulse.urbancontext.repository.WeatherGridPointRepository;
import es.uma.urbanpulse.urbancontext.repository.WeatherGridReadingRepository;
import es.uma.urbanpulse.urbancontext.service.GridWeather;
import es.uma.urbanpulse.urbancontext.service.WeatherGridWriter;
import es.uma.urbanpulse.urbancontext.service.WeatherProvider;
import es.uma.urbanpulse.urbancontext.service.WeatherReading;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Acceptance criterion 1 of #451 against PostgreSQL and a fake Open-Meteo ({@link FakeOpenMeteo}):
 * a run is {@code gridWeather} followed by {@code WeatherGridWriter.store}. The readings are read
 * back with SQL, and each run passes the {@code fetchedAt} that becomes {@code stored_at}, so a
 * second run is provably newer. No test reaches the real Open-Meteo.
 */
@SpringBootTest
@Import(TestcontainersConfiguration.class)
class WeatherGridIT {

    // The 20 points seeded by V30, in the order of docs of ADR-0028 (latitude,longitude).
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
    private static final Instant STEP_1000 = Instant.parse("2026-12-01T10:00:00Z");
    private static final Instant STEP_1015 = Instant.parse("2026-12-01T10:15:00Z");
    // The instants the runs asked Open-Meteo: stored_at is this, not the time of the commit.
    private static final Instant FETCHED_AT = Instant.parse("2026-12-01T10:31:05Z");
    private static final Instant SECOND_FETCHED_AT = FETCHED_AT.plusSeconds(15 * 60);

    private static final FakeOpenMeteo OPEN_METEO = FakeOpenMeteo.start();

    @DynamicPropertySource
    static void pointToTheFakeOpenMeteo(DynamicPropertyRegistry registry) {
        registry.add("urbanpulse.weather.open-meteo-base-url", () -> OPEN_METEO.baseUrl());
    }

    @Autowired private JdbcTemplate jdbc;
    @Autowired private TransactionTemplate transaction;
    @Autowired private WeatherProvider provider;
    @Autowired private WeatherGridWriter writer;
    @Autowired private WeatherGridPointRepository points;
    @Autowired private WeatherGridReadingRepository readings;

    @BeforeEach
    void startClean() {
        OPEN_METEO.reset();
        jdbc.update("DELETE FROM weather_grid_reading");
    }

    @AfterEach
    void deleteTheReadingsOfTheTest() {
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
        writer.store(provider.gridWeather(seeded, FROM, TO), FETCHED_AT);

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
        writer.store(provider.gridWeather(seeded, FROM, TO), FETCHED_AT);

        // Assert
        assertOneReadingPerPointAndStepThen(
                seeded,
                (p, s, point, step) -> {
                    var row = readingOf(point, step);
                    assertThat(row.weatherCode()).isEqualTo(p * 10 + s);
                    assertThat(row.windSpeedKmh()).isEqualTo(p + s / 10.0);
                    assertThat(row.precipitationMm()).isEqualTo(s / 10.0);
                });
    }

    @Test
    void aSecondRunWithTheSameStepsLeavesOneReadingPerPointAndStep() {
        // Arrange
        var seeded = points.findAllByOrderByIdAsc();
        OPEN_METEO.answerEveryCall(FakeOpenMeteo.grid(valuesFor(seeded.size(), 0)));
        writer.store(provider.gridWeather(seeded, FROM, TO), FETCHED_AT);

        // Act
        writer.store(provider.gridWeather(seeded, FROM, TO), FETCHED_AT);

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
        storeFirstRun(seeded);

        // Act
        writer.store(provider.gridWeather(seeded, FROM, TO), SECOND_FETCHED_AT);

        // Assert
        assertThat(readingCount()).isEqualTo(seeded.size() * STEPS.size());
        var row = readingOf(seeded.get(3), Instant.parse("2026-12-01T10:15:00Z"));
        assertThat(row.weatherCode()).isEqualTo(3 * 10 + 1 + 5);
        assertThat(oldestStoredAt()).isEqualTo(SECOND_FETCHED_AT);
        assertThat(latestStoredAt()).isEqualTo(SECOND_FETCHED_AT);
    }

    @Test
    void storedAtIsTheInstantTheRunAskedOpenMeteoAndNotTheInstantOfTheCommit() {
        // Arrange
        var seeded = seededPointsWithOneAnswerReady();

        // Act
        writer.store(provider.gridWeather(seeded, FROM, TO), FETCHED_AT);

        // Assert
        assertThat(oldestStoredAt()).isEqualTo(FETCHED_AT);
        assertThat(latestStoredAt()).isEqualTo(FETCHED_AT);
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
        writer.store(provider.gridWeather(seeded, FROM, TO), FETCHED_AT);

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
        Throwable thrown = catchThrowable(() -> writer.store(run, FETCHED_AT));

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
        storeFirstRun(seeded);

        // Act
        writer.store(provider.gridWeather(seeded, FROM, TO), SECOND_FETCHED_AT);

        // Assert
        // One stored_at per row: keeping the old code beside the new values would show a value of
        // the first run as current (AGENTS.md section 3, unknown data is not an old value).
        var step = Instant.parse("2026-12-01T10:00:00Z");
        assertThat(readingOf(seeded.get(0), step).weatherCode()).isNull();
        assertThat(storedAtOf(seeded.get(0), step)).isEqualTo(SECOND_FETCHED_AT);
    }

    @Test
    void aRunFetchedEarlierThatCommitsLaterNeverReplacesTheNewerValues() {
        // Arrange
        var seeded = points.findAllByOrderByIdAsc();
        OPEN_METEO.answerNext(
                FakeOpenMeteo.grid(valuesFor(seeded.size(), 5)),
                FakeOpenMeteo.grid(valuesFor(seeded.size(), 0)));
        writer.store(provider.gridWeather(seeded, FROM, TO), SECOND_FETCHED_AT);

        // Act
        writer.store(provider.gridWeather(seeded, FROM, TO), FETCHED_AT);

        // Assert
        assertOneReadingPerPointAndStepThen(
                seeded,
                (p, s, point, step) -> {
                    assertThat(readingOf(point, step).weatherCode()).isEqualTo(p * 10 + s + 5);
                    assertThat(storedAtOf(point, step)).isEqualTo(SECOND_FETCHED_AT);
                });
    }

    @Test
    void upsert_olderStoredAtThanTheStoredOne_keepsTheStoredReadingAndReturnsZero() {
        // Arrange
        var point = points.findAllByOrderByIdAsc().get(0);
        upsert(point, STEP_1000, 3, FETCHED_AT);

        // Act
        int changed = upsert(point, STEP_1000, 61, FETCHED_AT.minusSeconds(5));

        // Assert
        assertThat(changed).isZero();
        assertThat(readingOf(point, STEP_1000).weatherCode()).isEqualTo(3);
        assertThat(storedAtOf(point, STEP_1000)).isEqualTo(FETCHED_AT);
    }

    @Test
    void upsert_equalStoredAt_replacesTheReadingAndReturnsOne() {
        // Arrange
        var point = points.findAllByOrderByIdAsc().get(0);
        upsert(point, STEP_1000, 3, FETCHED_AT);

        // Act
        int changed = upsert(point, STEP_1000, 61, FETCHED_AT);

        // Assert
        assertThat(changed).isEqualTo(1);
        assertThat(readingOf(point, STEP_1000).weatherCode()).isEqualTo(61);
    }

    @Test
    void upsert_newerStoredAt_replacesTheReadingAndReturnsOne() {
        // Arrange
        var point = points.findAllByOrderByIdAsc().get(0);
        upsert(point, STEP_1000, 3, FETCHED_AT);

        // Act
        int changed = upsert(point, STEP_1000, 61, FETCHED_AT.plusSeconds(5));

        // Assert
        assertThat(changed).isEqualTo(1);
        assertThat(storedAtOf(point, STEP_1000)).isEqualTo(FETCHED_AT.plusSeconds(5));
    }

    @Test
    void upsert_noRowForTheStepAndOlderStoredAtThanOtherRows_insertsIt() {
        // Arrange
        var point = points.findAllByOrderByIdAsc().get(0);
        upsert(point, STEP_1000, 3, FETCHED_AT);

        // Act
        int changed = upsert(point, STEP_1015, 61, FETCHED_AT.minusSeconds(60));

        // Assert
        assertThat(changed).isEqualTo(1);
        assertThat(readingCount()).isEqualTo(2);
        assertThat(distinctPointAndStepCount()).isEqualTo(2);
        assertThat(readingOf(point, STEP_1015).weatherCode()).isEqualTo(61);
    }

    @Test
    void findLatestStep_emptyTable_isEmpty() {
        // Act
        var latest = readings.findLatestStep(Instant.parse("2026-12-01T10:30:00Z"));

        // Assert
        assertThat(latest).isEmpty();
    }

    @Test
    void findLatestStep_stepsBeforeAndAtTheLimit_returnsTheLatestStepAsAnInstant() {
        // Arrange
        var point = points.findAllByOrderByIdAsc().get(0);
        upsert(point, STEP_1000, 3, FETCHED_AT);
        upsert(point, STEP_1015, 3, FETCHED_AT);
        upsert(point, Instant.parse("2026-12-01T10:30:00Z"), 3, FETCHED_AT);

        // Act
        var latest = readings.findLatestStep(Instant.parse("2026-12-01T10:30:00Z"));

        // Assert
        assertThat(latest).contains(Instant.parse("2026-12-01T10:30:00Z"));
    }

    @Test
    void findLatestStep_aStepAfterTheLimit_isIgnored() {
        // Arrange
        var point = points.findAllByOrderByIdAsc().get(0);
        upsert(point, STEP_1000, 3, FETCHED_AT);
        upsert(point, Instant.parse("2026-12-01T12:00:00Z"), 3, FETCHED_AT);

        // Act
        var latest = readings.findLatestStep(Instant.parse("2026-12-01T10:30:00Z"));

        // Assert
        assertThat(latest).contains(STEP_1000);
    }

    @Test
    void deleteStepsBefore_deletesOnlyTheStepsBeforeTheCutoffOfEveryPoint() {
        // Arrange
        var all = points.findAllByOrderByIdAsc();
        for (var point : List.of(all.get(0), all.get(1))) {
            upsert(point, STEP_1000, 3, FETCHED_AT);
            upsert(point, STEP_1015, 3, FETCHED_AT);
        }

        // Act
        int deleted = writer.deleteStepsBefore(STEP_1015);

        // Assert
        assertThat(deleted).isEqualTo(2);
        assertThat(readingCount()).isEqualTo(2);
        assertThat(readings.findLatestStep(STEP_1015)).contains(STEP_1015);
        assertThat(readings.findByPointIdAndStep(all.get(0).getId(), STEP_1000)).isEmpty();
    }

    // The queries the weather worker reads the grid with (#451, ADR-0028).
    @Nested
    @DisplayName("WeatherGridPointRepository.findNearestWithin")
    class FindNearestWithin {

        // Calle Larios: latitude and longitude are far apart, so a swap shows. It is within 6 km of
        // several points, and the nearest one, the 16th, is not the one with the lowest id.
        private static final double LARIOS_LATITUDE = 36.7213;
        private static final double LARIOS_LONGITUDE = -4.4214;
        private static final double REACH_METERS = 6000;

        @Test
        @DisplayName("returns the nearest of several points within reach")
        void findNearestWithin_severalPointsWithinReach_returnsTheNearest() {
            // Arrange
            var expected = points.findAllByOrderByIdAsc().get(15);

            // Act
            var nearest = points.findNearestWithin(LARIOS_LATITUDE, LARIOS_LONGITUDE, REACH_METERS);

            // Assert
            assertThat(nearest).contains(expected.getId());
        }

        @Test
        @DisplayName("returns the point when the position is just inside the given metres")
        void findNearestWithin_justInsideTheMeters_returnsThePoint() {
            // Arrange
            var first = points.findAllByOrderByIdAsc().get(0);
            var latitude = northOfByMeters(first, 5900);

            // Act
            var nearest = points.findNearestWithin(latitude, first.longitude(), REACH_METERS);

            // Assert
            assertThat(nearest).contains(first.getId());
        }

        @Test
        @DisplayName("is empty when the position is just beyond the given metres")
        void findNearestWithin_justBeyondTheMeters_isEmpty() {
            // Arrange
            var first = points.findAllByOrderByIdAsc().get(0);
            var latitude = northOfByMeters(first, 6100);

            // Act
            var nearest = points.findNearestWithin(latitude, first.longitude(), REACH_METERS);

            // Assert
            assertThat(nearest).isEmpty();
        }

        // A latitude due north of the point, at the metres asked; the test computes the real
        // distance with PostGIS, so it does not trust its own degrees-to-metres factor.
        private double northOfByMeters(WeatherGridPoint point, double meters) {
            var latitude = point.latitude() + meters / 111_195.0;
            var distance =
                    jdbc.queryForObject(
                            "SELECT ST_Distance(position,"
                                    + " ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography)"
                                    + " FROM weather_grid_point WHERE id = ?",
                            Double.class,
                            point.longitude(),
                            latitude,
                            point.getId());
            assertThat(distance).isCloseTo(meters, within(meters * 0.01));
            return latitude;
        }
    }

    @Nested
    @DisplayName("WeatherGridReadingRepository.findByPointIdAndStep")
    class FindByPointIdAndStep {

        @Test
        @DisplayName("finds the reading of the point at the step")
        void findByPointIdAndStep_storedReading_findsIt() {
            // Arrange
            var point = points.findAllByOrderByIdAsc().get(0);
            upsert(point, STEP_1000, 61, FETCHED_AT);

            // Act
            var reading = readings.findByPointIdAndStep(point.getId(), STEP_1000);

            // Assert
            assertThat(reading).isPresent();
            assertThat(reading.get().getWeatherCode()).isEqualTo(61);
            assertThat(reading.get().getStep()).isEqualTo(STEP_1000);
            assertThat(reading.get().getStoredAt()).isEqualTo(FETCHED_AT);
        }

        @Test
        @DisplayName("is empty for another step")
        void findByPointIdAndStep_anotherStep_isEmpty() {
            // Arrange
            var point = points.findAllByOrderByIdAsc().get(0);
            upsert(point, STEP_1000, 61, FETCHED_AT);

            // Act
            var reading = readings.findByPointIdAndStep(point.getId(), STEP_1015);

            // Assert
            assertThat(reading).isEmpty();
        }

        @Test
        @DisplayName("is empty for another point at the same step")
        void findByPointIdAndStep_anotherPoint_isEmpty() {
            // Arrange
            var all = points.findAllByOrderByIdAsc();
            upsert(all.get(0), STEP_1000, 61, FETCHED_AT);

            // Act
            var reading = readings.findByPointIdAndStep(all.get(1).getId(), STEP_1000);

            // Assert
            assertThat(reading).isEmpty();
        }
    }

    // upsert modifies, so it needs the transaction that store gives it in production.
    private int upsert(WeatherGridPoint point, Instant step, Integer code, Instant storedAt) {
        return transaction.execute(
                status -> readings.upsert(point.getId(), step, code, 1.0, 0.0, storedAt));
    }

    private void storeFirstRun(List<WeatherGridPoint> seeded) {
        writer.store(provider.gridWeather(seeded, FROM, TO), FETCHED_AT);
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

    @FunctionalInterface
    private interface PointStepCheck {
        void check(int pointIndex, int stepIndex, WeatherGridPoint point, Instant step);
    }

    private void assertOneReadingPerPointAndStepThen(
            List<WeatherGridPoint> seeded, PointStepCheck check) {
        assertThat(readingCount()).isEqualTo(seeded.size() * STEPS.size());
        for (int p = 0; p < seeded.size(); p++) {
            for (int s = 0; s < STEPS.size(); s++) {
                check.check(p, s, seeded.get(p), Instant.parse(STEPS.get(s) + ":00Z"));
            }
        }
    }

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
