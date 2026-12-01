package es.uma.urbanpulse.urbancontext.service;

import es.uma.urbanpulse.urbancontext.repository.WeatherGridReadingRepository;
import java.time.Clock;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Stores the readings of a run of the grid in one transaction, so a run is stored whole or not at
 * all. A separate bean from the job, because Spring only applies {@code @Transactional} to calls
 * from outside the bean.
 */
@Service
public class WeatherGridWriter {

    private final WeatherGridReadingRepository readings;
    private final Clock clock;

    WeatherGridWriter(WeatherGridReadingRepository readings, Clock clock) {
        this.readings = readings;
        this.clock = clock;
    }

    /** Stores every step of every point; a step already stored takes the new values. */
    @Transactional
    public void store(List<GridWeather> answers) {
        var storedAt = clock.instant();
        for (GridWeather answer : answers) {
            long pointId = answer.point().getId();
            for (WeatherReading step : answer.steps()) {
                readings.upsert(
                        pointId,
                        step.observedAt(),
                        step.weatherCode(),
                        step.windSpeedKmh(),
                        step.precipitationMm(),
                        storedAt);
            }
        }
    }
}
