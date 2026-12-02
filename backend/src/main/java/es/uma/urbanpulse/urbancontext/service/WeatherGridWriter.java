package es.uma.urbanpulse.urbancontext.service;

import es.uma.urbanpulse.urbancontext.repository.WeatherGridReadingRepository;
import java.time.Instant;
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

    WeatherGridWriter(WeatherGridReadingRepository readings) {
        this.readings = readings;
    }

    /**
     * Stores every step of every point with the instant the run asked Open-Meteo; a step already
     * stored takes the new values unless it was fetched later.
     */
    @Transactional
    public void store(List<GridWeather> answers, Instant fetchedAt) {
        for (GridWeather answer : answers) {
            long pointId = answer.point().getId();
            for (WeatherReading step : answer.steps()) {
                readings.upsert(
                        pointId,
                        step.observedAt(),
                        step.weatherCode(),
                        step.windSpeedKmh(),
                        step.precipitationMm(),
                        fetchedAt);
            }
        }
    }

    /**
     * Deletes the readings of the steps before {@code cutoff}, which no pending context can need
     * any more.
     *
     * @return the number of readings deleted
     */
    @Transactional
    public int deleteStepsBefore(Instant cutoff) {
        return readings.deleteStepsBefore(cutoff);
    }
}
