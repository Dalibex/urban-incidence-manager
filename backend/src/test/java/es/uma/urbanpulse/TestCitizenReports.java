package es.uma.urbanpulse;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.shared.security.TestTokens;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;

/**
 * What the tests of reports that are merged share: a citizen with both channels on and a registered
 * phone, the body of a report as a citizen sends it, and the incident that a created report opened
 * (ADR-0029).
 */
public final class TestCitizenReports {

    private TestCitizenReports() {}

    /** A citizen as the database knows them: the public id of the API and the internal id. */
    public record Citizen(UUID publicId, Long id) {}

    /** Inserts a citizen with push and email on, and a phone registered at {@code registeredAt}. */
    public static Citizen citizenWithAPhone(JdbcTemplate jdbc, Instant registeredAt) {
        Map<String, Object> user =
                jdbc.queryForMap(
                        "INSERT INTO users (name, email, password_hash, role, notify_by_push,"
                                + " notify_by_email) VALUES ('Test citizen', ?, '{bcrypt}not-used',"
                                + " 'CITIZEN', true, true) RETURNING id, public_id",
                        "citizen-" + UUID.randomUUID() + "@example.com");
        Long id = ((Number) user.get("id")).longValue();
        jdbc.update(
                "INSERT INTO push_token (user_id, token, created_at, last_registered_at)"
                        + " VALUES (?, ?, ?, ?)",
                id,
                "ExponentPushToken[" + UUID.randomUUID() + "]",
                Timestamp.from(registeredAt),
                Timestamp.from(registeredAt));
        return new Citizen((UUID) user.get("public_id"), id);
    }

    /** The JSON a citizen sends to create a report with this title. */
    public static String reportBody(String title) {
        return """
                {"title": "%s", "description": "The lamp is off since Monday.",
                 "location": {"latitude": 36.7213, "longitude": -4.4214}}
                """
                .formatted(title);
    }

    /** The public id of the report in the body of the {@code 201} answer. */
    public static UUID reportIdOf(String created) {
        return UUID.fromString(JsonPath.read(created, "$.id"));
    }

    /** The public id of the incident that the report opened. */
    public static UUID incidentOpenedBy(JdbcTemplate jdbc, UUID report) {
        return jdbc.queryForObject(
                "SELECT i.public_id FROM report r JOIN incident i"
                        + " ON i.id = r.origin_incident_id WHERE r.public_id = ?",
                UUID.class,
                report);
    }

    /**
     * The citizen creates a report through the API, with the answer checked to be {@code 201}, and
     * the incident that it opened is returned. For the tests that do not run in a transaction.
     */
    public static UUID reportThroughTheApi(
            MockMvc mvc, TestTokens tokens, JdbcTemplate jdbc, UUID citizen, String title)
            throws Exception {
        String created =
                mvc.perform(
                                post("/api/v1/reports")
                                        .header(
                                                HttpHeaders.AUTHORIZATION,
                                                tokens.bearer(citizen, Role.CITIZEN))
                                        .contentType(MediaType.APPLICATION_JSON)
                                        .content(reportBody(title)))
                        .andExpect(status().isCreated())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        return incidentOpenedBy(jdbc, reportIdOf(created));
    }
}
