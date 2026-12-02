package es.uma.urbanpulse.urbancontext.repository;

import es.uma.urbanpulse.urbancontext.entity.WeatherGridReading;
import java.time.Instant;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface WeatherGridReadingRepository extends JpaRepository<WeatherGridReading, Long> {

    /**
     * Inserts the reading of a point and step, or replaces the values of the one already stored:
     * the run that asked last is the best forecast, so a step never has two readings. A run that
     * asked earlier but commits later does not replace a reading fetched after it.
     *
     * @return 1 when the reading was inserted or replaced, 0 when the stored one was fetched later
     */
    @Modifying
    @Query(
            value =
                    """
                    INSERT INTO weather_grid_reading
                        (grid_point_id, step, weather_code, wind_speed_kmh, precipitation_mm,
                         stored_at)
                    VALUES (:gridPointId, :step, :weatherCode, :windSpeedKmh, :precipitationMm,
                            :storedAt)
                    ON CONFLICT (grid_point_id, step) DO UPDATE SET
                        weather_code = EXCLUDED.weather_code,
                        wind_speed_kmh = EXCLUDED.wind_speed_kmh,
                        precipitation_mm = EXCLUDED.precipitation_mm,
                        stored_at = EXCLUDED.stored_at
                    WHERE weather_grid_reading.stored_at <= EXCLUDED.stored_at
                    """,
            nativeQuery = true)
    int upsert(
            @Param("gridPointId") long gridPointId,
            @Param("step") Instant step,
            @Param("weatherCode") Integer weatherCode,
            @Param("windSpeedKmh") Double windSpeedKmh,
            @Param("precipitationMm") Double precipitationMm,
            @Param("storedAt") Instant storedAt);

    Optional<WeatherGridReading> findByPointIdAndStep(Long pointId, Instant step);

    /** The newest stored step not after {@code to}; a step stored in the future is ignored. */
    @Query("select max(r.step) from WeatherGridReading r where r.step <= :to")
    Optional<Instant> findLatestStep(@Param("to") Instant to);

    /** Deletes the readings of the steps before {@code cutoff}. */
    @Modifying
    @Query("delete from WeatherGridReading r where r.step < :cutoff")
    int deleteStepsBefore(@Param("cutoff") Instant cutoff);
}
