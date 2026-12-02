package es.uma.urbanpulse.urbancontext.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import es.uma.urbanpulse.urbancontext.entity.WeatherGridPoint;
import es.uma.urbanpulse.urbancontext.repository.WeatherGridPointRepository;
import es.uma.urbanpulse.urbancontext.repository.WeatherGridReadingRepository;
import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

@ExtendWith(OutputCaptureExtension.class)
@DisplayName("WeatherGridJob: one run of the weather grid, with its collaborators replaced")
class WeatherGridJobTest {

    private static final Duration MAX_DELAY = Duration.ofHours(6);
    private static final Duration STEP = Duration.ofMinutes(15);
    private static final String NOT_COVERED = "does not cover the window";

    private final WeatherProvider provider = mock(WeatherProvider.class);
    private final WeatherGridPointRepository pointRepository =
            mock(WeatherGridPointRepository.class);
    private final WeatherGridReadingRepository readings = mock(WeatherGridReadingRepository.class);
    private final WeatherGridWriter writer = mock(WeatherGridWriter.class);
    private final List<WeatherGridPoint> points =
            List.of(mock(WeatherGridPoint.class), mock(WeatherGridPoint.class));

    @BeforeEach
    void theTwoPointsAreStored() {
        when(pointRepository.findAllByOrderByIdAsc()).thenReturn(points);
    }

    private static Instant at(String time) {
        return Instant.parse("2026-12-01T" + time + "Z");
    }

    private WeatherGridJob jobAt(Instant now, boolean enabled) {
        var properties =
                new WeatherEnrichmentProperties(
                        enabled,
                        URI.create("http://localhost:1"),
                        null,
                        Duration.ofMinutes(1),
                        7,
                        Duration.ofSeconds(2),
                        MAX_DELAY,
                        Duration.ofMinutes(30));
        return new WeatherGridJob(
                properties,
                provider,
                pointRepository,
                readings,
                writer,
                Clock.fixed(now, ZoneOffset.UTC));
    }

    private void assertNothingStoredAndWarned(CapturedOutput output, String message) {
        verify(writer, never()).store(any(), any());
        assertThat(output.getAll()).contains("WARN").contains(message);
    }

    private WeatherGridJob jobAt(String time) {
        return jobAt(at(time), true);
    }

    private void givenLatestStep(Instant step) {
        when(readings.findLatestStep(any())).thenReturn(Optional.of(step));
    }

    // The source answers every step of the window it is asked for, for each point asked.
    private void givenTheSourceCoversTheAskedWindow() {
        when(provider.gridWeather(any(), any(), any()))
                .thenAnswer(
                        call ->
                                answersFor(
                                        call.getArgument(0),
                                        call.getArgument(1),
                                        call.getArgument(2)));
    }

    private static List<GridWeather> answersFor(
            List<WeatherGridPoint> asked, Instant from, Instant to) {
        var steps = new ArrayList<WeatherReading>();
        for (Instant step = from; !step.isAfter(to); step = step.plus(STEP)) {
            steps.add(new WeatherReading(step, 3, 4.0, 0.1));
        }
        return asked.stream().map(point -> new GridWeather(point, List.copyOf(steps))).toList();
    }

    @Nested
    @DisplayName("the window of the run")
    class Window {

        @Test
        @DisplayName("with nothing stored, asks from the oldest step the max delay allows")
        void runOnce_nothingStored_asksFromTheMaxDelayBack() {
            // Arrange
            givenTheSourceCoversTheAskedWindow();
            var job = jobAt("10:37:12");

            // Act
            job.runOnce();

            // Assert
            verify(provider, times(1)).gridWeather(points, at("04:30:00"), at("10:30:00"));
        }

        @Test
        @DisplayName("asks the last stored step again, up to the last quarter hour")
        void runOnce_lastStoredStep_isTheFirstStepOfTheWindow() {
            // Arrange
            givenLatestStep(at("10:00:00"));
            givenTheSourceCoversTheAskedWindow();
            var job = jobAt("10:37:12");

            // Act
            job.runOnce();

            // Assert
            verify(provider).gridWeather(points, at("10:00:00"), at("10:30:00"));
        }

        @Test
        @DisplayName("a last stored step older than the max delay does not widen the window")
        void runOnce_lastStoredOlderThanMaxDelay_startsAtTheOldestAllowed() {
            // Arrange
            givenLatestStep(Instant.parse("2026-11-30T10:00:00Z"));
            givenTheSourceCoversTheAskedWindow();
            var job = jobAt("10:37:12");

            // Act
            job.runOnce();

            // Assert
            verify(provider).gridWeather(points, at("04:30:00"), at("10:30:00"));
        }

        @Test
        @DisplayName("on an exact quarter hour the last step is that quarter hour")
        void runOnce_clockOnAQuarterHour_endsAtThatQuarterHour() {
            // Arrange
            givenTheSourceCoversTheAskedWindow();
            var job = jobAt("10:30:00");

            // Act
            job.runOnce();

            // Assert
            verify(provider).gridWeather(points, at("04:30:00"), at("10:30:00"));
        }

        @Test
        @DisplayName("when the last stored step is the last quarter hour, the window is one step")
        void runOnce_lastStoredIsTheLastStep_windowIsOneStep() {
            // Arrange
            givenLatestStep(at("10:30:00"));
            givenTheSourceCoversTheAskedWindow();
            var job = jobAt("10:37:12");

            // Act
            job.runOnce();

            // Assert
            verify(provider).gridWeather(points, at("10:30:00"), at("10:30:00"));
        }

        @Test
        @DisplayName("looks for the last stored step up to the last quarter hour, not beyond")
        void runOnce_always_asksTheLatestStepNotAfterTheLastQuarterHour() {
            // Arrange
            givenTheSourceCoversTheAskedWindow();
            var job = jobAt("10:37:12");

            // Act
            job.runOnce();

            // Assert
            verify(readings).findLatestStep(at("10:30:00"));
        }
    }

    @Nested
    @DisplayName("storing the answer")
    class Storing {

        @Test
        @DisplayName("stores the answer with the instant the run started as fetchedAt")
        void runOnce_answerCoversTheWindow_storesItWithTheInstantOfTheRun() {
            // Arrange
            givenLatestStep(at("10:00:00"));
            var answers = answersFor(points, at("10:00:00"), at("10:30:00"));
            when(provider.gridWeather(points, at("10:00:00"), at("10:30:00"))).thenReturn(answers);
            var job = jobAt("10:37:12");

            // Act
            job.runOnce();

            // Assert
            verify(writer).store(answers, at("10:37:12"));
        }
    }

    // Review of #473: without it the table grows by 1,920 readings a day.
    @Nested
    @DisplayName("the readings older than the max delay")
    class Retention {

        @Test
        @DisplayName("are deleted up to one step before the oldest step the max delay allows")
        void runOnce_deletesTheStepsBeforeTheOldestStepMinusOne() {
            // Arrange
            givenTheSourceCoversTheAskedWindow();
            var job = jobAt("10:37:12");

            // Act
            job.runOnce();

            // Assert
            // 10:37:12 - 6 h = 04:37:12; its quarter hour is 04:30, and a context reported just
            // after 04:37:12 may take the step 04:30, so 04:15 is the first step it never needs.
            verify(writer).deleteStepsBefore(at("04:15:00"));
        }

        @Test
        @DisplayName("are deleted even when Open-Meteo fails")
        void runOnce_sourceFails_stillDeletesTheOldReadings() {
            // Arrange
            when(provider.gridWeather(any(), any(), any()))
                    .thenThrow(new WeatherSourceUnavailableException("Open-Meteo answered 503"));
            var job = jobAt("10:37:12");

            // Act
            job.runOnce();

            // Assert
            verify(writer).deleteStepsBefore(at("04:15:00"));
            verify(writer, never()).store(any(), any());
        }
    }

    @Nested
    @DisplayName("when Open-Meteo fails")
    class SourceFailure {

        static Stream<Arguments> failures() {
            return Stream.of(
                    Arguments.of(
                            "unavailable",
                            new WeatherSourceUnavailableException(
                                    "Open-Meteo answered status 503")),
                    Arguments.of(
                            "rejected",
                            new WeatherAnswerRejectedException(
                                    "Open-Meteo answered a body that cannot be read")));
        }

        @ParameterizedTest(name = "{0}")
        @MethodSource("failures")
        @DisplayName("stores nothing and logs a warning with the cause")
        void runOnce_sourceFails_storesNothingAndWarnsWithTheCause(
                String kind, RuntimeException failure, CapturedOutput output) {
            // Arrange
            when(provider.gridWeather(any(), any(), any())).thenThrow(failure);
            var job = jobAt("10:37:12");

            // Act
            job.runOnce();

            // Assert
            assertNothingStoredAndWarned(output, failure.getMessage());
        }
    }

    @Nested
    @DisplayName("an answer that does not cover the window")
    class IncompleteAnswer {

        // Minutes after 10:00 of each step the source sent, for each of the two points.
        static Stream<Arguments> answersThatDoNotCoverTheWindow() {
            return Stream.of(
                    Arguments.of(
                            "misses the first step", List.of(List.of(0, 15, 30), List.of(15, 30))),
                    Arguments.of(
                            "has an extra step after the last one",
                            List.of(List.of(0, 15, 30), List.of(0, 15, 30, 45))),
                    Arguments.of("has a gap", List.of(List.of(0, 15, 30), List.of(0, 30))),
                    Arguments.of(
                            "has no step at all", List.of(List.of(0, 15, 30), List.<Integer>of())));
        }

        @ParameterizedTest(name = "a point that {0}")
        @MethodSource("answersThatDoNotCoverTheWindow")
        @DisplayName("stores nothing and logs a warning that says so")
        void runOnce_answerDoesNotCoverTheWindow_storesNothingAndWarns(
                String problem, List<List<Integer>> minutesPerPoint, CapturedOutput output) {
            // Arrange
            givenLatestStep(at("10:00:00"));
            var answers = new ArrayList<GridWeather>();
            for (int p = 0; p < points.size(); p++) {
                var steps =
                        minutesPerPoint.get(p).stream()
                                .map(
                                        m ->
                                                new WeatherReading(
                                                        at("10:00:00").plusSeconds(m * 60L),
                                                        3,
                                                        4.0,
                                                        0.1))
                                .toList();
                answers.add(new GridWeather(points.get(p), steps));
            }
            when(provider.gridWeather(points, at("10:00:00"), at("10:30:00"))).thenReturn(answers);
            var job = jobAt("10:37:12");

            // Act
            job.runOnce();

            // Assert
            assertNothingStoredAndWarned(output, NOT_COVERED);
        }
    }

    @Nested
    @DisplayName("the schedule")
    class Schedule {

        @Test
        @DisplayName("a disabled job does not call Open-Meteo")
        void scheduledRun_disabled_doesNotCallTheSource() {
            // Arrange
            var job = jobAt(at("10:37:12"), false);

            // Act
            job.scheduledRun();

            // Assert
            verifyNoInteractions(provider);
        }

        @Test
        @DisplayName("an enabled job makes one call")
        void scheduledRun_enabled_callsTheSourceOnce() {
            // Arrange
            givenTheSourceCoversTheAskedWindow();
            var job = jobAt(at("10:37:12"), true);

            // Act
            job.scheduledRun();

            // Assert
            verify(provider, times(1)).gridWeather(any(), any(), any());
        }
    }
}
