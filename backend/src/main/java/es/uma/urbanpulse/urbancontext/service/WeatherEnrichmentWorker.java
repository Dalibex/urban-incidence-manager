package es.uma.urbanpulse.urbancontext.service;

import es.uma.urbanpulse.shared.logging.IncidentLogContext;
import es.uma.urbanpulse.urbancontext.entity.UrbanContextStatus;
import es.uma.urbanpulse.urbancontext.repository.PendingContext;
import es.uma.urbanpulse.urbancontext.repository.UrbanContextRepository;
import es.uma.urbanpulse.urbancontext.repository.WeatherGridPointRepository;
import es.uma.urbanpulse.urbancontext.repository.WeatherGridReadingRepository;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.TransientDataAccessException;
import org.springframework.data.domain.Limit;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/**
 * Fills the weather of the {@code PENDING} contexts from the weather grid (ADR-0028). It calls no
 * provider: the grid job stores a forecast every {@code WEATHER_GRID_INTERVAL}, and a context takes
 * the reading of the nearest grid point at the 15-minute step of its report. A context whose step
 * is not stored yet waits, as a row that survives a restart, until {@code WEATHER_MAX_DELAY};
 * nothing is called, so a run never stops early.
 */
@Service
public class WeatherEnrichmentWorker {

    private static final Logger log = LoggerFactory.getLogger(WeatherEnrichmentWorker.class);

    // ADR-0028: the grid does not stand for an incident farther than 6 km from every point.
    private static final double GRID_REACH_METERS = 6000;
    private static final long STEP_SECONDS = 15 * 60;

    private final WeatherEnrichmentProperties properties;
    private final WeatherProvider provider;
    private final UrbanContextRepository contexts;
    private final WeatherGridPointRepository points;
    private final WeatherGridReadingRepository readings;
    private final WeatherContextWriter writer;
    private final Clock clock;
    // Registered once here, so the worker never keeps the registry (SpotBugs EI_EXPOSE_REP2).
    private final Map<UrbanContextStatus, Counter> ended = new EnumMap<>(UrbanContextStatus.class);
    private final Timer delay;

    public WeatherEnrichmentWorker(
            WeatherEnrichmentProperties properties,
            WeatherProvider provider,
            UrbanContextRepository contexts,
            WeatherGridPointRepository points,
            WeatherGridReadingRepository readings,
            WeatherContextWriter writer,
            Clock clock,
            MeterRegistry meters) {
        this.properties = properties;
        this.provider = provider;
        this.contexts = contexts;
        this.points = points;
        this.readings = readings;
        this.writer = writer;
        this.clock = clock;
        // The worker never ends a context ERROR now: the status stays in the enum (ADR-0028).
        for (var status : List.of(UrbanContextStatus.COMPLETE, UrbanContextStatus.UNAVAILABLE)) {
            ended.put(
                    status,
                    Counter.builder("urbanpulse.weather.contexts")
                            .description("Urban contexts the weather worker ended, by status")
                            .tag("status", status.name())
                            .register(meters));
        }
        // For the evaluation of ADR-0028: 90 % COMPLETE within 45 min of the report.
        this.delay =
                Timer.builder("urbanpulse.weather.delay")
                        .description("Time from the report of an incident to its stored weather")
                        .register(meters);
    }

    @Scheduled(
            initialDelayString = "${urbanpulse.weather.interval}",
            fixedDelayString = "${urbanpulse.weather.interval}")
    void scheduledRun() {
        if (properties.enabled()) {
            enrichPending();
        }
    }

    /** One run of the worker. Public for the tests, which call it instead of waiting. */
    public void enrichPending() {
        var now = clock.instant();
        var expired = writer.expireReportedBefore(now.minus(properties.maxDelay()));
        if (expired > 0) {
            ended.get(UrbanContextStatus.UNAVAILABLE).increment(expired);
        }

        var batch = contexts.findOldestPending(Limit.of(properties.batchSize()));
        // The latest step is looked up only for a run with work: the worker runs every 30 s.
        if (batch.isEmpty()) {
            return;
        }
        var latestStep = readings.findLatestStep(now).orElse(null);
        for (var pending : batch) {
            try (var ignored = IncidentLogContext.about(pending.incidentId())) {
                enrichOrLog(pending, latestStep);
            }
        }
    }

    // One context that fails does not keep the rest of the batch waiting (#490). A brief fault of
    // the database (a timeout, a lock, a lost connection) leaves it PENDING for the next run. Any
    // other fault is a bug that would fail again: the context ends UNAVAILABLE, because the batch
    // takes the oldest first and it would come back to the head on every run. If even ending it
    // fails, it stays PENDING until the maximum delay ends it. Caught inside the log context, so
    // the lines name the incident.
    private void enrichOrLog(PendingContext pending, Instant latestStep) {
        try {
            enrich(pending, latestStep);
        } catch (TransientDataAccessException e) {
            log.error(
                    "Weather enrichment of context {} hit a transient database fault",
                    pending.id(),
                    e);
        } catch (RuntimeException e) {
            log.error("Weather enrichment failed for context {}", pending.id(), e);
            try {
                end(pending);
            } catch (RuntimeException endFailure) {
                log.error(
                        "Weather context {} left pending after a failure",
                        pending.id(),
                        endFailure);
            }
        }
    }

    private void enrich(PendingContext pending, Instant latestStep) {
        var step = stepOf(pending.reportedAt().toInstant());
        var pointId =
                points.findNearestWithin(
                        pending.latitude(), pending.longitude(), GRID_REACH_METERS);
        if (pointId.isEmpty()) {
            end(pending);
            return;
        }
        // No reading yet is the normal wait for the grid job: the context stays PENDING.
        var stored = readings.findByPointIdAndStep(pointId.get(), step).orElse(null);
        if (stored == null) {
            return;
        }
        if (stored.getWeatherCode() == null) {
            // The next grid run asks the newest step again; an older step is never asked again.
            // latestStep was read at the start of the run, so a step stored since then (the grid
            // job runs on another thread) is not before it and still waits.
            if (latestStep != null && step.isBefore(latestStep)) {
                end(pending);
            }
            return;
        }
        var weather = WeatherMapping.of(stored.getWeatherCode(), stored.getWindSpeedKmh());
        if (weather.isEmpty()) {
            end(pending);
            return;
        }
        var reading =
                new WeatherReading(
                        step,
                        stored.getWeatherCode(),
                        stored.getWindSpeedKmh(),
                        stored.getPrecipitationMm());
        var capturedAt = clock.instant();
        // The writer has committed when it returns, so only stored weather is measured.
        if (writer.complete(
                pending.id(),
                weather.get(),
                reading,
                provider.source(),
                capturedAt,
                stored.getStoredAt())) {
            ended.get(UrbanContextStatus.COMPLETE).increment();
            delay.record(Duration.between(pending.reportedAt().toInstant(), capturedAt));
        }
    }

    /** The nearest 15-minute step to the instant; the half of a step rounds up (D3 of #451). */
    static Instant stepOf(Instant reportedAt) {
        var half = STEP_SECONDS / 2;
        var seconds = Math.floorDiv(reportedAt.getEpochSecond() + half, STEP_SECONDS);
        return Instant.ofEpochSecond(seconds * STEP_SECONDS);
    }

    private void end(PendingContext pending) {
        if (writer.end(pending.id(), UrbanContextStatus.UNAVAILABLE)) {
            ended.get(UrbanContextStatus.UNAVAILABLE).increment();
        }
    }
}
