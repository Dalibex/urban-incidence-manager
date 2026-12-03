package es.uma.urbanpulse.incidents.repository;

import es.uma.urbanpulse.incidents.entity.StatusChange;
import java.util.List;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface StatusChangeRepository extends JpaRepository<StatusChange, Long> {

    /**
     * One page of the history of an incident, in the order of {@code page}, with each actor in the
     * same query. The entries a citizen may not see are filtered here and not after reading, so
     * every page is full and the count is right.
     *
     * @param citizenView {@code true} to leave out the entries that are not visible to the citizen
     */
    @Query(
            value =
                    """
                    select s from StatusChange s join fetch s.actor
                    where s.incident.id = :incidentId
                      and (:citizenView = false or s.visibleToCitizen = true)
                    """,
            // Without the fetch join, which a count query does not allow.
            countQuery =
                    """
                    select count(s) from StatusChange s
                    where s.incident.id = :incidentId
                      and (:citizenView = false or s.visibleToCitizen = true)
                    """)
    Page<StatusChange> findHistory(Long incidentId, boolean citizenView, Pageable page);

    /**
     * Every entry of an incident the citizen sees, oldest first with the id breaking ties, with
     * each actor in the same query: the timeline of a report reads it for each incident the report
     * belonged to (ADR-0029), and pages the joined timeline itself.
     */
    @Query(
            """
            select s from StatusChange s join fetch s.actor
            where s.incident.id = :incidentId and s.visibleToCitizen = true
            order by s.instant asc, s.id asc
            """)
    List<StatusChange> findVisibleToCitizen(Long incidentId);
}
