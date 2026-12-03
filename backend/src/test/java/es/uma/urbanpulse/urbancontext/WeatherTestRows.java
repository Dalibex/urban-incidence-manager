package es.uma.urbanpulse.urbancontext;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import es.uma.urbanpulse.TestHistories;
import es.uma.urbanpulse.TestReports;
import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.shared.security.TestTokens;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.UUID;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;

/**
 * The rows and requests that the weather integration tests share: a citizen, an incident reported
 * through the API, and the clean-up of both. What each test checks stays in the test.
 */
final class WeatherTestRows {

    /** The format of a step in the answer of Open-Meteo, in UTC. */
    static final DateTimeFormatter STEP_FORMAT =
            DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm").withZone(ZoneOffset.UTC);

    private static final String INCIDENT_BY_PUBLIC_ID =
            "(SELECT id FROM incident WHERE public_id = ?)";

    private WeatherTestRows() {}

    /** Inserts a citizen with a unique email and returns its public id. */
    static UUID insertCitizen(JdbcTemplate jdbc) {
        return jdbc.queryForObject(
                "INSERT INTO users (name, email, password_hash, role)"
                        + " VALUES ('Test citizen', ?, '{bcrypt}not-used', 'CITIZEN')"
                        + " RETURNING public_id",
                UUID.class,
                "citizen-" + UUID.randomUUID() + "@example.com");
    }

    /** Deletes the incident with its location, history, context and observations. */
    static void deleteIncident(JdbcTemplate jdbc, UUID incident) {
        jdbc.update(
                "DELETE FROM external_observation WHERE urban_context_id IN"
                        + " (SELECT id FROM urban_context WHERE incident_id = "
                        + INCIDENT_BY_PUBLIC_ID
                        + ")",
                incident);
        jdbc.update(
                "DELETE FROM urban_context WHERE incident_id = " + INCIDENT_BY_PUBLIC_ID, incident);
        TestHistories.delete(jdbc, "incident_id = " + INCIDENT_BY_PUBLIC_ID, incident);
        jdbc.update("DELETE FROM location WHERE incident_id = " + INCIDENT_BY_PUBLIC_ID, incident);
        TestReports.deleteOfIncidents(jdbc, "public_id = ?", incident);
        jdbc.update("DELETE FROM incident WHERE public_id = ?", incident);
    }

    /** Deletes the citizen unless the audit log already refers to it. */
    static void deleteCitizen(JdbcTemplate jdbc, UUID citizen) {
        jdbc.update(
                "DELETE FROM users u WHERE u.public_id = ?"
                        + " AND NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.actor_id = u.id)",
                citizen);
    }

    /** Reports an incident through the API as the citizen, and returns its id. */
    static UUID report(
            MockMvc mvc, TestTokens tokens, UUID citizen, double latitude, double longitude)
            throws Exception {
        String body =
                mvc.perform(
                                post("/api/v1/incidents")
                                        .header(
                                                HttpHeaders.AUTHORIZATION,
                                                tokens.bearer(citizen, Role.CITIZEN))
                                        .contentType(MediaType.APPLICATION_JSON)
                                        .content(
                                                """
                                                {"title": "Broken streetlight",
                                                 "description": "The lamp is off since Monday.",
                                                 "location": {"latitude": %s, "longitude": %s}}
                                                """
                                                        .formatted(latitude, longitude)))
                        .andExpect(status().isCreated())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        return UUID.fromString(JsonPath.read(body, "$.id"));
    }
}
