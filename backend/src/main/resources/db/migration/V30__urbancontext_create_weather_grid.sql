-- The weather grid of Málaga (#451, ADR-0028): the points whose weather the backend asks for every
-- run, and the reading of each point at each 15-minute step.
--
-- The points are those of the lattice of multiples of 0.045 degrees (origin 0,0) that fall inside
-- the municipality of Málaga, which is the union of the 11 polygons of the portal dataset
-- "Distrito Municipal" (da_cartografiaDistritoMunicipal-4326.geojson, downloaded 2026-12-01).
-- No position inside the municipality is farther than 5.63 km from its nearest point, so every one
-- is within the 6 km of ADR-0028. Changing the grid is a new migration, never an edit of this one.
--
-- No public_id: no id of these tables leaves the database. No spatial index on the points: 20 rows.

CREATE TABLE weather_grid_point (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    position geography(Point, 4326) NOT NULL,
    CONSTRAINT uq_weather_grid_point_position UNIQUE (position)
);

-- Number, latitude, longitude; the number gives the order of the ids (ST_MakePoint takes
-- longitude first).
INSERT INTO weather_grid_point (position)
SELECT ST_SetSRID(ST_MakePoint(p.longitude, p.latitude), 4326)::geography
FROM (VALUES
          (1, 36.855, -4.365),
          (2, 36.855, -4.320),
          (3, 36.810, -4.455),
          (4, 36.810, -4.410),
          (5, 36.810, -4.365),
          (6, 36.810, -4.320),
          (7, 36.765, -4.545),
          (8, 36.765, -4.500),
          (9, 36.765, -4.455),
          (10, 36.765, -4.410),
          (11, 36.765, -4.365),
          (12, 36.765, -4.320),
          (13, 36.720, -4.545),
          (14, 36.720, -4.500),
          (15, 36.720, -4.455),
          (16, 36.720, -4.410),
          (17, 36.720, -4.365),
          (18, 36.720, -4.320),
          (19, 36.675, -4.500),
          (20, 36.675, -4.455)
     ) AS p (position_order, latitude, longitude)
ORDER BY p.position_order;

-- A value the source did not send stays null: unknown is not zero.
CREATE TABLE weather_grid_reading (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    grid_point_id bigint NOT NULL,
    step timestamptz NOT NULL,
    weather_code integer,
    wind_speed_kmh double precision,
    precipitation_mm double precision,
    stored_at timestamptz NOT NULL,
    CONSTRAINT fk_weather_grid_reading_grid_point FOREIGN KEY (grid_point_id)
        REFERENCES weather_grid_point (id),
    CONSTRAINT uq_weather_grid_reading_point_step UNIQUE (grid_point_id, step),
    CONSTRAINT ck_weather_grid_reading_step_quarter_hour
        CHECK (mod(extract(epoch FROM step), 900) = 0),
    CONSTRAINT ck_weather_grid_reading_measures_not_negative
        CHECK ((wind_speed_kmh IS NULL OR wind_speed_kmh >= 0)
            AND (precipitation_mm IS NULL OR precipitation_mm >= 0))
);
