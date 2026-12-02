package es.uma.urbanpulse.urbancontext.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import org.locationtech.jts.geom.Point;

/**
 * A point of the weather grid of Málaga (ADR-0028). The points are seeded by a migration and never
 * written by the application.
 */
@Entity
@Table(name = "weather_grid_point")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class WeatherGridPoint {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false, columnDefinition = "geography(Point,4326)")
    private Point position;

    /** WGS 84, in degrees. */
    public double latitude() {
        return position.getY();
    }

    /** WGS 84, in degrees. */
    public double longitude() {
        return position.getX();
    }
}
