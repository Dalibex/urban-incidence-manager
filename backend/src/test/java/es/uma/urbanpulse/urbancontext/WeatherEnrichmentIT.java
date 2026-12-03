package es.uma.urbanpulse.urbancontext;

import static org.assertj.core.api.Assertions.assertThat;

import es.uma.urbanpulse.TestReports;
import es.uma.urbanpulse.TestcontainersConfiguration;
import es.uma.urbanpulse.shared.security.TestTokens;
import es.uma.urbanpulse.urbancontext.FakeOpenMeteo.GridStep;
import es.uma.urbanpulse.urbancontext.repository.WeatherGridPointRepository;
import es.uma.urbanpulse.urbancontext.repository.WeatherGridReadingRepository;
import es.uma.urbanpulse.urbancontext.service.WeatherEnrichmentWorker;
import es.uma.urbanpulse.urbancontext.service.WeatherGridJob;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Acceptance criteria 2 to 5 of #451 against PostgreSQL: the worker enriches a context from the
 * stored grid readings and never calls Open-Meteo. The fake Open-Meteo ({@link FakeOpenMeteo})
 * answers only the grid job, so {@code OPEN_METEO.calls()} counts the requests of the job and a
 * worker that called it would show. The clock is a {@link SettableClock}: every instant of a test
 * is written in it, never read from the real time (except in the HTTP report, whose token needs a
 * current clock). Weather stays disabled in the test configuration, so each test runs {@code
 * WeatherGridJob.runOnce()} and {@code WeatherEnrichmentWorker.enrichPending()} itself.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestTokens.class, SettableClockConfiguration.class})
@DisplayName("WeatherEnrichmentWorker against PostgreSQL and the stored weather grid")
class WeatherEnrichmentIT {

    private static final String INCIDENTS = "/api/v1/incidents";

    // Calle Larios, Málaga: latitude and longitude are far apart, so a swap shows. The nearest of
    // the 20 grid points (V30) is the 16th, 36.720,-4.410, about 1 km away.
    private static final double LATITUDE = 36.7213;
    private static final double LONGITUDE = -4.4214;
    private static final int NEAREST_POINT_INDEX = 15;
    // South of the grid: 8 km from the nearest point, 36.675,-4.455.
    private static final double FAR_LATITUDE = 36.60;
    private static final double FAR_LONGITUDE = -4.45;

    // The default WEATHER_MAX_DELAY of ADR-0028.
    private static final Duration MAX_DELAY = Duration.ofHours(6);

    private static final Instant REPORTED_AT = Instant.parse("2026-12-01T10:03:00Z");
    private static final Instant STEP = Instant.parse("2026-12-01T10:00:00Z");
    private static final Instant NEXT_STEP = Instant.parse("2026-12-01T10:15:00Z");
    private static final Instant NOW = Instant.parse("2026-12-01T10:20:00Z");
    // When the grid run asked Open-Meteo for the first readings: before NOW.
    private static final Instant STORED_AT = Instant.parse("2026-12-01T10:16:30Z");

    // A reading no context may take: a worker that picks another point shows it.
    private static final int DECOY_CODE = 95;

    private static final FakeOpenMeteo OPEN_METEO = FakeOpenMeteo.start();

    @DynamicPropertySource
    static void pointToTheFakeOpenMeteo(DynamicPropertyRegistry registry) {
        registry.add("urbanpulse.weather.open-meteo-base-url", () -> OPEN_METEO.baseUrl());
        registry.add("urbanpulse.weather.max-delay", MAX_DELAY::toString);
    }

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TransactionTemplate transaction;
    @Autowired private TestTokens tokens;
    @Autowired private WeatherEnrichmentWorker worker;
    @Autowired private WeatherGridJob job;
    @Autowired private WeatherGridPointRepository points;
    @Autowired private WeatherGridReadingRepository readings;
    @Autowired private SettableClock clock;
    @Autowired private MeterRegistry meters;

    private final List<UUID> createdIncidents = new ArrayList<>();
    private UUID citizen;

    @BeforeEach
    void startClean() {
        OPEN_METEO.reset();
        clock.set(NOW);
        jdbc.update("DELETE FROM weather_grid_reading");
        citizen = WeatherTestRows.insertCitizen(jdbc);
    }

    @AfterEach
    void deleteTheRowsOfTheTest() {
        jdbc.update("DELETE FROM weather_grid_reading");
        createdIncidents.forEach(incident -> WeatherTestRows.deleteIncident(jdbc, incident));
        WeatherTestRows.deleteCitizen(jdbc, citizen);
    }

    @AfterAll
    static void stopTheFakeOpenMeteo() {
        OPEN_METEO.close();
    }

    @Test
    @DisplayName(
            "a pending incident gets the reading of its nearest point at the step of its report")
    void enrichPending_readingStored_completesWithTheNearestPointAtTheStep() {
        // Arrange
        UUID incident = pendingIncident(REPORTED_AT);
        storeStep(STEP, 61, 12.5, 0.4, STORED_AT);
        // The step after the report holds another value: the step of the report must be taken.
        storeStep(NEXT_STEP, 0, 1.0, 0.0, STORED_AT);
        double completeBefore = completeContexts();
        long delaysBefore = delaysRecorded();

        // Act
        worker.enrichPending();

        // Assert
        assertThat(context(incident))
                .containsEntry("status", "COMPLETE")
                .containsEntry("weather", "RAINY");
        // The metrics are recorded once the result is stored (ADR-0018, Observability).
        assertThat(completeContexts() - completeBefore).isEqualTo(1);
        assertThat(delaysRecorded() - delaysBefore).isEqualTo(1);
    }

    // Criterion 2, second half: the context is a copy of the reading at the moment it completed.
    @Test
    @DisplayName(
            "a later grid run that replaces the step changes neither the context nor its observations")
    void enrichPending_gridRunReplacesTheStepAfterCompleting_contextAndObservationsStay() {
        // Arrange
        UUID incident = pendingIncident(REPORTED_AT);
        storeStep(STEP, 61, 12.5, 0.4, STORED_AT);
        worker.enrichPending();
        Map<String, Object> contextBefore = context(incident);
        List<Map<String, Object>> observationsBefore = observations(incident);
        // A later run asks the window again from the last stored step and replaces it: now 0.
        clock.set(Instant.parse("2026-12-01T10:50:00Z"));
        OPEN_METEO.answerNext(
                answerWindow(STEP, Instant.parse("2026-12-01T10:45:00Z"), 0, 1.0, 0.0));
        job.runOnce();

        // Act
        worker.enrichPending();

        // Assert
        assertThat(storedCodeOfTheNearestPoint(STEP)).isZero();
        assertThat(context(incident)).isEqualTo(contextBefore);
        assertThat(observations(incident)).containsExactlyInAnyOrderElementsOf(observationsBefore);
    }

    // Criterion 3, second half.
    @Test
    @DisplayName("during an outage of the grid run the context stays PENDING")
    void enrichPending_gridRunFailed_contextStaysPending() {
        // Arrange
        UUID incident = pendingIncident(REPORTED_AT);
        OPEN_METEO.answerNext(FakeOpenMeteo.httpStatus(503));
        job.runOnce();

        // Act
        worker.enrichPending();

        // Assert
        assertThat(context(incident))
                .containsEntry("status", "PENDING")
                .containsEntry("weather", null);
        assertThat(observations(incident)).isEmpty();
        assertThat(OPEN_METEO.calls()).isEqualTo(1);
    }

    @Test
    @DisplayName("after the first grid run that gets an answer, the next worker run completes it")
    void enrichPending_firstGridRunAfterAnOutage_completesTheContext() {
        // Arrange
        UUID incident = pendingIncident(REPORTED_AT);
        OPEN_METEO.answerNext(FakeOpenMeteo.httpStatus(503));
        job.runOnce();
        worker.enrichPending();
        // Nothing is stored, so the run makes up the whole max delay: 04:15 to 10:15.
        OPEN_METEO.answerNext(
                answerWindow(Instant.parse("2026-12-01T04:15:00Z"), NEXT_STEP, 61, 12.5, 0.4));
        job.runOnce();

        // Act
        worker.enrichPending();

        // Assert
        assertThat(context(incident))
                .containsEntry("status", "COMPLETE")
                .containsEntry("weather", "RAINY");
        assertThat(OPEN_METEO.calls()).isEqualTo(2);
    }

    // Criterion 4.
    @Test
    @DisplayName(
            "a context with no reading after WEATHER_MAX_DELAY ends UNAVAILABLE, with no request")
    void enrichPending_noReadingAfterTheMaximumDelay_endsUnavailable() {
        // Arrange
        UUID incident = pendingIncident(REPORTED_AT);
        clock.set(REPORTED_AT.plus(MAX_DELAY).plusSeconds(60));

        // Act
        worker.enrichPending();

        // Assert
        assertThat(context(incident))
                .containsEntry("status", "UNAVAILABLE")
                .containsEntry("weather", null)
                .containsEntry("captured_at", null);
        assertThat(observations(incident)).isEmpty();
        assertThat(OPEN_METEO.calls()).isZero();
    }

    @Test
    @DisplayName("a report just under WEATHER_MAX_DELAY is still enriched")
    void enrichPending_reportJustUnderTheMaximumDelay_isStillEnriched() {
        // Arrange
        UUID incident = pendingIncident(REPORTED_AT);
        storeStep(STEP, 61, 12.5, 0.4, STORED_AT);
        clock.set(REPORTED_AT.plus(MAX_DELAY).minusSeconds(60));

        // Act
        worker.enrichPending();

        // Assert
        assertThat(context(incident)).containsEntry("status", "COMPLETE");
    }

    @Test
    @DisplayName(
            "an incident more than 6 km from every point ends UNAVAILABLE at once, with no request")
    void enrichPending_incidentFarFromEveryPoint_endsUnavailableAtOnce() {
        // Arrange
        UUID incident = pendingIncident(REPORTED_AT, FAR_LATITUDE, FAR_LONGITUDE);
        // Every point has the reading of the step: the distance alone ends the context.
        storeStep(STEP, 61, 12.5, 0.4, STORED_AT);

        // Act
        worker.enrichPending();

        // Assert
        assertUnavailableWithNothingStored(incident);
        assertThat(OPEN_METEO.calls()).isZero();
    }

    @Test
    @DisplayName("a weather code outside the mapping table ends UNAVAILABLE, with no request")
    void enrichPending_codeOutsideTheTable_endsUnavailable() {
        // Arrange
        UUID incident = pendingIncident(REPORTED_AT);
        storeStep(STEP, 4, 12.5, 0.4, STORED_AT);

        // Act
        worker.enrichPending();

        // Assert
        assertUnavailableWithNothingStored(incident);
        assertThat(OPEN_METEO.calls()).isZero();
    }

    // Criterion 5.
    @Test
    @DisplayName("creating an incident sends no request to Open-Meteo")
    void report_createsAnIncident_sendsNoRequestToOpenMeteo() throws Exception {
        // Arrange
        // The token of the citizen is issued and checked with this clock: it must be current.
        clock.set(Instant.now());

        // Act
        UUID incident = report();

        // Assert
        assertThat(OPEN_METEO.calls()).isZero();
        assertThat(context(incident)).containsEntry("status", "PENDING");
    }

    @Test
    @DisplayName("a worker run that completes a context sends no request to Open-Meteo")
    void enrichPending_completingAContext_sendsNoRequestToOpenMeteo() {
        // Arrange
        pendingIncident(REPORTED_AT);
        storeStep(STEP, 61, 12.5, 0.4, STORED_AT);

        // Act
        worker.enrichPending();

        // Assert
        assertThat(OPEN_METEO.calls()).isZero();
    }

    // F2, option C: a null code is not an answer yet on the newest step, and never on an old one.
    @Test
    @DisplayName("a null code on the newest stored step leaves the context PENDING")
    void enrichPending_nullCodeOnTheNewestStep_staysPending() {
        // Arrange
        UUID incident = pendingIncident(REPORTED_AT);
        storeStep(STEP, null, 5.0, 0.0, STORED_AT);

        // Act
        worker.enrichPending();

        // Assert
        assertThat(context(incident))
                .containsEntry("status", "PENDING")
                .containsEntry("weather", null);
        assertThat(observations(incident)).isEmpty();
    }

    @Test
    @DisplayName(
            "the same step refreshed with a code by a later grid run completes at the next worker run")
    void enrichPending_nullCodeRefreshedByAGridRun_completes() {
        // Arrange
        UUID incident = pendingIncident(REPORTED_AT);
        storeStep(STEP, null, 5.0, 0.0, Instant.parse("2026-12-01T10:10:00Z"));
        worker.enrichPending();
        // The run at 10:20 asks again from the last stored step, 10:00, and gets a code.
        OPEN_METEO.answerNext(answerWindow(STEP, NEXT_STEP, 61, 12.5, 0.4));
        job.runOnce();

        // Act
        worker.enrichPending();

        // Assert
        assertThat(context(incident))
                .containsEntry("status", "COMPLETE")
                .containsEntry("weather", "RAINY");
    }

    @Test
    @DisplayName("a null code on an older step, with a newer step stored, ends UNAVAILABLE")
    void enrichPending_nullCodeOnAnOlderStep_endsUnavailable() {
        // Arrange
        UUID incident = pendingIncident(REPORTED_AT);
        storeStep(STEP, null, 5.0, 0.0, STORED_AT);
        storeStep(NEXT_STEP, 61, 12.5, 0.4, STORED_AT);

        // Act
        worker.enrichPending();

        // Assert
        assertUnavailableWithNothingStored(incident);
    }

    // Provenance (ADR-0018, ADR-0028): the step it stands for, when the grid run asked, when the
    // worker stored it.
    @Test
    @DisplayName(
            "observation_instant is the step, ingestion_date the reading's stored_at, captured_at the worker's clock")
    void enrichPending_completed_keepsTheProvenanceOfEachRawValue() {
        // Arrange
        UUID incident = pendingIncident(REPORTED_AT);
        storeStep(STEP, 61, 12.5, 0.4, STORED_AT);
        Instant workerClock = Instant.parse("2026-12-01T10:21:07Z");
        clock.set(workerClock);

        // Act
        worker.enrichPending();

        // Assert
        assertThat(instant(context(incident).get("captured_at"))).isEqualTo(workerClock);
        Map<String, Map<String, Object>> byType =
                observations(incident).stream()
                        .collect(
                                Collectors.toMap(
                                        row -> (String) row.get("measurement_type"), row -> row));
        assertThat(byType).containsOnlyKeys("WEATHER_CODE", "WIND_SPEED", "PRECIPITATION");
        assertThat(byType.get("WEATHER_CODE"))
                .containsEntry("value", "61")
                .containsEntry("unit", "WMO");
        assertThat(byType.get("WIND_SPEED"))
                .containsEntry("value", "12.5")
                .containsEntry("unit", "km/h");
        assertThat(byType.get("PRECIPITATION"))
                .containsEntry("value", "0.4")
                .containsEntry("unit", "mm");
        assertThat(byType.values())
                .allSatisfy(
                        row -> {
                            assertThat(row)
                                    .containsEntry("source", "Open-Meteo")
                                    .containsEntry("status", "VALID")
                                    .containsEntry("quality", null)
                                    .containsEntry("expiration_date", null);
                            assertThat(instant(row.get("observation_instant"))).isEqualTo(STEP);
                            assertThat(instant(row.get("ingestion_date"))).isEqualTo(STORED_AT);
                        });
    }

    static Stream<Arguments> aValueTheGridDidNotSend() {
        return Stream.of(
                Arguments.of(null, 0.4, List.of("WEATHER_CODE", "PRECIPITATION")),
                Arguments.of(12.5, null, List.of("WEATHER_CODE", "WIND_SPEED")));
    }

    @ParameterizedTest(name = "wind {0}, precipitation {1} -> stores {2}")
    @MethodSource("aValueTheGridDidNotSend")
    @DisplayName("a null wind or precipitation is not stored, never as zero")
    void enrichPending_nullWindOrPrecipitation_isNotStored(
            Double wind, Double precipitation, List<String> storedTypes) {
        // Arrange
        UUID incident = pendingIncident(REPORTED_AT);
        storeStep(STEP, 3, wind, precipitation, STORED_AT);

        // Act
        worker.enrichPending();

        // Assert
        assertThat(context(incident)).containsEntry("weather", "CLOUDY");
        assertThat(observations(incident))
                .extracting(row -> row.get("measurement_type"))
                .containsExactlyInAnyOrderElementsOf(storedTypes);
    }

    // Kept from #309.
    @Test
    @DisplayName("a clear sky with wind of 40 km/h or more is stored as WINDY")
    void enrichPending_clearSkyWithStrongWind_isStoredAsWindy() {
        // Arrange
        UUID incident = pendingIncident(REPORTED_AT);
        storeStep(STEP, 0, 45.0, 0.0, STORED_AT);

        // Act
        worker.enrichPending();

        // Assert
        assertThat(context(incident))
                .containsEntry("status", "COMPLETE")
                .containsEntry("weather", "WINDY");
    }

    @Test
    @DisplayName("pending rows already in the database are enriched once")
    void enrichPending_twoRuns_enrichesEachPendingRowOnce() {
        // Arrange
        UUID first = pendingIncident(REPORTED_AT);
        UUID second = pendingIncident(REPORTED_AT.plusSeconds(120));
        storeStep(STEP, 61, 12.5, 0.4, STORED_AT);
        double completeBefore = completeContexts();
        worker.enrichPending();

        // Act
        worker.enrichPending();

        // Assert
        assertThat(completeContexts() - completeBefore).isEqualTo(2);
        for (UUID incident : List.of(first, second)) {
            assertThat(context(incident)).containsEntry("status", "COMPLETE");
            assertThat(observations(incident)).hasSize(3);
        }
        assertThat(OPEN_METEO.calls()).isZero();
    }

    /**
     * Stores the reading of every point at a step as a grid run left it: the nearest point of the
     * incident with the given values, every other with a decoy.
     */
    private void storeStep(
            Instant step, Integer code, Double wind, Double precipitation, Instant storedAt) {
        var allPoints = points.findAllByOrderByIdAsc();
        transaction.executeWithoutResult(
                status -> {
                    for (int p = 0; p < allPoints.size(); p++) {
                        long pointId = allPoints.get(p).getId();
                        if (p == NEAREST_POINT_INDEX) {
                            readings.upsert(pointId, step, code, wind, precipitation, storedAt);
                        } else {
                            readings.upsert(pointId, step, DECOY_CODE, 1.0, 0.0, storedAt);
                        }
                    }
                });
    }

    /**
     * The answer of Open-Meteo for the steps from {@code from} to {@code to}, in the same shape.
     */
    private FakeOpenMeteo.Answer answerWindow(
            Instant from, Instant to, int code, double wind, double precipitation) {
        var perPoint = new ArrayList<List<GridStep>>();
        for (int p = 0; p < points.findAllByOrderByIdAsc().size(); p++) {
            var steps = new ArrayList<GridStep>();
            for (Instant step = from; !step.isAfter(to); step = step.plus(Duration.ofMinutes(15))) {
                steps.add(
                        p == NEAREST_POINT_INDEX
                                ? new GridStep(
                                        WeatherTestRows.STEP_FORMAT.format(step),
                                        code,
                                        wind,
                                        precipitation)
                                : new GridStep(
                                        WeatherTestRows.STEP_FORMAT.format(step),
                                        DECOY_CODE,
                                        1.0,
                                        0.0));
            }
            perPoint.add(steps);
        }
        return FakeOpenMeteo.grid(perPoint);
    }

    private Integer storedCodeOfTheNearestPoint(Instant step) {
        return jdbc.queryForObject(
                "SELECT weather_code FROM weather_grid_reading WHERE grid_point_id = ? AND step = ?",
                Integer.class,
                points.findAllByOrderByIdAsc().get(NEAREST_POINT_INDEX).getId(),
                OffsetDateTime.ofInstant(step, ZoneOffset.UTC));
    }

    /** Contexts the worker ended as {@code COMPLETE}, from its metric (ADR-0018). */
    private double completeContexts() {
        Counter complete =
                meters.find("urbanpulse.weather.contexts").tag("status", "COMPLETE").counter();
        return complete == null ? 0 : complete.count();
    }

    /** Delays between a report and its weather recorded by the worker, from its metric. */
    private long delaysRecorded() {
        Timer delay = meters.find("urbanpulse.weather.delay").timer();
        return delay == null ? 0 : delay.count();
    }

    /** Reports an incident through the API as the citizen, and returns its id. */
    private UUID report() throws Exception {
        UUID incident = WeatherTestRows.report(mvc, tokens, citizen, LATITUDE, LONGITUDE);
        createdIncidents.add(incident);
        return incident;
    }

    private UUID pendingIncident(Instant reportedAt) {
        return pendingIncident(reportedAt, LATITUDE, LONGITUDE);
    }

    /** An incident as a report leaves it, with its {@code PENDING} context, reported at a time. */
    private UUID pendingIncident(Instant reportedAt, double latitude, double longitude) {
        UUID incident =
                jdbc.queryForObject(
                        "INSERT INTO incident (reporter_id, title, description, status,"
                                + " reported_at, updated_at) VALUES"
                                + " ((SELECT id FROM users WHERE public_id = ?), 'Broken streetlight',"
                                + " 'The lamp is off.', 'REPORTED', ?, ?) RETURNING public_id",
                        UUID.class,
                        citizen,
                        Timestamp.from(reportedAt),
                        Timestamp.from(reportedAt));
        createdIncidents.add(incident);
        jdbc.update(
                "INSERT INTO location (incident_id, coordinates) VALUES"
                        + " ((SELECT id FROM incident WHERE public_id = ?),"
                        + " ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography)",
                incident,
                longitude,
                latitude);
        TestReports.openTheIncidentsWithoutOne(jdbc);
        jdbc.update(
                "INSERT INTO urban_context (incident_id, status) VALUES"
                        + " ((SELECT id FROM incident WHERE public_id = ?), 'PENDING')",
                incident);
        return incident;
    }

    private void assertUnavailableWithNothingStored(UUID incident) {
        assertThat(context(incident))
                .containsEntry("status", "UNAVAILABLE")
                .containsEntry("weather", null);
        assertThat(observations(incident)).isEmpty();
    }

    private Map<String, Object> context(UUID incident) {
        return jdbc.queryForMap(
                "SELECT status, weather, captured_at FROM urban_context WHERE incident_id = (SELECT id FROM incident WHERE public_id = ?)",
                incident);
    }

    private List<Map<String, Object>> observations(UUID incident) {
        return jdbc.queryForList(
                "SELECT o.source, o.measurement_type, o.value, o.unit, o.quality,"
                        + " o.observation_instant, o.ingestion_date, o.expiration_date, o.status"
                        + " FROM external_observation o"
                        + " JOIN urban_context c ON c.id = o.urban_context_id"
                        + " WHERE c.incident_id = (SELECT id FROM incident WHERE public_id = ?)",
                incident);
    }

    private static Instant instant(Object timestamp) {
        if (timestamp instanceof OffsetDateTime offset) {
            return offset.toInstant();
        }
        return ((Timestamp) timestamp).toInstant();
    }
}
