package es.uma.urbanpulse.urbancontext.repository;

import es.uma.urbanpulse.urbancontext.entity.WeatherGridPoint;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface WeatherGridPointRepository extends JpaRepository<WeatherGridPoint, Long> {

    /** The 20 points of the grid, in the order of the migration that seeds them. */
    List<WeatherGridPoint> findAllByOrderByIdAsc();

    /**
     * The id of the point nearest to the position, if one is within {@code meters} of it. {@code
     * position} is a geography, so distances are in metres; {@code ST_MakePoint} takes longitude
     * first. A tie on distance goes to the lowest id.
     */
    @Query(
            value =
                    """
                    SELECT id FROM weather_grid_point
                    WHERE ST_DWithin(position,
                          ST_SetSRID(ST_MakePoint(:longitude, :latitude), 4326)::geography, :meters)
                    ORDER BY ST_Distance(position,
                          ST_SetSRID(ST_MakePoint(:longitude, :latitude), 4326)::geography), id
                    LIMIT 1
                    """,
            nativeQuery = true)
    Optional<Long> findNearestWithin(
            @Param("latitude") double latitude,
            @Param("longitude") double longitude,
            @Param("meters") double meters);
}
