package es.uma.urbanpulse;

import java.util.Arrays;
import java.util.stream.Stream;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Removes the reports of the incidents that a test is about to delete (ADR-0029). Every incident
 * has the report that opened it, which references it: delete the reports first, after the photos,
 * then the incidents.
 */
public final class TestReports {

    private TestReports() {}

    /**
     * Gives every incident without a report the report that opened it, as the application and the
     * migration of ADR-0029 do: for the tests that insert their incidents with SQL. A citizen sees
     * an incident through that report. An incident a test inserted without a location gets a report
     * at the centre of Málaga.
     */
    public static void openTheIncidentsWithoutOne(JdbcTemplate jdbc) {
        jdbc.update(
                "INSERT INTO report (reporter_id, incident_id, origin_incident_id, category_id,"
                        + " title, description, coordinates, accuracy, reported_at)"
                        + " SELECT i.reporter_id, i.id, i.id, i.category_id, i.title, i.description,"
                        + " COALESCE(l.coordinates,"
                        + " ST_SetSRID(ST_MakePoint(-4.4214, 36.7213), 4326)::geography),"
                        + " l.accuracy, i.reported_at"
                        + " FROM incident i LEFT JOIN location l ON l.incident_id = i.id"
                        + " WHERE NOT EXISTS"
                        + " (SELECT 1 FROM report r WHERE r.origin_incident_id = i.id)"
                        + " ORDER BY i.id"
                        + " ON CONFLICT DO NOTHING");
    }

    /**
     * Deletes the incident with the rows that reference it: its status changes, their notifications
     * and push deliveries, and its reports with theirs. The reporter stays.
     */
    public static void deleteWithItsRows(JdbcTemplate jdbc, Long incident) {
        TestHistories.delete(jdbc, "incident_id = ?", incident);
        deleteOfIncidents(jdbc, "id = ?", incident);
        jdbc.update("DELETE FROM incident WHERE id = ?", incident);
    }

    /**
     * The id of the oldest report that opened, or now belongs to, {@code incident}: the one a
     * notification of that incident names (V34). Call {@link #openTheIncidentsWithoutOne} first
     * when the test inserted the incident with SQL.
     */
    public static Long oldestOf(JdbcTemplate jdbc, Long incident) {
        return jdbc.queryForObject(
                "SELECT id FROM report WHERE incident_id = ? OR origin_incident_id = ?"
                        + " ORDER BY reported_at, id LIMIT 1",
                Long.class,
                incident,
                incident);
    }

    /**
     * Deletes the reports that opened, or now belong to, the incidents that match {@code
     * condition}, such as {@code "public_id = ?"}, with its arguments. A notification references
     * its report (V34), so the push deliveries and the notifications of those reports go first. A
     * merge notice belongs to the merged incident while its report is in the target: that is why
     * they are found by report.
     */
    public static void deleteOfIncidents(JdbcTemplate jdbc, String condition, Object... args) {
        var incidents = "(SELECT id FROM incident WHERE " + condition + ")";
        var reports =
                "(SELECT id FROM report WHERE incident_id IN "
                        + incidents
                        + " OR origin_incident_id IN "
                        + incidents
                        + ")";
        var notifications = "(SELECT id FROM notification WHERE report_id IN " + reports + ")";
        Object[] twice = Stream.concat(Arrays.stream(args), Arrays.stream(args)).toArray();
        jdbc.update("DELETE FROM push_delivery WHERE notification_id IN " + notifications, twice);
        jdbc.update("DELETE FROM notification WHERE report_id IN " + reports, twice);
        jdbc.update("DELETE FROM report WHERE id IN " + reports, twice);
    }
}
