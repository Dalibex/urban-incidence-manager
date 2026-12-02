package es.uma.urbanpulse.identity.repository;

import es.uma.urbanpulse.identity.entity.AuditAction;
import es.uma.urbanpulse.identity.entity.AuditEntry;
import es.uma.urbanpulse.identity.entity.AuditTargetType;
import jakarta.persistence.EntityManager;
import jakarta.persistence.criteria.CriteriaBuilder;
import jakarta.persistence.criteria.Predicate;
import jakarta.persistence.criteria.Root;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Set;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.query.QueryUtils;
import org.springframework.data.support.PageableExecutionUtils;

/** The Criteria API implementation of {@link AuditEntryQueries}; it only reads. */
class AuditEntryQueriesImpl implements AuditEntryQueries {

    private final EntityManager entityManager;

    AuditEntryQueriesImpl(EntityManager entityManager) {
        this.entityManager = entityManager;
    }

    @Override
    public Page<AuditEntry> findMatching(
            Instant from,
            Instant to,
            UUID actorId,
            Set<AuditAction> actions,
            UUID incidentId,
            Pageable page) {
        var cb = entityManager.getCriteriaBuilder();

        var query = cb.createQuery(AuditEntry.class);
        var entry = query.from(AuditEntry.class);
        // The fetch join loads the actors with the page, so their names cost no query per row.
        entry.fetch("actor");
        query.select(entry)
                .where(conditions(cb, entry, from, to, actorId, actions, incidentId))
                .orderBy(QueryUtils.toOrders(page.getSort(), entry, cb));
        var content =
                entityManager
                        .createQuery(query)
                        .setFirstResult(Math.toIntExact(page.getOffset()))
                        .setMaxResults(page.getPageSize())
                        .getResultList();

        // Counted apart and without the fetch join, which a count query does not allow.
        var countQuery = cb.createQuery(Long.class);
        var counted = countQuery.from(AuditEntry.class);
        countQuery
                .select(cb.count(counted))
                .where(conditions(cb, counted, from, to, actorId, actions, incidentId));
        return PageableExecutionUtils.getPage(
                content, page, () -> entityManager.createQuery(countQuery).getSingleResult());
    }

    private static Predicate[] conditions(
            CriteriaBuilder cb,
            Root<AuditEntry> entry,
            Instant from,
            Instant to,
            UUID actorId,
            Set<AuditAction> actions,
            UUID incidentId) {
        var conditions = new ArrayList<Predicate>();
        if (from != null) {
            conditions.add(
                    cb.greaterThanOrEqualTo(entry.get("instant"), from.atOffset(ZoneOffset.UTC)));
        }
        if (to != null) {
            conditions.add(cb.lessThan(entry.get("instant"), to.atOffset(ZoneOffset.UTC)));
        }
        if (actorId != null) {
            conditions.add(cb.equal(entry.get("actor").get("publicId"), actorId));
        }
        if (actions != null && !actions.isEmpty()) {
            conditions.add(entry.get("action").in(actions));
        }
        if (incidentId != null) {
            conditions.add(cb.equal(entry.get("targetType"), AuditTargetType.INCIDENT));
            conditions.add(cb.equal(entry.get("targetId"), incidentId));
        }
        return conditions.toArray(Predicate[]::new);
    }
}
