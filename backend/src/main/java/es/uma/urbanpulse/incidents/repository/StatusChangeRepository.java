package es.uma.urbanpulse.incidents.repository;

import es.uma.urbanpulse.incidents.entity.StatusChange;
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
}
