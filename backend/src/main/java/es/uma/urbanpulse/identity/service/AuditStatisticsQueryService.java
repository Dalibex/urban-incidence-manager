package es.uma.urbanpulse.identity.service;

import es.uma.urbanpulse.identity.dto.AuditDayCount;
import es.uma.urbanpulse.identity.dto.AuditStatisticsResponse;
import es.uma.urbanpulse.identity.dto.AuditStatusTime;
import es.uma.urbanpulse.identity.repository.AuditStatisticsQueries;
import java.util.Comparator;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Reads the aggregates of the audit dashboard (#358). {@code ApiAuthorizationRules} lets only
 * administrators and auditors reach it.
 */
@Service
public class AuditStatisticsQueryService {

    private static final Comparator<AuditDayCount> BY_DAY_THEN_ACTION =
            Comparator.comparing(AuditDayCount::day).thenComparing(AuditDayCount::action);
    private static final Comparator<AuditStatusTime> BY_LIFECYCLE =
            Comparator.comparing(AuditStatusTime::status);

    private final AuditStatisticsQueries queries;

    AuditStatisticsQueryService(AuditStatisticsQueries queries) {
        this.queries = queries;
    }

    /**
     * The aggregates of the entries that match {@code filter}. The figures are separate queries,
     * and a snapshot keeps an entry written in between from showing in one and not in another,
     * which would make {@code byDay} stop adding up to {@code total}.
     */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public AuditStatisticsResponse statistics(AuditEntryFilter filter) {
        var counters = queries.rejectedAndReopened(filter);
        return new AuditStatisticsResponse(
                queries.total(filter),
                queries.byDay(filter).stream().sorted(BY_DAY_THEN_ACTION).toList(),
                queries.byActor(filter),
                queries.timeInStatus(filter).stream().sorted(BY_LIFECYCLE).toList(),
                counters.rejected(),
                counters.reopened());
    }
}
