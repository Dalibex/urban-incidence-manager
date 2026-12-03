package es.uma.urbanpulse.analytics.dto;

import es.uma.urbanpulse.urbancontext.dto.ContextSource;

/**
 * One group of an operational report ({@code IncidentReportRow} in {@code docs/api/openapi.yml}).
 * {@code total} is the sum of {@code open}, {@code closed}, {@code rejected} and {@code merged}.
 *
 * @param group the status, priority, or name of the category, department or district; {@code null}
 *     when it is not available, never an empty text
 * @param open incidents in a status that is not final, including {@code RESOLVED}
 * @param merged incidents merged into another one (ADR-0029), whose reports the other one counts
 *     from then on
 * @param resolutionHoursP50 median hours from reported to closed, with two decimals; {@code null}
 *     when none of the group is closed, never {@code 0}
 * @param resolutionHoursP95 95th percentile of the same hours; {@code null} in the same case
 * @param source where the name of the group comes from, when its licence asks to credit it: the
 *     districts of the Málaga open data portal (#59); {@code null} for the other groupings and for
 *     the group that is not available
 */
public record IncidentReportRow(
        String group,
        long total,
        long open,
        long closed,
        long rejected,
        long merged,
        Double resolutionHoursP50,
        Double resolutionHoursP95,
        ContextSource source) {

    /** A row whose group needs no credit. */
    public IncidentReportRow(
            String group,
            long total,
            long open,
            long closed,
            long rejected,
            long merged,
            Double resolutionHoursP50,
            Double resolutionHoursP95) {
        this(
                group,
                total,
                open,
                closed,
                rejected,
                merged,
                resolutionHoursP50,
                resolutionHoursP95,
                null);
    }
}
