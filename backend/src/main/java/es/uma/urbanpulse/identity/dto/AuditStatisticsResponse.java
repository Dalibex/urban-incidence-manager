package es.uma.urbanpulse.identity.dto;

import java.util.List;

/**
 * {@code AuditStatisticsResponse}: the aggregates of the audit dashboard for the entries that match
 * the filters (#358). Only counts and durations, never free text.
 *
 * @param total every entry that matches, with no cap
 * @param byDay the entries per day in Málaga and action, by day and then by action
 * @param byActor the 10 actors with the most entries
 * @param timeInStatus the closed stays of the incidents, by status in the order of the lifecycle
 * @param rejectedIncidents the distinct incidents with a matching entry to {@code REJECTED}
 * @param reopenedIncidents the distinct incidents with a matching entry to {@code REOPENED}
 */
public record AuditStatisticsResponse(
        long total,
        List<AuditDayCount> byDay,
        List<AuditActorCount> byActor,
        List<AuditStatusTime> timeInStatus,
        long rejectedIncidents,
        long reopenedIncidents) {

    public AuditStatisticsResponse {
        byDay = List.copyOf(byDay);
        byActor = List.copyOf(byActor);
        timeInStatus = List.copyOf(timeInStatus);
    }
}
