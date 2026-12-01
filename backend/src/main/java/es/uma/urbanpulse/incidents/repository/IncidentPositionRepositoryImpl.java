package es.uma.urbanpulse.incidents.repository;

import es.uma.urbanpulse.incidents.dto.IncidentPositionResponse;
import es.uma.urbanpulse.incidents.entity.Incident;
import es.uma.urbanpulse.incidents.entity.IncidentStatus;
import es.uma.urbanpulse.incidents.entity.Priority;
import jakarta.persistence.EntityManager;
import jakarta.persistence.Tuple;
import jakarta.persistence.criteria.JoinType;
import java.util.UUID;
import org.locationtech.jts.geom.Point;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.data.support.PageableExecutionUtils;

/**
 * Spring Data picks it up by its name as the implementation of {@link IncidentPositionRepository}.
 */
class IncidentPositionRepositoryImpl implements IncidentPositionRepository {

    private final EntityManager entityManager;

    IncidentPositionRepositoryImpl(EntityManager entityManager) {
        this.entityManager = entityManager;
    }

    @Override
    public Page<IncidentPositionResponse> findPositions(
            Specification<Incident> spec, Pageable page) {
        var cb = entityManager.getCriteriaBuilder();
        var query = cb.createTupleQuery();
        var incident = query.from(Incident.class);
        // The same path as the bounding box uses, so Hibernate joins the location only once.
        var coordinates = incident.get("location").get("coordinates");
        // Left, so an incident without category is still drawn. The API publishes the category by
        // its public id, which only the category row holds (#369).
        var category = incident.join("category", JoinType.LEFT);

        query.multiselect(
                        incident.get("publicId").alias("id"),
                        incident.get("status").alias("status"),
                        category.get("publicId").alias("categoryId"),
                        incident.get("priority").alias("priority"),
                        coordinates.alias("coordinates"))
                .where(spec.toPredicate(incident, query, cb))
                // Newest first, so a client that stops before the last page keeps the newest.
                .orderBy(cb.desc(incident.get("id")));
        var content =
                entityManager
                        .createQuery(query)
                        .setFirstResult(Math.toIntExact(page.getOffset()))
                        .setMaxResults(page.getPageSize())
                        .getResultList()
                        .stream()
                        .map(IncidentPositionRepositoryImpl::toPosition)
                        .toList();

        // Counted on its own root, without the select and the order, and only when the page does
        // not already tell the total.
        var countQuery = cb.createQuery(Long.class);
        var counted = countQuery.from(Incident.class);
        countQuery.select(cb.count(counted)).where(spec.toPredicate(counted, countQuery, cb));
        return PageableExecutionUtils.getPage(
                content, page, () -> entityManager.createQuery(countQuery).getSingleResult());
    }

    private static IncidentPositionResponse toPosition(Tuple row) {
        // A JTS point keeps x = longitude, y = latitude.
        var point = row.get("coordinates", Point.class);
        return new IncidentPositionResponse(
                row.get("id", UUID.class),
                row.get("status", IncidentStatus.class),
                row.get("categoryId", UUID.class),
                row.get("priority", Priority.class),
                point.getY(),
                point.getX());
    }
}
