package es.uma.urbanpulse.incidents.repository;

import es.uma.urbanpulse.incidents.dto.IncidentPositionResponse;
import es.uma.urbanpulse.incidents.entity.Incident;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.domain.Specification;

/** The positions of incidents for the map, read as a projection instead of whole entities. */
public interface IncidentPositionRepository {

    /**
     * One page of the positions of the incidents that match, by id descending only, whatever the
     * order of {@code page}: the id grows with each incident, so the newest come first.
     */
    Page<IncidentPositionResponse> findPositions(Specification<Incident> spec, Pageable page);
}
