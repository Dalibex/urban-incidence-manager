package es.uma.urbanpulse.identity.repository;

import es.uma.urbanpulse.identity.dto.AuditActorCount;
import es.uma.urbanpulse.identity.dto.AuditDayCount;
import es.uma.urbanpulse.identity.dto.AuditEntryResponse;
import es.uma.urbanpulse.identity.dto.AuditStatusTime;
import es.uma.urbanpulse.identity.entity.AuditAction;
import es.uma.urbanpulse.identity.service.AuditEntryFilter;
import es.uma.urbanpulse.incidents.entity.IncidentStatus;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * The aggregate queries of the audit dashboard (#358), in native SQL: JPQL has no window functions
 * or percentiles, and counting in Java would load every entry of the period. Every query starts
 * from the same {@code matching} entries, the ones of {@code GET /audit-entries} for the same
 * filters, and none reads {@code details}, which the view builds as jsonb for each row. It writes
 * nothing.
 *
 * <p>The filters are one condition each, added only when present, and every value is bound: no text
 * of the request reaches the SQL. The callers read them in one transaction, so the figures come
 * from one snapshot.
 */
@Repository
public class AuditStatisticsQueries {

    private static final String MATCHING =
            """
            matching AS (
                SELECT e.public_id, e.instant, e.actor_id, e.action, e.target_id,
                       u.public_id AS actor_public_id, u.name AS actor_name
                FROM audit_entry e JOIN users u ON u.id = e.actor_id
                {where})
            """;

    // The day is read in Málaga, not in UTC: a change at 00:30 there counts on its own day.
    private static final String BY_DAY =
            """
            SELECT (instant AT TIME ZONE 'Europe/Madrid')::date AS day, action, count(*) AS count
            FROM matching
            GROUP BY day, action
            """;

    private static final String BY_ACTOR =
            """
            SELECT actor_public_id, actor_name, count(*) AS count
            FROM matching
            GROUP BY actor_public_id, actor_name
            ORDER BY count DESC, actor_name, actor_public_id
            LIMIT 10
            """;

    private static final String REJECTED_AND_REOPENED =
            """
            SELECT count(DISTINCT sc.incident_id) FILTER (WHERE sc.new_status = 'REJECTED')
                       AS rejected,
                   count(DISTINCT sc.incident_id) FILTER (WHERE sc.new_status = 'REOPENED')
                       AS reopened
            FROM matching m JOIN status_change sc ON sc.public_id = m.public_id
            WHERE m.action = 'CHANGE_INCIDENT_STATUS'
              AND sc.new_status IN ('REJECTED', 'REOPENED')
            """;

    // A stay is measured over the whole history of the incident, whatever the filters, and counts
    // when the change that ends it matches. So the window reads every change of the incidents in
    // `ending`, and the filter on incident_id sits inside `history`, before the window, so the
    // other incidents are never read. A request for information keeps REPORTED, a reassignment
    // keeps ASSIGNED and the reports merged into an incident keep its status (ADR-0029), so none
    // of them ends or starts a stay. The last change of an incident has no
    // next one: it is an open stay and drops out by itself.
    private static final String TIME_IN_STATUS =
            """
            , ending AS (
                SELECT sc.incident_id, sc.public_id
                FROM status_change sc JOIN matching m ON m.public_id = sc.public_id
                WHERE m.action IN ('CHANGE_INCIDENT_STATUS', 'ASSIGN_INCIDENT')),
            history AS (
                SELECT sc.new_status, sc.instant,
                       LEAD(sc.instant) OVER w AS next_instant,
                       LEAD(sc.public_id) OVER w AS next_public_id
                FROM status_change sc
                WHERE sc.incident_id IN (SELECT incident_id FROM ending)
                  AND (sc.associated_data ->> 'action') IS DISTINCT FROM 'INFORMATION_REQUESTED'
                  AND (sc.associated_data ->> 'action') IS DISTINCT FROM 'REPORTS_MERGED'
                  AND NOT (sc.previous_status IS NOT DISTINCT FROM 'ASSIGNED'
                           AND sc.new_status = 'ASSIGNED')
                WINDOW w AS (PARTITION BY sc.incident_id ORDER BY sc.instant, sc.id))
            SELECT new_status, count(*) AS stays,
                   percentile_disc(0.5) WITHIN GROUP (ORDER BY seconds) AS median_seconds,
                   percentile_disc(0.9) WITHIN GROUP (ORDER BY seconds) AS p90_seconds
            FROM (SELECT new_status,
                         floor(extract(epoch FROM next_instant - instant))::bigint AS seconds
                  FROM history
                  WHERE next_public_id IN (SELECT public_id FROM ending)) stays
            GROUP BY new_status
            """;

    private final JdbcClient jdbc;

    public AuditStatisticsQueries(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** The rejected and the reopened incidents among the entries that match. */
    public record StatusCounters(long rejected, long reopened) {}

    public long total(AuditEntryFilter filter) {
        return query(filter, "SELECT count(*) FROM matching").query(Long.class).single();
    }

    /** One row per day and action with entries, in no particular order. */
    public List<AuditDayCount> byDay(AuditEntryFilter filter) {
        return query(filter, BY_DAY)
                .query(
                        (rs, rowNumber) ->
                                new AuditDayCount(
                                        rs.getObject("day", LocalDate.class),
                                        AuditAction.valueOf(rs.getString("action")),
                                        rs.getLong("count")))
                .list();
    }

    /** The 10 actors with the most entries, most first, then by name and id. */
    public List<AuditActorCount> byActor(AuditEntryFilter filter) {
        return query(filter, BY_ACTOR)
                .query(
                        (rs, rowNumber) ->
                                new AuditActorCount(
                                        new AuditEntryResponse.Actor(
                                                rs.getObject("actor_public_id", UUID.class),
                                                rs.getString("actor_name")),
                                        rs.getLong("count")))
                .list();
    }

    public StatusCounters rejectedAndReopened(AuditEntryFilter filter) {
        return query(filter, REJECTED_AND_REOPENED)
                .query(
                        (rs, rowNumber) ->
                                new StatusCounters(rs.getLong("rejected"), rs.getLong("reopened")))
                .single();
    }

    /** One row per status with closed stays, in no particular order. */
    public List<AuditStatusTime> timeInStatus(AuditEntryFilter filter) {
        return query(filter, TIME_IN_STATUS)
                .query(
                        (rs, rowNumber) ->
                                new AuditStatusTime(
                                        IncidentStatus.valueOf(rs.getString("new_status")),
                                        rs.getLong("stays"),
                                        rs.getLong("median_seconds"),
                                        rs.getLong("p90_seconds")))
                .list();
    }

    /** {@code WITH matching AS (...)} for the filter, followed by {@code body}, with its values. */
    private JdbcClient.StatementSpec query(AuditEntryFilter filter, String body) {
        var conditions = new ArrayList<String>();
        var values = new HashMap<String, Object>();
        if (filter.from() != null) {
            conditions.add("e.instant >= :from");
            values.put("from", OffsetDateTime.ofInstant(filter.from(), ZoneOffset.UTC));
        }
        if (filter.to() != null) {
            conditions.add("e.instant < :to");
            values.put("to", OffsetDateTime.ofInstant(filter.to(), ZoneOffset.UTC));
        }
        if (filter.actorId() != null) {
            conditions.add("u.public_id = :actorId");
            values.put("actorId", filter.actorId());
        }
        if (!filter.actions().isEmpty()) {
            conditions.add("e.action IN (:actions)");
            values.put("actions", filter.actions().stream().map(AuditAction::name).toList());
        }
        if (filter.incidentId() != null) {
            conditions.add("e.target_type = 'INCIDENT' AND e.target_id = :incidentId");
            values.put("incidentId", filter.incidentId());
        }
        var where = conditions.isEmpty() ? "" : "WHERE " + String.join(" AND ", conditions);
        var sql = "WITH " + MATCHING.replace("{where}", where) + body;
        return jdbc.sql(sql).params(Map.copyOf(values));
    }
}
