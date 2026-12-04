package es.uma.urbanpulse.incidents.repository;

import es.uma.urbanpulse.incidents.entity.Incident;
import jakarta.persistence.LockModeType;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface IncidentRepository
        extends JpaRepository<Incident, Long>,
                JpaSpecificationExecutor<Incident>,
                IncidentPositionRepository,
                IncidentStatisticsRepository {

    /**
     * A page of incidents with their category and location in the same query, so listing has no
     * N+1.
     */
    @Override
    @EntityGraph(attributePaths = {"category", "location"})
    Page<Incident> findAll(Specification<Incident> spec, Pageable pageable);

    /**
     * One incident with its category and location in the same query. The location is the inverse
     * side of a one-to-one, which Hibernate always loads, so without the graph it is a second
     * query.
     */
    @Override
    @EntityGraph(attributePaths = {"category", "location"})
    Optional<Incident> findOne(Specification<Incident> spec);

    /**
     * Makes PostgreSQL plan every statement of the current transaction for the values bound to it,
     * never with a generic plan, until the transaction ends. The text search (#266) needs it: a
     * generic plan cannot see the text, and walks the whole date index for one no incident has.
     *
     * @return the new value of the setting
     */
    @Query(
            value = "SELECT set_config('plan_cache_mode', 'force_custom_plan', true)",
            nativeQuery = true)
    String planForTheBoundValues();

    /**
     * Locks the incident row until the transaction ends ({@code SELECT ... FOR UPDATE}), so two
     * photos added at once are checked against the limit one after the other, and a status change
     * waits for the photo or the photo sees the new status (#275).
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<Incident> findLockedByPublicId(UUID publicId);

    /**
     * Locks the incident row until the transaction ends, by its key, as {@link
     * #findLockedByPublicId}: a photo added to a citizen's report locks the incident the report
     * belongs to now (ADR-0029).
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select i from Incident i where i.id = :id")
    Optional<Incident> findLockedById(@Param("id") Long id);

    /**
     * The id and title of some incidents, in one query and without loading them: an entity would
     * also load its location, one query per incident. For the labels of the audit log (#41).
     */
    @Query("select i.publicId as id, i.title as title from Incident i where i.publicId in :ids")
    List<Title> findTitlesByPublicIdIn(@Param("ids") Collection<UUID> ids);

    /**
     * The id and title of the incidents in {@code IN_PROGRESS} whose active assignment is the
     * technician's, by title. Only that technician can resolve them (ADR-0020), so the account may
     * not be disabled or lose its role while there is one (#274). It uses {@code
     * ix_assignment_active_technician}.
     */
    @Query(
            "select i.publicId as id, i.title as title from Incident i join i.assignments a"
                    + " where a.technician.id = :technicianId and a.isActive = true"
                    + " and i.status = es.uma.urbanpulse.incidents.entity.IncidentStatus.IN_PROGRESS"
                    + " order by i.title, i.id")
    List<Title> findTitlesInProgressFor(@Param("technicianId") Long technicianId);

    /**
     * The incidents the incident {@code incidentId} may be merged into (ADR-0029, #337): one of
     * {@code statuses}, other than itself, whose position is at most {@code distanceMeters} from
     * its own and which was reported at most {@code windowSeconds} before or after it; the closest
     * first, then the oldest report, then by key, at most {@code limit}.
     *
     * <p>{@code ST_DWithin} on the geography is served by the GiST index of V3 ({@code
     * ix_location_coordinates}), so the query reads only the locations near the incident, not the
     * whole table (docs/datasets.md, "Merge Suggestions"). The distance is on the WGS 84 spheroid,
     * as {@code ST_DWithin} measures it.
     */
    @Query(
            value =
                    """
                    SELECT candidate.id AS id,
                           ST_Distance(candidate_location.coordinates, own_location.coordinates)
                               AS "distanceMeters"
                    FROM incident own
                    JOIN location own_location ON own_location.incident_id = own.id
                    JOIN location candidate_location
                        ON ST_DWithin(candidate_location.coordinates, own_location.coordinates,
                                      :distanceMeters)
                    JOIN incident candidate ON candidate.id = candidate_location.incident_id
                    WHERE own.id = :incidentId
                      AND candidate.id <> own.id
                      AND candidate.status IN (:statuses)
                      AND candidate.reported_at
                          BETWEEN own.reported_at - make_interval(secs => :windowSeconds)
                              AND own.reported_at + make_interval(secs => :windowSeconds)
                    ORDER BY 2, candidate.reported_at, candidate.id
                    LIMIT :limit
                    """,
            nativeQuery = true)
    List<MergeCandidate> findMergeCandidates(
            @Param("incidentId") Long incidentId,
            @Param("statuses") Collection<String> statuses,
            @Param("distanceMeters") double distanceMeters,
            @Param("windowSeconds") long windowSeconds,
            @Param("limit") int limit);

    /** An incident a merge suggestion lists, by key, and how far it is in metres. */
    interface MergeCandidate {
        Long getId();

        double getDistanceMeters();
    }

    /**
     * Some incidents by key, with their category and location in the same query, for the merge
     * suggestions.
     */
    @EntityGraph(attributePaths = {"category", "location"})
    List<Incident> findByIdIn(Collection<Long> ids);

    /** The public id and title of an incident. */
    interface Title {
        UUID getId();

        String getTitle();
    }
}
