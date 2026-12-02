package es.uma.urbanpulse.urbancontext.entity;

import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import java.time.Instant;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

/**
 * The weather forecast for one grid point at one 15-minute step. Each value is {@code null} when
 * the source did not send it: unknown is not zero. Written only by the upsert of its repository.
 */
@Entity
@Table(name = "weather_grid_reading")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class WeatherGridReading {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "grid_point_id", nullable = false)
    private WeatherGridPoint point;

    private Instant step;

    private Integer weatherCode;

    private Double windSpeedKmh;

    private Double precipitationMm;

    private Instant storedAt;
}
