package es.uma.urbanpulse.urbancontext;

import static org.assertj.core.api.Assertions.assertThat;

import es.uma.urbanpulse.TestReports;
import es.uma.urbanpulse.TestcontainersConfiguration;
import es.uma.urbanpulse.urbancontext.service.WeatherEnrichmentWorker;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.UUID;
import java.util.concurrent.BrokenBarrierException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * T14 of #309 for #307, adapted to ADR-0028: two worker runs at once take the same {@code PENDING}
 * context and both read its grid reading, but only one writes it. The worker calls nothing, so the
 * readings are seeded in the database.
 */
@SpringBootTest
@Import({TestcontainersConfiguration.class, WeatherEnrichmentConcurrencyIT.Clocks.class})
class WeatherEnrichmentConcurrencyIT {

    private static final Duration BARRIER_TIMEOUT = Duration.ofSeconds(5);

    /**
     * The system clock, except that the second {@code instant()} of a counted thread waits for the
     * other run. In {@code enrichPending} the first call is the start of the run and the second is
     * {@code capturedAt}, read just before {@code writer.complete}: both runs have read the pending
     * context and its reading by then, so they cannot avoid the race. If the other run never
     * arrives, the wait times out and the run fails: the test never passes without the race.
     */
    static final class BarrierClock extends Clock {

        private final Clock delegate = Clock.systemUTC();
        private final CyclicBarrier barrier = new CyclicBarrier(2);
        private final ThreadLocal<Integer> calls = new ThreadLocal<>();

        /** Starts counting the calls of the current thread. */
        void startCounting() {
            calls.set(0);
        }

        void stopCounting() {
            calls.remove();
        }

        @Override
        public Instant instant() {
            Integer previous = calls.get();
            if (previous != null) {
                calls.set(previous + 1);
                if (previous + 1 == 2) {
                    awaitTheOtherRun();
                }
            }
            return delegate.instant();
        }

        private void awaitTheOtherRun() {
            try {
                barrier.await(BARRIER_TIMEOUT.toSeconds(), TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException("Interrupted while waiting for the other run", e);
            } catch (BrokenBarrierException | TimeoutException e) {
                throw new IllegalStateException("The other run did not reach the barrier", e);
            }
        }

        @Override
        public ZoneId getZone() {
            return delegate.getZone();
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return delegate.withZone(zone);
        }
    }

    @TestConfiguration
    static class Clocks {

        @Bean
        @Primary
        BarrierClock barrierClock() {
            return new BarrierClock();
        }
    }

    @Autowired private BarrierClock clock;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private WeatherEnrichmentWorker worker;
    @Autowired private MeterRegistry meters;

    private UUID citizen;
    private UUID incident;
    private Long seededPoint;
    private Instant seededStep;

    @BeforeEach
    void startClean() {
        citizen = WeatherTestRows.insertCitizen(jdbc);
    }

    @AfterEach
    void deleteTheRowsOfTheTest() {
        if (incident != null) {
            if (seededStep != null) {
                jdbc.update(
                        "DELETE FROM weather_grid_reading WHERE grid_point_id = ? AND step = ?",
                        seededPoint,
                        Timestamp.from(seededStep));
            }
            WeatherTestRows.deleteIncident(jdbc, incident);
        }
        jdbc.update("DELETE FROM users WHERE public_id = ?", citizen);
    }

    // T14: two runs at once can take the same pending incident and both read its grid reading, but
    // only one writes it: one context and one set of observations, and one COMPLETE counted.
    @Test
    void twoRunsAtOnceStoreOneContextAndOneSetOfObservations() {
        incident = pendingIncident();
        seedTheReadingOfTheIncident();
        double completeBefore = completeContexts();

        CompletableFuture.allOf(
                        CompletableFuture.runAsync(this::enrichPendingAtTheBarrier),
                        CompletableFuture.runAsync(this::enrichPendingAtTheBarrier))
                .join();

        assertThat(
                        jdbc.queryForObject(
                                "SELECT count(*) FROM urban_context WHERE incident_id = (SELECT id FROM incident WHERE public_id = ?)",
                                Integer.class,
                                incident))
                .isEqualTo(1);
        assertThat(
                        jdbc.queryForObject(
                                "SELECT status FROM urban_context WHERE incident_id = (SELECT id FROM incident WHERE public_id = ?)",
                                String.class,
                                incident))
                .isEqualTo("COMPLETE");
        assertThat(
                        jdbc.queryForObject(
                                "SELECT count(*) FROM external_observation o"
                                        + " JOIN urban_context c ON c.id = o.urban_context_id"
                                        + " WHERE c.incident_id = (SELECT id FROM incident WHERE public_id = ?)",
                                Integer.class,
                                incident))
                .isEqualTo(3);
        // The run that lost the race does not count its context as completed too.
        assertThat(completeContexts() - completeBefore).isEqualTo(1);
    }

    private void enrichPendingAtTheBarrier() {
        clock.startCounting();
        try {
            worker.enrichPending();
        } finally {
            clock.stopCounting();
        }
    }

    /** An incident as a report leaves it, with its {@code PENDING} context, reported 5 min ago. */
    private UUID pendingIncident() {
        Timestamp reportedAt = Timestamp.from(Instant.now().minus(Duration.ofMinutes(5)));
        UUID id =
                jdbc.queryForObject(
                        "INSERT INTO incident (reporter_id, title, description, status,"
                                + " reported_at, updated_at) VALUES"
                                + " ((SELECT id FROM users WHERE public_id = ?), 'Broken streetlight',"
                                + " 'The lamp is off.', 'REPORTED', ?, ?) RETURNING public_id",
                        UUID.class,
                        citizen,
                        reportedAt,
                        reportedAt);
        jdbc.update(
                "INSERT INTO location (incident_id, coordinates) VALUES"
                        + " ((SELECT id FROM incident WHERE public_id = ?),"
                        + " ST_SetSRID(ST_MakePoint(-4.4214, 36.7213), 4326)::geography)",
                id);
        TestReports.openTheIncidentsWithoutOne(jdbc);
        jdbc.update(
                "INSERT INTO urban_context (incident_id, status) VALUES"
                        + " ((SELECT id FROM incident WHERE public_id = ?), 'PENDING')",
                id);
        return id;
    }

    /**
     * The reading the worker looks for: the grid point nearest to the incident, at the quarter hour
     * nearest to its report (half up, D3 of #451), with the three values.
     */
    private void seedTheReadingOfTheIncident() {
        Instant reportedAt =
                jdbc.queryForObject(
                                "SELECT reported_at FROM incident WHERE public_id = ?",
                                Timestamp.class,
                                incident)
                        .toInstant();
        // Mirrors WeatherEnrichmentWorker.stepOf, which is package-private in another package.
        long quarter = Duration.ofMinutes(15).toSeconds();
        seededStep =
                Instant.ofEpochSecond(
                        Math.floorDiv(reportedAt.getEpochSecond() + quarter / 2, quarter)
                                * quarter);
        seededPoint =
                jdbc.queryForObject(
                        "SELECT id FROM weather_grid_point ORDER BY ST_Distance(position,"
                                + " ST_SetSRID(ST_MakePoint(-4.4214, 36.7213), 4326)::geography), id"
                                + " LIMIT 1",
                        Long.class);
        jdbc.update(
                "INSERT INTO weather_grid_reading (grid_point_id, step, weather_code,"
                        + " wind_speed_kmh, precipitation_mm, stored_at) VALUES (?, ?, 61, 10.0, 0.4, ?)",
                seededPoint,
                Timestamp.from(seededStep),
                Timestamp.from(Instant.now()));
    }

    private double completeContexts() {
        Counter complete =
                meters.find("urbanpulse.weather.contexts").tag("status", "COMPLETE").counter();
        return complete == null ? 0 : complete.count();
    }
}
