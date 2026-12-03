package es.uma.urbanpulse.identity.controller;

import es.uma.urbanpulse.identity.dto.AuditStatisticsResponse;
import es.uma.urbanpulse.identity.entity.AuditAction;
import es.uma.urbanpulse.identity.service.AuditStatisticsQueryService;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * {@code getAuditStatistics}: the aggregates of the audit dashboard for the same filters as the
 * audit log (#358).
 */
@RestController
@RequestMapping("/api/v1/audit-statistics")
class AuditStatisticsController {

    // Every query parameter of getAuditStatistics in the contract; any other one is a 400. Only
    // action may repeat. There is no paging and no sort: the response is a fixed set of aggregates.
    private static final Set<String> KNOWN_PARAMETERS =
            Set.of("from", "to", "actorId", "action", "incidentId");
    private static final Set<String> SINGLE_PARAMETERS =
            Set.of("from", "to", "actorId", "incidentId");

    private final AuditStatisticsQueryService statistics;

    AuditStatisticsController(AuditStatisticsQueryService statistics) {
        this.statistics = statistics;
    }

    @GetMapping
    AuditStatisticsResponse get(
            @RequestParam MultiValueMap<String, String> parameters,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME)
                    OffsetDateTime from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME)
                    OffsetDateTime to,
            @RequestParam(required = false) UUID actorId,
            @RequestParam(required = false) List<AuditAction> action,
            @RequestParam(required = false) UUID incidentId) {
        return statistics.statistics(
                AuditEntryFilters.of(
                        parameters,
                        KNOWN_PARAMETERS,
                        SINGLE_PARAMETERS,
                        from,
                        to,
                        actorId,
                        action,
                        incidentId));
    }
}
