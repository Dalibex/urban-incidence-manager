package es.uma.urbanpulse.urbancontext.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import es.uma.urbanpulse.shared.logging.IncidentLogContext;
import es.uma.urbanpulse.urbancontext.entity.UrbanContextStatus;
import es.uma.urbanpulse.urbancontext.entity.Weather;
import es.uma.urbanpulse.urbancontext.entity.WeatherGridReading;
import es.uma.urbanpulse.urbancontext.repository.PendingContext;
import es.uma.urbanpulse.urbancontext.repository.UrbanContextRepository;
import es.uma.urbanpulse.urbancontext.repository.WeatherGridPointRepository;
import es.uma.urbanpulse.urbancontext.repository.WeatherGridReadingRepository;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.locationtech.jts.geom.Coordinate;
import org.locationtech.jts.geom.GeometryFactory;
import org.mockito.Mockito;
import org.slf4j.MDC;
import org.springframework.beans.BeanUtils;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.data.domain.Limit;
import org.springframework.test.util.ReflectionTestUtils;

/**
 * The outcomes of one run of the weather worker (ADR-0028: it reads the grid, it calls nothing),
 * with its collaborators replaced.
 */
@DisplayName("WeatherEnrichmentWorker reads the weather grid")
class WeatherEnrichmentWorkerTest {

    private static final Instant NOW = Instant.parse("2026-11-17T12:00:00Z");
    private static final Duration MAX_DELAY = Duration.ofHours(6);
    private static final int BATCH_SIZE = 7;
    private static final GeometryFactory GEOMETRY = new GeometryFactory();

    // The incident of most tests: reported at 11:03, so its step is 11:00.
    private static final double LATITUDE = 36.72;
    private static final double LONGITUDE = -4.42;
    private static final double GRID_REACH_METERS = 6000;
    private static final Instant REPORTED_AT = Instant.parse("2026-11-17T11:03:00Z");
    private static final Instant STEP = Instant.parse("2026-11-17T11:00:00Z");
    private static final Instant NEWER_STEP = Instant.parse("2026-11-17T11:45:00Z");
    private static final Instant STORED_AT = Instant.parse("2026-11-17T11:16:20Z");
    private static final long POINT_ID = 15L;

    private final WeatherProvider provider = mock(WeatherProvider.class);
    private final UrbanContextRepository contexts = mock(UrbanContextRepository.class);
    private final WeatherGridPointRepository points = mock(WeatherGridPointRepository.class);
    private final WeatherGridReadingRepository readings = mock(WeatherGridReadingRepository.class);
    private final WeatherContextWriter writer = mock(WeatherContextWriter.class);
    private final SimpleMeterRegistry meters = new SimpleMeterRegistry();
    private WeatherEnrichmentWorker worker;

    @BeforeEach
    void createWorker() {
        when(provider.source()).thenReturn("Open-Meteo");
        when(readings.findLatestStep(any())).thenReturn(Optional.of(NEWER_STEP));
        when(points.findNearestWithin(LATITUDE, LONGITUDE, GRID_REACH_METERS))
                .thenReturn(Optional.of(POINT_ID));
        worker = workerWith(true);
    }

    private WeatherEnrichmentWorker workerWith(boolean enabled) {
        var properties =
                new WeatherEnrichmentProperties(
                        enabled,
                        URI.create("http://localhost:1"),
                        null,
                        Duration.ofSeconds(10),
                        BATCH_SIZE,
                        Duration.ofSeconds(2),
                        MAX_DELAY,
                        Duration.ofMinutes(30));
        return new WeatherEnrichmentWorker(
                properties,
                provider,
                contexts,
                points,
                readings,
                writer,
                Clock.fixed(NOW, ZoneOffset.UTC),
                meters);
    }

    private static final AtomicLong NEXT_ID = new AtomicLong();

    private static PendingContext pendingReportedAt(Instant reportedAt) {
        return new PendingContext(
                NEXT_ID.incrementAndGet(),
                GEOMETRY.createPoint(new Coordinate(LONGITUDE, LATITUDE)),
                reportedAt.atOffset(ZoneOffset.UTC),
                UUID.randomUUID());
    }

    private void givenPending(PendingContext... pending) {
        when(contexts.findOldestPending(any(Limit.class))).thenReturn(List.of(pending));
    }

    // The entity has no public constructor and no setters: only the grid upsert writes it.
    private static WeatherGridReading storedReading(
            Integer code, Double wind, Double precipitation) {
        var reading = BeanUtils.instantiateClass(WeatherGridReading.class);
        ReflectionTestUtils.setField(reading, "step", STEP);
        ReflectionTestUtils.setField(reading, "weatherCode", code);
        ReflectionTestUtils.setField(reading, "windSpeedKmh", wind);
        ReflectionTestUtils.setField(reading, "precipitationMm", precipitation);
        ReflectionTestUtils.setField(reading, "storedAt", STORED_AT);
        return reading;
    }

    private void givenReadingAtTheStep(Integer code, Double wind, Double precipitation) {
        when(readings.findByPointIdAndStep(POINT_ID, STEP))
                .thenReturn(Optional.of(storedReading(code, wind, precipitation)));
    }

    private void givenCompletingSucceeds() {
        when(writer.complete(any(), any(), any(), any(), any(), any())).thenReturn(true);
    }

    private void givenCompletingLosesTheRace() {
        when(writer.complete(any(), any(), any(), any(), any(), any())).thenReturn(false);
    }

    private void givenEndingSucceeds(PendingContext context) {
        when(writer.end(context.id(), UrbanContextStatus.UNAVAILABLE)).thenReturn(true);
    }

    private void verifyCompleted(PendingContext context, Weather weather, WeatherReading reading) {
        verify(writer).complete(context.id(), weather, reading, "Open-Meteo", NOW, STORED_AT);
    }

    private void verifyNothingCompleted() {
        verify(writer, never()).complete(any(), any(), any(), any(), any(), any());
    }

    private double endedContexts(UrbanContextStatus status) {
        var counter =
                meters.find("urbanpulse.weather.contexts").tag("status", status.name()).counter();
        return counter == null ? 0 : counter.count();
    }

    @Nested
    @DisplayName("stepOf rounds the report to the nearest quarter hour, half up")
    class StepOf {

        @ParameterizedTest(name = "{0} -> {1}")
        @CsvSource({
            "2026-12-01T07:07:29.999Z, 2026-12-01T07:00:00Z",
            "2026-12-01T07:07:30Z,     2026-12-01T07:15:00Z",
            "2026-12-01T07:15:00Z,     2026-12-01T07:15:00Z",
            "2026-12-01T07:22:29Z,     2026-12-01T07:15:00Z",
            "2026-12-01T07:22:30Z,     2026-12-01T07:30:00Z",
            "2026-12-01T07:52:30Z,     2026-12-01T08:00:00Z",
            "2026-12-01T23:57:30Z,     2026-12-02T00:00:00Z"
        })
        @DisplayName("stepOf(reportedAt) is the nearest step")
        void stepOf_reportedAt_isTheNearestQuarterHour(String reportedAt, String expected) {
            // Act
            var step = WeatherEnrichmentWorker.stepOf(Instant.parse(reportedAt));

            // Assert
            assertThat(step).isEqualTo(Instant.parse(expected));
        }
    }

    @Nested
    @DisplayName("a pending context whose step is stored")
    class WhenTheReadingIsStored {

        @Test
        @DisplayName("takes the reading of the nearest point at the step of its report")
        void enrichPending_readingStored_completesWithThatReadingAndItsProvenance() {
            // Arrange
            var context = pendingReportedAt(REPORTED_AT);
            givenPending(context);
            givenReadingAtTheStep(61, 10.0, 0.4);
            givenCompletingSucceeds();

            // Act
            worker.enrichPending();

            // Assert
            verifyCompleted(context, Weather.RAINY, new WeatherReading(STEP, 61, 10.0, 0.4));
            assertThat(endedContexts(UrbanContextStatus.COMPLETE)).isEqualTo(1);
        }

        @Test
        @DisplayName("looks the step up rounded to the nearest quarter hour, half up")
        void enrichPending_reportedAtTheHalfOfAStep_looksUpTheNextStep() {
            // Arrange
            var context = pendingReportedAt(Instant.parse("2026-11-17T10:52:30Z"));
            givenPending(context);
            // The reading exists only at 11:00: the report at 10:52:30 rounds up to it.
            givenReadingAtTheStep(3, 1.0, 0.0);
            givenCompletingSucceeds();

            // Act
            worker.enrichPending();

            // Assert
            verifyCompleted(context, Weather.CLOUDY, new WeatherReading(STEP, 3, 1.0, 0.0));
        }

        @Test
        @DisplayName("stores a clear sky with wind of 40 km/h or more as WINDY")
        void enrichPending_clearSkyWithStrongWind_completesWindy() {
            // Arrange
            var context = pendingReportedAt(REPORTED_AT);
            givenPending(context);
            givenReadingAtTheStep(0, 55.0, 0.0);
            givenCompletingSucceeds();

            // Act
            worker.enrichPending();

            // Assert
            verifyCompleted(context, Weather.WINDY, new WeatherReading(STEP, 0, 55.0, 0.0));
        }

        @Test
        @DisplayName("records the delay from the report to the capture")
        void enrichPending_completed_recordsTheDelaySinceTheReport() {
            // Arrange
            givenPending(pendingReportedAt(NOW.minusSeconds(45)));
            when(readings.findByPointIdAndStep(any(), any()))
                    .thenReturn(Optional.of(storedReading(0, 1.0, 0.0)));
            givenCompletingSucceeds();

            // Act
            worker.enrichPending();

            // Assert
            var delay = meters.get("urbanpulse.weather.delay").timer();
            assertThat(delay.count()).isEqualTo(1);
            assertThat(delay.totalTime(TimeUnit.SECONDS)).isEqualTo(45);
        }

        @Test
        @DisplayName("a lost race on completing counts and records nothing")
        void enrichPending_lostRaceOnComplete_countsAndRecordsNothing() {
            // Arrange
            givenPending(pendingReportedAt(REPORTED_AT));
            givenReadingAtTheStep(0, 1.0, 0.0);
            givenCompletingLosesTheRace();

            // Act
            worker.enrichPending();

            // Assert
            assertThat(endedContexts(UrbanContextStatus.COMPLETE)).isZero();
            assertThat(meters.get("urbanpulse.weather.delay").timer().count()).isZero();
        }
    }

    @Nested
    @DisplayName("a pending context that cannot be completed yet")
    class WhenTheContextWaits {

        @Test
        @DisplayName("stays pending while its step has no reading, and the run goes on")
        void enrichPending_noReadingForTheStep_leavesItPendingAndTakesTheNext() {
            // Arrange
            var waiting = pendingReportedAt(Instant.parse("2026-11-17T11:33:00Z"));
            var ready = pendingReportedAt(REPORTED_AT);
            givenPending(waiting, ready);
            givenReadingAtTheStep(61, 10.0, 0.4);
            givenCompletingSucceeds();

            // Act
            worker.enrichPending();

            // Assert
            verify(writer, never()).end(any(), any());
            verify(writer, never())
                    .complete(Mockito.eq(waiting.id()), any(), any(), any(), any(), any());
            verify(writer).complete(Mockito.eq(ready.id()), any(), any(), any(), any(), any());
        }

        @Test
        @DisplayName("stays pending when its newest stored step has no weather code")
        void enrichPending_nullCodeOnTheNewestStep_leavesItPending() {
            // Arrange
            givenPending(pendingReportedAt(REPORTED_AT));
            when(readings.findLatestStep(any())).thenReturn(Optional.of(STEP));
            givenReadingAtTheStep(null, 5.0, 0.0);

            // Act
            worker.enrichPending();

            // Assert
            verify(writer, never()).end(any(), any());
            verifyNothingCompleted();
            assertThat(endedContexts(UrbanContextStatus.UNAVAILABLE)).isZero();
        }

        @Test
        @DisplayName("stays pending when its step was stored after the run started")
        void enrichPending_nullCodeOnAStepStoredDuringTheRun_leavesItPending() {
            // Arrange
            // The newest step read at the start of the run is STEP; the context belongs to the
            // step after it, which the grid job stored while the run was going on.
            var storedDuringTheRun = Instant.parse("2026-11-17T11:15:00Z");
            var context = pendingReportedAt(Instant.parse("2026-11-17T11:18:00Z"));
            givenPending(context);
            when(readings.findLatestStep(any())).thenReturn(Optional.of(STEP));
            when(readings.findByPointIdAndStep(POINT_ID, storedDuringTheRun))
                    .thenReturn(Optional.of(storedReading(null, 5.0, 0.0)));

            // Act
            worker.enrichPending();

            // Assert
            verify(writer, never()).end(any(), any());
            verifyNothingCompleted();
        }

        @Test
        @DisplayName("stays pending when no step was stored at the start of the run")
        void enrichPending_nullCodeAndNoStoredStepAtTheStart_leavesItPending() {
            // Arrange
            givenPending(pendingReportedAt(REPORTED_AT));
            when(readings.findLatestStep(any())).thenReturn(Optional.empty());
            givenReadingAtTheStep(null, 5.0, 0.0);

            // Act
            worker.enrichPending();

            // Assert
            verify(writer, never()).end(any(), any());
            verifyNothingCompleted();
        }
    }

    // Review of #473: the worker runs every 30 s, and most runs find nothing pending.
    @Test
    @DisplayName("with nothing pending, does not look up the newest stored step")
    void enrichPending_nothingPending_doesNotReadTheGrid() {
        // Arrange
        givenPending();

        // Act
        worker.enrichPending();

        // Assert
        verify(readings, never()).findLatestStep(any());
        verify(readings, never()).findByPointIdAndStep(any(), any());
    }

    // #365: the lines written while a context is enriched say which incident it belongs to.
    @Test
    @DisplayName("reads each context with its incident in the log context and leaves none behind")
    void eachContextRunsWithItsIncidentInTheLogContextAndLeavesNoneBehind() {
        // Arrange
        var first = pendingReportedAt(REPORTED_AT);
        var second = pendingReportedAt(REPORTED_AT);
        givenPending(first, second);
        var incidentsSeen = new ArrayList<String>();
        when(readings.findByPointIdAndStep(POINT_ID, STEP))
                .thenAnswer(
                        call -> {
                            incidentsSeen.add(MDC.get(IncidentLogContext.MDC_KEY));
                            return Optional.empty();
                        });

        // Act
        worker.enrichPending();

        // Assert
        assertThat(incidentsSeen)
                .containsExactly(first.incidentId().toString(), second.incidentId().toString());
        assertThat(MDC.get(IncidentLogContext.MDC_KEY)).isNull();
    }

    // #490: one context that fails does not keep the rest of the batch waiting.
    @Test
    @DisplayName("goes on with the next context when one fails")
    void enrichPending_oneContextFails_completesTheNext() {
        // Arrange
        var broken = pendingReportedAt(REPORTED_AT);
        var next = pendingReportedAt(REPORTED_AT);
        givenPending(broken, next);
        givenReadingAtTheStep(61, 10.0, 0.4);
        when(writer.complete(Mockito.eq(broken.id()), any(), any(), any(), any(), any()))
                .thenThrow(new IllegalStateException("broken row"));
        when(writer.complete(Mockito.eq(next.id()), any(), any(), any(), any(), any()))
                .thenReturn(true);

        // Act
        worker.enrichPending();

        // Assert
        verify(writer).complete(Mockito.eq(next.id()), any(), any(), any(), any(), any());
    }

    // #490: a context that failed is ended at once, so the next run, which takes the oldest
    // pending first, does not take it again.
    @Test
    @DisplayName("ends a context that fails UNAVAILABLE, and does not take it again")
    void enrichPending_contextFails_endsItUnavailableAndDoesNotTakeItAgain() {
        // Arrange
        var broken = pendingReportedAt(REPORTED_AT);
        var stillPending = new ArrayList<>(List.of(broken));
        when(contexts.findOldestPending(any(Limit.class)))
                .thenAnswer(call -> List.copyOf(stillPending));
        when(writer.end(broken.id(), UrbanContextStatus.UNAVAILABLE))
                .thenAnswer(call -> stillPending.remove(broken));
        when(readings.findByPointIdAndStep(POINT_ID, STEP))
                .thenThrow(new IllegalStateException("broken row"));

        // Act
        worker.enrichPending();
        worker.enrichPending();

        // Assert
        verify(writer).end(broken.id(), UrbanContextStatus.UNAVAILABLE);
        verify(readings, Mockito.times(1)).findByPointIdAndStep(POINT_ID, STEP);
        assertThat(endedContexts(UrbanContextStatus.UNAVAILABLE)).isEqualTo(1);
    }

    // #490: a brief fault of the database (a timeout, a lock, a lost connection) does not end the
    // context: it stays pending, and the next run takes it again.
    @Test
    @DisplayName("leaves a context that hits a transient database fault pending for the next run")
    void enrichPending_transientDatabaseFault_leavesItPendingForTheNextRun() {
        // Arrange
        var context = pendingReportedAt(REPORTED_AT);
        givenPending(context);
        givenReadingAtTheStep(61, 10.0, 0.4);
        when(writer.complete(Mockito.eq(context.id()), any(), any(), any(), any(), any()))
                .thenThrow(new QueryTimeoutException("statement timeout"))
                .thenReturn(true);

        // Act
        worker.enrichPending();
        worker.enrichPending();

        // Assert
        verify(writer, never()).end(any(), any());
        verify(writer, Mockito.times(2))
                .complete(Mockito.eq(context.id()), any(), any(), any(), any(), any());
        assertThat(endedContexts(UrbanContextStatus.COMPLETE)).isEqualTo(1);
    }

    // #490: if the context cannot be ended either (the database is down), it stays pending until
    // the maximum delay, and the rest of the batch goes on.
    @Test
    @DisplayName("goes on with the next context when one that failed cannot be ended")
    void enrichPending_contextFailsAndCannotBeEnded_completesTheNext() {
        // Arrange
        var broken = pendingReportedAt(REPORTED_AT);
        var next = pendingReportedAt(REPORTED_AT);
        givenPending(broken, next);
        givenReadingAtTheStep(61, 10.0, 0.4);
        when(writer.complete(Mockito.eq(broken.id()), any(), any(), any(), any(), any()))
                .thenThrow(new IllegalStateException("broken row"));
        when(writer.complete(Mockito.eq(next.id()), any(), any(), any(), any(), any()))
                .thenReturn(true);
        when(writer.end(broken.id(), UrbanContextStatus.UNAVAILABLE))
                .thenThrow(new IllegalStateException("database down"));

        // Act
        worker.enrichPending();

        // Assert
        verify(writer).complete(Mockito.eq(next.id()), any(), any(), any(), any(), any());
        assertThat(endedContexts(UrbanContextStatus.UNAVAILABLE)).isZero();
    }

    @Nested
    @DisplayName("a pending context that ends UNAVAILABLE")
    class WhenTheContextEndsUnavailable {

        @Test
        @DisplayName("ends at once when no grid point is within reach")
        void enrichPending_noPointWithinReach_endsUnavailableWithoutLookingForAReading() {
            // Arrange
            var context = pendingReportedAt(REPORTED_AT);
            givenPending(context);
            when(points.findNearestWithin(LATITUDE, LONGITUDE, GRID_REACH_METERS))
                    .thenReturn(Optional.empty());
            givenEndingSucceeds(context);

            // Act
            worker.enrichPending();

            // Assert
            verify(writer).end(context.id(), UrbanContextStatus.UNAVAILABLE);
            verify(readings, never()).findByPointIdAndStep(any(), any());
            assertThat(endedContexts(UrbanContextStatus.UNAVAILABLE)).isEqualTo(1);
        }

        @Test
        @DisplayName("ends when its code is null on a step older than the newest stored one")
        void enrichPending_nullCodeOnAnOlderStep_endsUnavailable() {
            // Arrange
            var context = pendingReportedAt(REPORTED_AT);
            givenPending(context);
            // The default newest step, 11:45, is newer than the step of the report, 11:00.
            givenReadingAtTheStep(null, 5.0, 0.0);
            givenEndingSucceeds(context);

            // Act
            worker.enrichPending();

            // Assert
            verify(writer).end(context.id(), UrbanContextStatus.UNAVAILABLE);
            verifyNothingCompleted();
            assertThat(endedContexts(UrbanContextStatus.UNAVAILABLE)).isEqualTo(1);
        }

        @Test
        @DisplayName("ends when its code is outside the mapping table")
        void enrichPending_codeOutsideTheTable_endsUnavailable() {
            // Arrange
            var context = pendingReportedAt(REPORTED_AT);
            givenPending(context);
            givenReadingAtTheStep(100, 5.0, 0.0);
            givenEndingSucceeds(context);

            // Act
            worker.enrichPending();

            // Assert
            verify(writer).end(context.id(), UrbanContextStatus.UNAVAILABLE);
            verifyNothingCompleted();
        }

        @Test
        @DisplayName("a lost race on the ending counts nothing")
        void enrichPending_lostRaceOnEnd_countsNothing() {
            // Arrange
            givenPending(pendingReportedAt(REPORTED_AT));
            givenReadingAtTheStep(100, 5.0, 0.0);
            when(writer.end(any(), any())).thenReturn(false);

            // Act
            worker.enrichPending();

            // Assert
            assertThat(endedContexts(UrbanContextStatus.UNAVAILABLE)).isZero();
        }
    }

    @Nested
    @DisplayName("a run")
    class Run {

        @Test
        @DisplayName("asks the provider nothing but its source name")
        void enrichPending_everyOutcome_neverCallsTheProvider() {
            // Arrange
            var completes = pendingReportedAt(REPORTED_AT);
            var outsideTheTable = pendingReportedAt(Instant.parse("2026-11-17T11:18:00Z"));
            var waits = pendingReportedAt(Instant.parse("2026-11-17T11:33:00Z"));
            givenPending(completes, outsideTheTable, waits);
            givenReadingAtTheStep(61, 10.0, 0.4);
            when(readings.findByPointIdAndStep(POINT_ID, Instant.parse("2026-11-17T11:15:00Z")))
                    .thenReturn(Optional.of(storedReading(100, 1.0, 0.0)));
            givenCompletingSucceeds();
            when(writer.end(any(), any())).thenReturn(true);

            // Act
            worker.enrichPending();

            // Assert
            var calledMethods =
                    Mockito.mockingDetails(provider).getInvocations().stream()
                            .map(invocation -> invocation.getMethod().getName())
                            .distinct()
                            .toList();
            assertThat(calledMethods).isSubsetOf("source");
            assertThat(endedContexts(UrbanContextStatus.COMPLETE)).isEqualTo(1);
            assertThat(endedContexts(UrbanContextStatus.UNAVAILABLE)).isEqualTo(1);
        }

        @Test
        @DisplayName("registers no meter of requests to the source")
        void construct_registersNoRequestsMeter() {
            // Assert
            assertThat(meters.find("urbanpulse.weather.requests").meters()).isEmpty();
        }

        @Test
        @DisplayName("takes as many contexts as the batch size")
        void enrichPending_takesTheBatchSizeOfContexts() {
            // Arrange
            givenPending();

            // Act
            worker.enrichPending();

            // Assert
            verify(contexts).findOldestPending(Limit.of(BATCH_SIZE));
        }

        @Test
        @DisplayName("expires the contexts older than the maximum delay before the batch")
        void enrichPending_oldPendingContexts_expireAndCountUnavailable() {
            // Arrange
            when(writer.expireReportedBefore(NOW.minus(MAX_DELAY))).thenReturn(3);
            givenPending();

            // Act
            worker.enrichPending();

            // Assert
            verify(writer).expireReportedBefore(NOW.minus(MAX_DELAY));
            assertThat(endedContexts(UrbanContextStatus.UNAVAILABLE)).isEqualTo(3);
        }

        @Test
        @DisplayName("counts nothing when nothing expired")
        void enrichPending_nothingExpired_countsNothing() {
            // Arrange
            when(writer.expireReportedBefore(any())).thenReturn(0);
            givenPending();

            // Act
            worker.enrichPending();

            // Assert
            assertThat(endedContexts(UrbanContextStatus.UNAVAILABLE)).isZero();
        }
    }

    @Nested
    @DisplayName("the scheduled run")
    class Scheduled {

        @Test
        @DisplayName("does nothing when the weather is disabled")
        void scheduledRun_disabled_doesNothing() {
            // Act
            workerWith(false).scheduledRun();

            // Assert
            verify(contexts, never()).findOldestPending(any());
            verify(writer, never()).expireReportedBefore(any());
        }

        @Test
        @DisplayName("runs when the weather is enabled")
        void scheduledRun_enabled_runs() {
            // Arrange
            givenPending();

            // Act
            worker.scheduledRun();

            // Assert
            verify(writer).expireReportedBefore(NOW.minus(MAX_DELAY));
        }
    }
}
