package es.uma.urbanpulse.identity.repository;

import es.uma.urbanpulse.identity.entity.AuditEntry;
import java.util.UUID;
import org.springframework.data.repository.Repository;

/**
 * Read-only on purpose: it extends {@link Repository} and only has the filtered listing of {@link
 * AuditEntryQueries}, so no write method exists for the {@code audit_entry} view.
 */
public interface AuditEntryRepository extends Repository<AuditEntry, UUID>, AuditEntryQueries {}
