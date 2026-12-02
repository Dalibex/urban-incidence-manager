package es.uma.urbanpulse.identity.controller;

import es.uma.urbanpulse.identity.entity.AuditAction;
import es.uma.urbanpulse.identity.service.AuditEntryFilter;
import es.uma.urbanpulse.shared.web.MalformedRequestException;
import es.uma.urbanpulse.shared.web.QueryParameters;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.util.MultiValueMap;

/**
 * The checks of the filters that {@code listAuditEntries} and {@code getAuditStatistics} share, so
 * both endpoints refuse the same requests.
 */
final class AuditEntryFilters {

    private AuditEntryFilters() {}

    /**
     * @param known every query parameter of the operation; any other one is a 400
     * @param single the ones that may not repeat
     */
    static AuditEntryFilter of(
            MultiValueMap<String, String> parameters,
            Set<String> known,
            Set<String> single,
            OffsetDateTime from,
            OffsetDateTime to,
            UUID actorId,
            List<AuditAction> action,
            UUID incidentId) {
        QueryParameters.requireKnownAndFilled(parameters, known);
        QueryParameters.requireSingle(parameters, single);
        // Spring splits one value at its commas and turns an empty piece into null, so
        // ?action=CREATE_USER, would reach Set.copyOf as [CREATE_USER, null] and end in a 500.
        if (action != null && action.contains(null)) {
            throw new MalformedRequestException("The parameter action has an empty value.");
        }
        return new AuditEntryFilter(
                storable("from", from),
                storable("to", to),
                actorId,
                action == null ? Set.of() : Set.copyOf(action),
                incidentId);
    }

    private static Instant storable(String name, OffsetDateTime value) {
        return QueryParameters.requireStorable(name, value == null ? null : value.toInstant());
    }
}
