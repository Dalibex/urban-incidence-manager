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
     * Deletes the reports that opened, or now belong to, the incidents that match {@code
     * condition}, such as {@code "public_id = ?"}, with its arguments.
     */
    public static void deleteOfIncidents(JdbcTemplate jdbc, String condition, Object... args) {
        var incidents = "(SELECT id FROM incident WHERE " + condition + ")";
        jdbc.update(
                "DELETE FROM report WHERE incident_id IN "
                        + incidents
                        + " OR origin_incident_id IN "
                        + incidents,
                Stream.concat(Arrays.stream(args), Arrays.stream(args)).toArray());
    }
}
