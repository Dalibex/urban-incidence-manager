package es.uma.urbanpulse.geospatial.repository;

import es.uma.urbanpulse.geospatial.entity.BoundaryKind;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * The tables {@code boundary_file} and {@code boundary} (ADR-0028), in native SQL: the geometry
 * comes as GeoJSON and PostGIS reads it ({@code ST_GeomFromGeoJSON}), so no JTS geometry is built
 * in Java. Every method runs inside the transaction of its caller.
 */
@Repository
public class BoundaryRepository {

    private final JdbcClient jdbc;

    public BoundaryRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * Waits until no other transaction is changing the file of this kind, and holds the lock until
     * the current transaction ends. An advisory lock and not a row lock, because before the first
     * load there is no row to lock.
     */
    public void lockKind(BoundaryKind kind) {
        jdbc.sql("SELECT pg_advisory_xact_lock(hashtext(:key))")
                .param("key", "boundary_file:" + kind.name())
                .query((rs, rowNumber) -> rs.getObject(1))
                .single();
    }

    public Optional<StoredBoundaryFile> findFile(BoundaryKind kind) {
        return jdbc.sql(
                        """
                        SELECT f.kind, f.source_url, f.etag, f.last_modified, f.content_hash,
                               f.loaded_at, f.checked_at,
                               (SELECT count(*) FROM boundary b WHERE b.boundary_file_id = f.id)
                                   AS polygon_count
                        FROM boundary_file f
                        WHERE f.kind = :kind
                        """)
                .param("kind", kind.name())
                .query(BoundaryRepository::storedFile)
                .optional();
    }

    /**
     * Writes the metadata of the file of this kind, creating its row the first time, and leaves its
     * polygons as they are.
     *
     * @return the key of its row
     */
    public long saveFile(
            BoundaryKind kind,
            String sourceUrl,
            String etag,
            Instant lastModified,
            String contentHash,
            Instant loadedAt,
            Instant checkedAt) {
        return jdbc.sql(
                        """
                        INSERT INTO boundary_file (kind, source_url, etag, last_modified,
                                                   content_hash, loaded_at, checked_at)
                        VALUES (:kind, :sourceUrl, :etag, :lastModified, :contentHash, :loadedAt,
                                :checkedAt)
                        ON CONFLICT (kind) DO UPDATE
                        SET source_url = EXCLUDED.source_url, etag = EXCLUDED.etag,
                            last_modified = EXCLUDED.last_modified,
                            content_hash = EXCLUDED.content_hash, loaded_at = EXCLUDED.loaded_at,
                            checked_at = EXCLUDED.checked_at
                        RETURNING id
                        """)
                .param("kind", kind.name())
                .param("sourceUrl", sourceUrl)
                .param("etag", etag)
                .param("lastModified", utc(lastModified))
                .param("contentHash", contentHash)
                .param("loadedAt", utc(loadedAt))
                .param("checkedAt", utc(checkedAt))
                .query(Long.class)
                .single();
    }

    /**
     * Records a check that found the same content: what the portal now says about the file and the
     * instant of the check. The polygons and {@code loaded_at} stay.
     *
     * @return whether the file of this kind exists
     */
    public boolean recordCheck(
            BoundaryKind kind,
            String sourceUrl,
            String etag,
            Instant lastModified,
            Instant checkedAt) {
        return jdbc.sql(
                                """
                                UPDATE boundary_file
                                SET source_url = :sourceUrl, etag = :etag,
                                    last_modified = :lastModified,
                                    checked_at = GREATEST(checked_at, :checkedAt)
                                WHERE kind = :kind
                                """)
                        .param("kind", kind.name())
                        .param("sourceUrl", sourceUrl)
                        .param("etag", etag)
                        .param("lastModified", utc(lastModified))
                        .param("checkedAt", utc(checkedAt))
                        .update()
                > 0;
    }

    /**
     * Records a check the portal answered with {@code 304 Not Modified}: only its instant.
     *
     * @return whether the file of this kind exists
     */
    public boolean recordNotModified(BoundaryKind kind, Instant checkedAt) {
        return jdbc.sql(
                                """
                                UPDATE boundary_file
                                SET checked_at = GREATEST(checked_at, :checkedAt)
                                WHERE kind = :kind
                                """)
                        .param("kind", kind.name())
                        .param("checkedAt", utc(checkedAt))
                        .update()
                > 0;
    }

    public void deletePolygons(long fileId) {
        jdbc.sql("DELETE FROM boundary WHERE boundary_file_id = :fileId")
                .param("fileId", fileId)
                .update();
    }

    /**
     * Stores one polygon. The geometry is a GeoJSON {@code Polygon} or {@code MultiPolygon} in
     * EPSG:4326; it is kept as a two-dimensional {@code MultiPolygon}.
     */
    public void insertPolygon(long fileId, int number, String name, String geoJsonGeometry) {
        jdbc.sql(
                        """
                        INSERT INTO boundary (boundary_file_id, number, name, geometry)
                        VALUES (:fileId, :number, :name,
                                ST_Multi(ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON(:geometry), 4326))))
                        """)
                .param("fileId", fileId)
                .param("number", number)
                .param("name", name)
                .param("geometry", geoJsonGeometry)
                .update();
    }

    private static StoredBoundaryFile storedFile(ResultSet rs, int rowNumber) throws SQLException {
        return new StoredBoundaryFile(
                BoundaryKind.valueOf(rs.getString("kind")),
                rs.getString("source_url"),
                rs.getString("etag"),
                instant(rs.getTimestamp("last_modified")),
                rs.getString("content_hash"),
                instant(rs.getTimestamp("loaded_at")),
                instant(rs.getTimestamp("checked_at")),
                rs.getInt("polygon_count"));
    }

    private static Instant instant(Timestamp timestamp) {
        return timestamp == null ? null : timestamp.toInstant();
    }

    private static OffsetDateTime utc(Instant instant) {
        return instant == null ? null : instant.atOffset(ZoneOffset.UTC);
    }
}
