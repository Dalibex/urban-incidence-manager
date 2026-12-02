package es.uma.urbanpulse.geospatial.repository;

import es.uma.urbanpulse.geospatial.entity.BoundaryKind;
import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * The district and neighbourhood of a position, from the copy of the official boundaries in the
 * tables {@code boundary_file} and {@code boundary} (#59, ADR-0028), in native SQL because they are
 * PostGIS queries. Every method runs inside the transaction of its caller.
 *
 * <p>A position on the line between two polygons is covered by both: the one with the lowest number
 * wins, so the same position always gets the same name.
 */
@Repository
public class LocationDistrictRepository {

    /**
     * Whether both files have a copy: until then a district and its neighbourhood cannot be told.
     */
    private static final String BOTH_LOADED =
            """
            EXISTS (SELECT 1 FROM boundary_file WHERE kind = 'DISTRICT')
            AND EXISTS (SELECT 1 FROM boundary_file WHERE kind = 'NEIGHBOURHOOD')\
            """;

    private final JdbcClient jdbc;

    public LocationDistrictRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * The polygons that cover a position, in WGS 84 decimal degrees.
     *
     * @param longitude x
     * @param latitude y
     */
    public CoveringBoundaries findCovering(double longitude, double latitude) {
        var point = "ST_SetSRID(ST_MakePoint(:longitude, :latitude), 4326)";
        return jdbc.sql(
                        "SELECT "
                                + BOTH_LOADED
                                + " AS loaded, "
                                + coveringName(BoundaryKind.DISTRICT, point)
                                + " AS district, "
                                + coveringName(BoundaryKind.NEIGHBOURHOOD, point)
                                + " AS neighbourhood")
                .param("longitude", longitude)
                .param("latitude", latitude)
                .query(
                        (rs, rowNumber) ->
                                new CoveringBoundaries(
                                        rs.getBoolean("loaded"),
                                        rs.getString("district"),
                                        rs.getString("neighbourhood")))
                .single();
    }

    /** The names of the district polygons in use, each once and ordered by name. */
    public List<String> findDistrictNames() {
        return jdbc.sql(
                        """
                        SELECT DISTINCT b.name
                        FROM boundary b JOIN boundary_file f ON f.id = b.boundary_file_id
                        WHERE f.kind = 'DISTRICT'
                        ORDER BY b.name
                        """)
                .query(String.class)
                .list();
    }

    /**
     * Resolves up to {@code batchSize} {@code PENDING} locations, the oldest rows first, once both
     * files have a copy: {@code AVAILABLE} with its district, and its neighbourhood when one covers
     * it, or {@code OUTSIDE_AREA}. Only a {@code PENDING} row changes, so a district already set is
     * never changed and, with two runs at the same time, the second finds nothing left to write.
     *
     * @return how many locations it resolved; 0 while a file has no copy or none is pending
     */
    public int resolvePending(int batchSize) {
        var point = "p.coordinates::geometry";
        return jdbc.sql(
                        """
                        UPDATE location l
                        SET district_status = CASE WHEN r.district IS NULL THEN 'OUTSIDE_AREA'
                                                   ELSE 'AVAILABLE' END,
                            district        = r.district,
                            neighborhood    = CASE WHEN r.district IS NULL THEN NULL
                                                   ELSE r.neighbourhood END
                        FROM (SELECT p.id, {district} AS district, {neighbourhood} AS neighbourhood
                              FROM location p
                              WHERE p.district_status = 'PENDING' AND {bothLoaded}
                              ORDER BY p.id
                              LIMIT :batchSize) r
                        WHERE l.id = r.id
                          AND l.district_status = 'PENDING'
                        """
                                .replace("{district}", coveringName(BoundaryKind.DISTRICT, point))
                                .replace(
                                        "{neighbourhood}",
                                        coveringName(BoundaryKind.NEIGHBOURHOOD, point))
                                .replace("{bothLoaded}", BOTH_LOADED))
                .param("batchSize", batchSize)
                .update();
    }

    // The kind is an enum constant, never a value from a request, so it can be written into the
    // SQL.
    private static String coveringName(BoundaryKind kind, String point) {
        return """
               (SELECT b.name
                FROM boundary b JOIN boundary_file f ON f.id = b.boundary_file_id
                WHERE f.kind = '{kind}' AND ST_Covers(b.geometry, {point})
                ORDER BY b.number
                LIMIT 1)\
               """
                .replace("{kind}", kind.name())
                .replace("{point}", point);
    }

    /**
     * @param loaded whether both files have a copy
     * @param district the district that covers the position; {@code null} when none does
     * @param neighbourhood the neighbourhood that covers it; {@code null} when none does
     */
    public record CoveringBoundaries(boolean loaded, String district, String neighbourhood) {}
}
