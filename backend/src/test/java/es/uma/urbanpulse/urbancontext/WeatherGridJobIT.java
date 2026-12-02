package es.uma.urbanpulse.urbancontext;

import static org.assertj.core.api.Assertions.assertThat;

import es.uma.urbanpulse.TestcontainersConfiguration;
import es.uma.urbanpulse.urbancontext.FakeOpenMeteo.GridStep;
import es.uma.urbanpulse.urbancontext.entity.WeatherGridPoint;
import es.uma.urbanpulse.urbancontext.repository.WeatherGridPointRepository;
import es.uma.urbanpulse.urbancontext.service.WeatherEnrichmentProperties;
import es.uma.urbanpulse.urbancontext.service.WeatherGridJob;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * Criterion 3 of #451 against PostgreSQL and a fake Open-Meteo ({@link FakeOpenMeteo}): the job
 * asks the steps it has not stored, one request per run, and stores them whole or not at all. The
 * clock is a {@link SettableClock}, so the window of each run is exact. Weather stays disabled in
 * the test configuration, so each test calls {@code runOnce()} itself.
 */
@SpringBootTest
@ExtendWith(OutputCaptureExtension.class)
@Import({TestcontainersConfiguration.class, WeatherGridJobIT.Clocks.class})
@DisplayName("WeatherGridJob against PostgreSQL and a fake Open-Meteo")
class WeatherGridJobIT {

    private static final Instant NOW = Instant.parse("2026-12-01T10:37:12Z");
    private static final Instant LAST_STORED = Instant.parse("2026-12-01T10:00:00Z");
    private static final Instant BEFORE_THE_RUNS = Instant.parse("2026-12-01T09:50:00Z");
    private static final DateTimeFormatter STEP_FORMAT =
            DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm").withZone(ZoneOffset.UTC);

    private static final FakeOpenMeteo OPEN_METEO = FakeOpenMeteo.start();

    @DynamicPropertySource
    static void pointToTheFakeOpenMeteo(DynamicPropertyRegistry registry) {
        registry.add("urbanpulse.weather.open-meteo-base-url", () -> OPEN_METEO.baseUrl());
    }

    @TestConfiguration
    static class Clocks {
        @Bean
        @Primary
        SettableClock settableClock() {
            return new SettableClock();
        }
    }

    @Autowired private JdbcTemplate jdbc;
    @Autowired private WeatherGridJob job;
    @Autowired private WeatherGridPointRepository pointRepository;
    @Autowired private WeatherEnrichmentProperties properties;
    @Autowired private SettableClock clock;

    @BeforeEach
    void startClean() {
        OPEN_METEO.reset();
        clock.set(NOW);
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

    @Test
    @DisplayName("an outage of three runs sends one request per run and stores nothing")
    void runOnce_outageOfThreeRuns_oneRequestEachAndNothingStored() {
        // Arrange
        OPEN_METEO.answerNext(
                FakeOpenMeteo.httpStatus(503),
                FakeOpenMeteo.httpStatus(503),
                FakeOpenMeteo.httpStatus(503));
        var requestsAndReadingsPerRun = new ArrayList<List<Integer>>();

        // Act
        for (int run = 0; run < 3; run++) {
            job.runOnce();
            requestsAndReadingsPerRun.add(List.of(OPEN_METEO.calls(), readingCount()));
            clock.advance(Duration.ofMinutes(30));
        }

        // Assert
        assertThat(requestsAndReadingsPerRun)
                .containsExactly(List.of(1, 0), List.of(2, 0), List.of(3, 0));
    }

    @Test
    @DisplayName("the first run after an outage with nothing stored asks the whole max delay")
    void runOnce_nothingStoredAfterTheOutage_makesUpTheWholeMaxDelay() {
        // Arrange
        clock.set(NOW.plus(Duration.ofMinutes(90)));
        var from = quarterFloor(clock.instant().minus(properties.maxDelay()));
        var to = quarterFloor(clock.instant());
        OPEN_METEO.answerNext(answerCovering(from, to));

        // Act
        job.runOnce();

        // Assert
        assertThat(OPEN_METEO.calls()).isEqualTo(1);
        assertThat(lastQuery())
                .contains("start_minutely_15=" + STEP_FORMAT.format(from))
                .contains("end_minutely_15=" + STEP_FORMAT.format(to));
        assertThat(storedStepsOfEveryPoint()).containsExactlyElementsOf(stepsBetween(from, to));
        assertThat(readingCount()).isEqualTo(20 * stepsBetween(from, to).size());
    }

    @Test
    @DisplayName("after stored data, asks from the last stored step and stores every step since")
    void runOnce_dataStoredUpToTen_makesUpFromTheLastStoredStep() {
        // Arrange
        seedReadings(Instant.parse("2026-12-01T09:45:00Z"), LAST_STORED);
        clock.set(Instant.parse("2026-12-01T10:40:00Z"));
        OPEN_METEO.answerNext(answerCovering(LAST_STORED, Instant.parse("2026-12-01T10:30:00Z")));

        // Act
        job.runOnce();

        // Assert
        assertThat(lastQuery())
                .contains("start_minutely_15=2026-12-01T10:00")
                .contains("end_minutely_15=2026-12-01T10:30");
        assertThat(storedStepsOfEveryPoint())
                .containsExactly(
                        Instant.parse("2026-12-01T09:45:00Z"),
                        LAST_STORED,
                        Instant.parse("2026-12-01T10:15:00Z"),
                        Instant.parse("2026-12-01T10:30:00Z"));
        assertThat(readingCount()).isEqualTo(20 * 4);
        assertThat(distinctPointAndStepCount()).isEqualTo(20 * 4);
    }

    @Test
    @DisplayName("a run that stores nothing leaves the gap and the next run makes it up")
    void runOnce_firstRunDoesNotCoverTheWindow_nextRunMakesUpFromTheLastStoredStep() {
        // Arrange
        // The answer misses the last step: the job refuses it, as a run that stored nothing before
        // a restart. The rollback of a failing store is pinned by WeatherGridIT.
        seedReadings(LAST_STORED);
        clock.set(Instant.parse("2026-12-01T10:40:00Z"));
        OPEN_METEO.answerNext(answerCovering(LAST_STORED, Instant.parse("2026-12-01T10:15:00Z")));
        job.runOnce();
        var storedAfterTheFirstRun = readingCount();
        clock.set(Instant.parse("2026-12-01T10:55:00Z"));
        OPEN_METEO.answerNext(answerCovering(LAST_STORED, Instant.parse("2026-12-01T10:45:00Z")));

        // Act
        job.runOnce();

        // Assert
        assertThat(storedAfterTheFirstRun).isEqualTo(20);
        assertThat(lastQuery())
                .contains("start_minutely_15=2026-12-01T10:00")
                .contains("end_minutely_15=2026-12-01T10:45");
        assertThat(storedStepsOfEveryPoint())
                .containsExactlyElementsOf(
                        stepsBetween(LAST_STORED, Instant.parse("2026-12-01T10:45:00Z")));
        assertThat(readingCount()).isEqualTo(20 * 4);
    }

    @Test
    @DisplayName("two runs at the same instant leave one reading per point and step")
    void runOnce_twoRunsAtOnce_oneReadingPerPointAndStep() throws Exception {
        // Arrange
        var from = quarterFloor(NOW.minus(properties.maxDelay()));
        var to = quarterFloor(NOW);
        OPEN_METEO.answerEveryCall(answerCovering(from, to));
        OPEN_METEO.holdAnswersUntil(2);
        var threads = Executors.newFixedThreadPool(2);

        // Act
        try {
            var first = CompletableFuture.runAsync(job::runOnce, threads);
            var second = CompletableFuture.runAsync(job::runOnce, threads);
            first.get(30, TimeUnit.SECONDS);
            second.get(30, TimeUnit.SECONDS);
        } finally {
            shutDown(threads);
        }

        // Assert
        var expected = 20 * stepsBetween(from, to).size();
        assertThat(OPEN_METEO.calls()).isEqualTo(2);
        assertThat(readingCount()).isEqualTo(expected);
        assertThat(distinctPointAndStepCount()).isEqualTo(expected);
    }

    @Test
    @DisplayName("a run deletes the readings no pending context can need and keeps the rest")
    void runOnce_readingsOlderThanTheMaxDelay_areDeletedAndTheRestKept() {
        // Arrange
        var oldest = quarterFloor(NOW.minus(properties.maxDelay()));
        var tooOld = oldest.minus(Duration.ofMinutes(30));
        var halfAStepBeforeTheOldest = oldest.minus(Duration.ofMinutes(15));
        seedReadings(tooOld, halfAStepBeforeTheOldest, oldest);
        OPEN_METEO.answerNext(FakeOpenMeteo.httpStatus(503));

        // Act
        job.runOnce();

        // Assert
        assertThat(storedStepsOfEveryPoint()).containsExactly(halfAStepBeforeTheOldest, oldest);
        assertThat(readingCount()).isEqualTo(20 * 2);
    }

    static Stream<Arguments> sourceFailures() {
        return Stream.of(
                Arguments.of("503", FakeOpenMeteo.httpStatus(503)),
                Arguments.of("429", FakeOpenMeteo.httpStatus(429)),
                Arguments.of("400", FakeOpenMeteo.httpStatus(400)),
                Arguments.of("an unreadable body", FakeOpenMeteo.body("this is not JSON")));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("sourceFailures")
    @DisplayName("a failing Open-Meteo stores nothing and the log never shows its address")
    void runOnce_sourceFails_storesNothingAndNeverLogsTheAddress(
            String failure, FakeOpenMeteo.Answer answer, CapturedOutput output) {
        // Arrange
        OPEN_METEO.answerNext(answer);

        // Act
        job.runOnce();

        // Assert
        assertThat(OPEN_METEO.calls()).isEqualTo(1);
        assertThat(readingCount()).isZero();
        assertThat(output.getAll())
                .contains("WARN")
                .contains("WeatherGridJob")
                .doesNotContain(OPEN_METEO.baseUrl().getAuthority());
    }

    private static void shutDown(ExecutorService threads) throws InterruptedException {
        threads.shutdown();
        threads.awaitTermination(5, TimeUnit.SECONDS);
    }

    private static Instant quarterFloor(Instant instant) {
        return Instant.ofEpochSecond(instant.getEpochSecond() / 900 * 900);
    }

    private static List<Instant> stepsBetween(Instant from, Instant to) {
        var steps = new ArrayList<Instant>();
        for (Instant step = from; !step.isAfter(to); step = step.plus(Duration.ofMinutes(15))) {
            steps.add(step);
        }
        return steps;
    }

    // Every one of the 20 points answers each step from..to, as Open-Meteo does.
    private FakeOpenMeteo.Answer answerCovering(Instant from, Instant to) {
        var perPoint = new ArrayList<List<GridStep>>();
        for (WeatherGridPoint point : pointRepository.findAllByOrderByIdAsc()) {
            perPoint.add(
                    stepsBetween(from, to).stream()
                            .map(step -> new GridStep(STEP_FORMAT.format(step), 3, 4.0, 0.1))
                            .toList());
        }
        return FakeOpenMeteo.grid(perPoint);
    }

    // One reading per point and step, as an earlier run stored them.
    private void seedReadings(Instant... steps) {
        for (WeatherGridPoint point : pointRepository.findAllByOrderByIdAsc()) {
            for (Instant step : steps) {
                jdbc.update(
                        "INSERT INTO weather_grid_reading (grid_point_id, step, weather_code,"
                                + " wind_speed_kmh, precipitation_mm, stored_at)"
                                + " VALUES (?, ?, 3, 4.0, 0.1, ?)",
                        point.getId(),
                        OffsetDateTime.ofInstant(step, ZoneOffset.UTC),
                        OffsetDateTime.ofInstant(BEFORE_THE_RUNS, ZoneOffset.UTC));
            }
        }
    }

    private String lastQuery() {
        var queries = OPEN_METEO.queries();
        return URLDecoder.decode(queries.get(queries.size() - 1), StandardCharsets.UTF_8);
    }

    private List<Instant> storedStepsOfEveryPoint() {
        return jdbc
                .queryForList(
                        "SELECT DISTINCT step FROM weather_grid_reading ORDER BY step",
                        OffsetDateTime.class)
                .stream()
                .map(OffsetDateTime::toInstant)
                .toList();
    }

    private int readingCount() {
        return jdbc.queryForObject("SELECT count(*) FROM weather_grid_reading", Integer.class);
    }

    private int distinctPointAndStepCount() {
        return jdbc.queryForObject(
                "SELECT count(DISTINCT (grid_point_id, step)) FROM weather_grid_reading",
                Integer.class);
    }
}
