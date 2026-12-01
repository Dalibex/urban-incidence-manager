package es.uma.urbanpulse.urbancontext.repository;

import es.uma.urbanpulse.urbancontext.entity.WeatherGridReading;
import java.time.Instant;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface WeatherGridReadingRepository extends JpaRepository<WeatherGridReading, Long> {

    /**
     * Inserts the reading of a point and step, or replaces the values of the one already stored:
     * the newest run is the best forecast, so a step never has two readings.
     *
     * @return 1 when the reading was inserted or replaced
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
                    """,
            nativeQuery = true)
    int upsert(
            @Param("gridPointId") long gridPointId,
            @Param("step") Instant step,
            @Param("weatherCode") Integer weatherCode,
            @Param("windSpeedKmh") Double windSpeedKmh,
            @Param("precipitationMm") Double precipitationMm,
            @Param("storedAt") Instant storedAt);
}
