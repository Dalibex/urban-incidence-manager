package es.uma.urbanpulse.identity;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import es.uma.urbanpulse.ApiContract;
import es.uma.urbanpulse.TestReports;
import es.uma.urbanpulse.TestcontainersConfiguration;
import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.shared.security.TestTokens;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;
import java.util.function.Function;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.annotation.Transactional;

/**
 * Acceptance tests of #359 for the auditor role of #355: T1, T2 and T9. T12 (the web) is manual,
 * with its automated part in {@code AuditorRoleAcceptance.test.tsx}.
 *
 * <p>Written from the issue, the contract ({@code docs/api/openapi.yml}) and the permission matrix
 * of {@code docs/security.md}. {@code RoleMatrixIT} already sends every operation with an input
 * that Spring MVC refuses before the service runs; these tests send <em>valid</em> requests about
 * records that exist, the ones an allowed role would get answered, and check that a refusal changes
 * nothing. The users and the entry are inserted with SQL; every check of behaviour goes through
 * HTTP. Each test runs in a transaction that is rolled back.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestTokens.class, ApiContract.EveryResponse.class})
@Transactional
class AuditorRoleAcceptanceIT {

    private static final String API = "/api/v1";
    private static final String AUDIT_ENTRIES = API + "/audit-entries";
    private static final Instant MONDAY = Instant.parse("2026-11-02T09:00:00Z");
    private static final Instant TUESDAY = Instant.parse("2026-11-03T09:00:00Z");

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TestTokens tokens;

    private UUID auditor;
    private UUID administrator;
    private UUID technician;
    private UUID citizen;
    private UUID incident;
    private UUID entry;

    @BeforeEach
    void createRecords() {
        auditor = user("Alba Auditor", Role.AUDITOR);
        administrator = user("Isabel Admin", Role.ADMINISTRATOR);
        technician = user("Sergio Technician", Role.TECHNICIAN);
        citizen = user("Carmen Citizen", Role.CITIZEN);
        incident = incident(citizen);
        entry = roleChange(administrator, technician, MONDAY);
    }

    // T1: an auditor reads the audit, the same entry an administrator reads.

    @Test
    @DisplayName("T1 an auditor reads who did what, when and on which record")
    void t1AuditorReadsTheEntry() throws Exception {
        asAuditor(get(AUDIT_ENTRIES).param("actorId", administrator.toString()))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.page.totalElements").value(1))
                .andExpect(jsonPath("$.content[0].id").value(entry.toString()))
                .andExpect(jsonPath("$.content[0].instant").value("2026-11-02T09:00:00Z"))
                .andExpect(jsonPath("$.content[0].actor.id").value(administrator.toString()))
                .andExpect(jsonPath("$.content[0].actor.name").value("Isabel Admin"))
                .andExpect(jsonPath("$.content[0].action").value("CHANGE_ROLE"))
                .andExpect(jsonPath("$.content[0].target.type").value("USER"))
                .andExpect(jsonPath("$.content[0].target.id").value(technician.toString()))
                .andExpect(jsonPath("$.content[0].target.label").value("Sergio Technician"));
    }

    @Test
    @DisplayName("T1 an auditor filters by period and by action, as the web does")
    void t1AuditorFiltersByPeriodAndAction() throws Exception {
        roleChange(administrator, citizen, TUESDAY);

        asAuditor(
                        get(AUDIT_ENTRIES)
                                .param("actorId", administrator.toString())
                                .param("action", "CHANGE_ROLE")
                                .param("from", "2026-11-03T00:00:00Z")
                                .param("to", "2026-11-04T00:00:00Z"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.page.totalElements").value(1))
                .andExpect(jsonPath("$.content[0].target.id").value(citizen.toString()));
    }

    @Test
    @DisplayName("T1 an auditor follows one incident from its creation")
    void t1AuditorReadsTheHistoryOfAnIncident() throws Exception {
        asAuditor(get(AUDIT_ENTRIES).param("incidentId", incident.toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.page.totalElements").value(1))
                .andExpect(jsonPath("$.content[0].action").value("CHANGE_INCIDENT_STATUS"))
                .andExpect(jsonPath("$.content[0].actor.id").value(citizen.toString()));
    }

    // T2: every other endpoint answers the auditor 403, and the refusal changes nothing.

    @ParameterizedTest(name = "T2 {0}")
    @MethodSource("operationsOutsideTheAudit")
    void t2AuditorIsForbiddenElsewhere(String operation) throws Exception {
        expectForbidden(asAuditor(requestOf(operation)));
    }

    static String[] operationsOutsideTheAudit() {
        return new String[] {
            "GET /users",
            "GET /users/{user}",
            "POST /users",
            "PATCH /users/{user}",
            "POST /users/{user}/mfa-resets",
            "GET /departments",
            "GET /technicians",
            "GET /incidents",
            "POST /incidents",
            "GET /incidents/{incident}",
            "GET /incidents/{incident}/status-changes",
            "GET /incidents/{incident}/classification-changes",
            "GET /incidents/{incident}/comments",
            "POST /incidents/{incident}/comments",
            "GET /incidents/{incident}/attachments",
            "POST /incidents/{incident}/validation",
            "GET /incident-locations",
            "GET /incident-statistics",
            "GET /incident-reports"
        };
    }

    @Test
    @DisplayName("T2 an auditor cannot make itself an administrator")
    void t2AuditorCannotPromoteItself() throws Exception {
        expectForbidden(
                asAuditor(json(patch(API + "/users/" + auditor), "{\"role\": \"ADMINISTRATOR\"}")));

        assertThat(roleOf(auditor)).isEqualTo("AUDITOR");
        assertThat(entriesBy(auditor)).isZero();
    }

    @Test
    @DisplayName("T2 a refused change of an incident leaves its status and history as they were")
    void t2RefusedValidationChangesNothing() throws Exception {
        expectForbidden(asAuditor(requestOf("POST /incidents/{incident}/validation")));

        assertThat(
                        jdbc.queryForObject(
                                "SELECT status FROM incident WHERE public_id = ?",
                                String.class,
                                incident))
                .isEqualTo("REPORTED");
        assertThat(
                        jdbc.queryForObject(
                                "SELECT count(*) FROM status_change sc JOIN incident i"
                                        + " ON i.id = sc.incident_id WHERE i.public_id = ?",
                                Integer.class,
                                incident))
                .isEqualTo(1);
    }

    @Test
    @DisplayName("T2 a refused account creation creates no account")
    void t2RefusedUserCreationCreatesNothing() throws Exception {
        var before = jdbc.queryForObject("SELECT count(*) FROM users", Integer.class);

        expectForbidden(asAuditor(requestOf("POST /users")));

        assertThat(jdbc.queryForObject("SELECT count(*) FROM users", Integer.class))
                .isEqualTo(before);
    }

    @Test
    @DisplayName("T2 an auditor still reads its own account, the catalogues and signs out")
    void t2AuditorKeepsWhatEverySignedInUserHas() throws Exception {
        asAuditor(get(API + "/users/me"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(auditor.toString()))
                .andExpect(jsonPath("$.role").value("AUDITOR"));
        asAuditor(get(API + "/categories")).andExpect(status().isOk());
        assertThat(
                        asAuditor(delete(API + "/sessions/current"))
                                .andReturn()
                                .getResponse()
                                .getStatus())
                .isNotIn(401, 403);
    }

    // T9: every other role is refused the audit, and without a valid token it is 401.

    @ParameterizedTest(name = "T9 {0} reads no entry")
    @EnumSource(
            value = Role.class,
            mode = EnumSource.Mode.EXCLUDE,
            names = {"ADMINISTRATOR", "AUDITOR"})
    void t9EveryOtherRoleIsForbidden(Role role) throws Exception {
        var reader = user("Reader " + role, role);

        var result =
                mvc.perform(
                        get(AUDIT_ENTRIES)
                                .param("actorId", administrator.toString())
                                .header(HttpHeaders.AUTHORIZATION, tokens.bearer(reader, role)));

        expectForbidden(result);
        result.andExpect(jsonPath("$.content").doesNotExist());
    }

    @Test
    @DisplayName("T9 without a token it is 401")
    void t9WithoutATokenItIsUnauthorized() throws Exception {
        expectUnauthorized(mvc.perform(get(AUDIT_ENTRIES)));
    }

    @Test
    @DisplayName("T9 with a token that is not valid it is 401")
    void t9WithAnInvalidTokenItIsUnauthorized() throws Exception {
        var auditorToken = tokens.bearer(auditor, Role.AUDITOR);
        var tampered = auditorToken.substring(0, auditorToken.length() - 2) + "xx";

        expectUnauthorized(
                mvc.perform(get(AUDIT_ENTRIES).header(HttpHeaders.AUTHORIZATION, tampered)));
    }

    // Requests.

    /** A valid request of the operation, about the records of this test. */
    private MockHttpServletRequestBuilder requestOf(String operation) {
        var methodAndPath = operation.split(" ", 2);
        var path =
                API
                        + methodAndPath[1]
                                .replace("{user}", technician.toString())
                                .replace("{incident}", incident.toString());
        Function<String, MockHttpServletRequestBuilder> method =
                switch (methodAndPath[0]) {
                    case "GET" -> p -> get(p);
                    case "POST" -> p -> post(p);
                    case "PATCH" -> p -> patch(p);
                    default -> throw new IllegalArgumentException(operation);
                };
        var request = method.apply(path);
        return switch (operation) {
            case "POST /users" ->
                    json(
                            request,
                            "{\"name\": \"Nuevo Admin\", \"email\": \"nuevo-"
                                    + UUID.randomUUID()
                                    + "@example.com\", \"password\": \"Temporary-Pass-123\","
                                    + " \"role\": \"ADMINISTRATOR\"}");
            case "PATCH /users/{user}" -> json(request, "{\"enabled\": false}");
            case "POST /users/{user}/mfa-resets" -> json(request, "{}");
            case "POST /incidents" ->
                    json(
                            request,
                            "{\"title\": \"Broken streetlight\", \"description\": \"Off since"
                                    + " Monday.\", \"location\": {\"latitude\": 36.7196,"
                                    + " \"longitude\": -4.42, \"accuracy\": 10}}");
            case "POST /incidents/{incident}/comments" -> json(request, "{\"text\": \"Seen\"}");
            case "POST /incidents/{incident}/validation" -> json(request, "{\"version\": 0}");
            case "GET /incident-locations" ->
                    request.param("minLatitude", "36.6")
                            .param("maxLatitude", "36.8")
                            .param("minLongitude", "-4.6")
                            .param("maxLongitude", "-4.3");
            case "GET /incident-reports" ->
                    request.param("from", "2026-11-01T00:00:00Z")
                            .param("to", "2026-11-30T00:00:00Z")
                            .param("groupBy", "status");
            default -> request;
        };
    }

    private ResultActions asAuditor(MockHttpServletRequestBuilder request) throws Exception {
        return mvc.perform(
                request.header(HttpHeaders.AUTHORIZATION, tokens.bearer(auditor, Role.AUDITOR)));
    }

    private static MockHttpServletRequestBuilder json(
            MockHttpServletRequestBuilder request, String body) {
        return request.contentType(MediaType.APPLICATION_JSON).content(body);
    }

    private static void expectForbidden(ResultActions result) throws Exception {
        result.andExpect(status().isForbidden())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(403));
    }

    private static void expectUnauthorized(ResultActions result) throws Exception {
        result.andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.content").doesNotExist());
    }

    // Records.

    private UUID user(String name, Role role) {
        return jdbc.queryForObject(
                "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)"
                        + " RETURNING public_id",
                UUID.class,
                name,
                role.name().toLowerCase() + "-" + UUID.randomUUID() + "@example.com",
                "{bcrypt}hash-" + UUID.randomUUID(),
                role.name());
    }

    /** A change of role, as the user administration writes it. */
    private UUID roleChange(UUID actor, UUID target, Instant instant) {
        return jdbc.queryForObject(
                "INSERT INTO audit_log (actor_id, instant, action, target_id, target_type, details)"
                        + " VALUES ((SELECT id FROM users WHERE public_id = ?), ?, 'CHANGE_ROLE',"
                        + " ?, 'USER', '{\"before\": {\"role\": \"TECHNICIAN\"},"
                        + " \"after\": {\"role\": \"MUNICIPAL_OPERATOR\"}}'::jsonb)"
                        + " RETURNING public_id",
                UUID.class,
                actor,
                Timestamp.from(instant),
                target);
    }

    /** A reported incident with its location and its first status change, as a report leaves it. */
    private UUID incident(UUID reporter) {
        var id =
                jdbc.queryForObject(
                        "INSERT INTO incident (reporter_id, title, description, status,"
                                + " reported_at, updated_at)"
                                + " VALUES ((SELECT id FROM users WHERE public_id = ?),"
                                + " 'Broken bench', 'Two slats are missing.', 'REPORTED', ?, ?)"
                                + " RETURNING public_id",
                        UUID.class,
                        reporter,
                        Timestamp.from(MONDAY),
                        Timestamp.from(MONDAY));
        jdbc.update(
                "INSERT INTO location (incident_id, coordinates) VALUES"
                        + " ((SELECT id FROM incident WHERE public_id = ?),"
                        + " ST_SetSRID(ST_MakePoint(-4.42, 36.7196), 4326)::geography)",
                id);
        TestReports.openTheIncidentsWithoutOne(jdbc);
        jdbc.update(
                "INSERT INTO status_change (incident_id, actor_id, instant, previous_status,"
                        + " new_status, visible_to_citizen) VALUES"
                        + " ((SELECT id FROM incident WHERE public_id = ?),"
                        + " (SELECT id FROM users WHERE public_id = ?), ?, NULL, 'REPORTED', true)",
                id,
                reporter,
                Timestamp.from(MONDAY));
        return id;
    }

    private String roleOf(UUID user) {
        return jdbc.queryForObject(
                "SELECT role FROM users WHERE public_id = ?", String.class, user);
    }

    private int entriesBy(UUID actor) {
        return jdbc.queryForObject(
                "SELECT count(*) FROM audit_log a JOIN users u ON u.id = a.actor_id"
                        + " WHERE u.public_id = ?",
                Integer.class,
                actor);
    }
}
