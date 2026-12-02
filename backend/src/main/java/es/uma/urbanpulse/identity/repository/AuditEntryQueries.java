package es.uma.urbanpulse.identity.repository;

import es.uma.urbanpulse.identity.entity.AuditAction;
import es.uma.urbanpulse.identity.entity.AuditEntry;
import java.time.Instant;
import java.util.Set;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;

/**
 * Read-only queries of the {@code audit_entry} view that a derived query cannot express, because
 * each filter may be absent. Spring Data adds {@link AuditEntryQueriesImpl} to {@link
 * AuditEntryRepository}.
 */
public interface AuditEntryQueries {

    /**
     * One page of the entries that match every filter given, with their actor loaded in the same
     * query. A {@code null} value or an empty set does not filter.
     *
     * @param from only entries at or after this instant
     * @param to only entries before this instant
     * @param actorId only entries made by this user
     * @param actions only entries of one of these actions
     * @param incidentId only entries about this incident
     * @param page the page, ordered by the properties of {@link AuditEntry} its sort names
     */
    Page<AuditEntry> findMatching(
            Instant from,
            Instant to,
            UUID actorId,
            Set<AuditAction> actions,
            UUID incidentId,
            Pageable page);
}
