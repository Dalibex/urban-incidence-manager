package es.uma.urbanpulse.urbancontext.service;

import es.uma.urbanpulse.urbancontext.repository.WeatherGridPointRepository;
import es.uma.urbanpulse.urbancontext.repository.WeatherGridReadingRepository;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/**
 * Asks Open-Meteo for the weather of the grid of points, from the last step stored up to the last
 * quarter hour (ADR-0028), so the first run that gets an answer after an outage makes up the missed
 * steps. It is not transactional: no transaction stays open during the HTTP call, and the writer
 * stores the answer in one.
 */
@Service
public class WeatherGridJob {

    private static final Logger log = LoggerFactory.getLogger(WeatherGridJob.class);
    private static final Duration STEP = Duration.ofMinutes(15);

    private final WeatherEnrichmentProperties properties;
    private final WeatherProvider provider;
    private final WeatherGridPointRepository points;
    private final WeatherGridReadingRepository readings;
    private final WeatherGridWriter writer;
    private final Clock clock;

    WeatherGridJob(
            WeatherEnrichmentProperties properties,
            WeatherProvider provider,
            WeatherGridPointRepository points,
            WeatherGridReadingRepository readings,
            WeatherGridWriter writer,
            Clock clock) {
        this.properties = properties;
        this.provider = provider;
        this.points = points;
        this.readings = readings;
        this.writer = writer;
        this.clock = clock;
    }

    // No initial delay: a restart makes up the missed steps at once.
    @Scheduled(fixedDelayString = "${urbanpulse.weather.grid-interval}")
    void scheduledRun() {
        if (properties.enabled()) {
            runOnce();
        }
    }

    /** One run of the job. Public for the tests, which call it instead of waiting. */
    public void runOnce() {
        var now = clock.instant();
        var to = floorToQuarterHour(now);
        var oldest = floorToQuarterHour(now.minus(properties.maxDelay()));
        deleteReadingsNoContextNeeds(oldest);
        var from = readings.findLatestStep(to).filter(last -> last.isAfter(oldest)).orElse(oldest);
        var gridPoints = points.findAllByOrderByIdAsc();
        List<GridWeather> answers;
        try {
            answers = provider.gridWeather(gridPoints, from, to);
        } catch (WeatherSourceUnavailableException | WeatherAnswerRejectedException e) {
            log.warn("No weather grid from {} to {}: {}", from, to, e.getMessage());
            return;
        }
        if (!coversTheWindow(answers, from, to)) {
            log.warn("The answer of Open-Meteo does not cover the window from {} to {}", from, to);
            return;
        }
        writer.store(answers, now);
        log.info("Stored the weather grid from {} to {}, {} points", from, to, answers.size());
    }

    /**
     * Keeps the table to the readings of the max delay. A context still pending was reported after
     * {@code now - maxDelay}, so its nearest step is at most half a step before that instant, and
     * never before {@code oldest - STEP}; the worker ends the older ones UNAVAILABLE.
     */
    private void deleteReadingsNoContextNeeds(Instant oldest) {
        var deleted = writer.deleteStepsBefore(oldest.minus(STEP));
        if (deleted > 0) {
            log.info("Deleted {} weather grid readings older than the max delay", deleted);
        }
    }

    private static boolean coversTheWindow(List<GridWeather> answers, Instant from, Instant to) {
        return answers.stream()
                .allMatch(
                        answer -> {
                            var steps = answer.steps();
                            var expected = 0;
                            for (Instant step = from; !step.isAfter(to); step = step.plus(STEP)) {
                                if (expected >= steps.size()
                                        || !steps.get(expected++).observedAt().equals(step)) {
                                    return false;
                                }
                            }
                            return expected == steps.size();
                        });
    }

    private static Instant floorToQuarterHour(Instant instant) {
        return Instant.ofEpochSecond(
                Math.floorDiv(instant.getEpochSecond(), STEP.toSeconds()) * STEP.toSeconds());
    }
}
