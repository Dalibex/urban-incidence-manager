package es.uma.urbanpulse.urbancontext.repository;

import es.uma.urbanpulse.urbancontext.entity.WeatherGridPoint;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface WeatherGridPointRepository extends JpaRepository<WeatherGridPoint, Long> {

    /** The 20 points of the grid, in the order of the migration that seeds them. */
    List<WeatherGridPoint> findAllByOrderByIdAsc();
}
