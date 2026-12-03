package es.uma.urbanpulse.incidents;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import es.uma.urbanpulse.ApiContract;
import es.uma.urbanpulse.TestReports;
import es.uma.urbanpulse.TestcontainersConfiguration;
import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.shared.security.TestTokens;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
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
 * Acceptance tests of #361 (T1, T2, T3, T6, T7 and T9) for the three bulk reads paginated by #360:
 * {@code listIncidentLocations}, {@code listIncidentStatusChanges} and {@code listTechnicians}.
 *
 * <p>They are written from the issue and the contract ({@code docs/api/openapi.yml}): the data is
 * inserted with SQL and every check goes through HTTP, against the contract ({@link ApiContract}).
 * Each test runs inside a transaction that is rolled back. Other rows may exist in the database, so
 * the map is narrowed with a category of the test and the technicians are compared with what the
 * database holds.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestTokens.class, ApiContract.EveryResponse.class})
@Transactional
class BulkReadPaginationApiIT {

    private static final String LOCATIONS = "/api/v1/incident-locations";
    private static final String INCIDENTS = "/api/v1/incidents";
    private static final String TECHNICIANS = "/api/v1/technicians";

    private static final Instant JAN_1 = Instant.parse("2031-01-01T00:00:00Z");

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TestTokens tokens;

    private UUID citizen;
    private UUID otherCitizen;
    private UUID operator;
    private UUID analyst;
    private UUID technician;
    private UUID category;

    @BeforeEach
    void createUsersAndCategory() {
        citizen = user("Test citizen", Role.CITIZEN);
        otherCitizen = user("Test other citizen", Role.CITIZEN);
        operator = user("Test operator", Role.MUNICIPAL_OPERATOR);
        analyst = user("Test analyst", Role.ANALYST);
        technician = user("Test technician", Role.TECHNICIAN);
        category =
                jdbc.queryForObject(
                        "INSERT INTO category (name) VALUES (?) RETURNING public_id",
                        UUID.class,
                        "Paging " + UUID.randomUUID());
    }

    // T1: page 0 of size 20 of 50 incidents, in the page envelope.
    @Test
    void aPageOfTheMapHasTwentyOfFiftyIncidentsInTheEnvelope() throws Exception {
        incidents(50, false);

        read(operator, LOCATIONS, "categoryId", category.toString(), "page", "0", "size", "20")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content.length()").value(20))
                .andExpect(jsonPath("$.page.number").value(0))
                .andExpect(jsonPath("$.page.size").value(20))
                .andExpect(jsonPath("$.page.totalElements").value(50))
                .andExpect(jsonPath("$.page.totalPages").value(3));
    }

    // T2: 30 changes come in two pages, oldest first. They are written in an order that is not
    // the order of their instants, so the test fails if the history comes in the order of the rows.
    @Test
    void theThirtyChangesOfAnIncidentComeInPagesOldestFirst() throws Exception {
        UUID incident = incident();
        for (int i = 0; i < 30; i++) {
            int minute = (i * 7) % 30;
            statusChange(incident, JAN_1.plusSeconds(60L * minute));
        }
        String history = INCIDENTS + "/" + incident + "/status-changes";

        var first = read(operator, history, "page", "0", "size", "20").andExpect(status().isOk());
        var second = read(operator, history, "page", "1", "size", "20").andExpect(status().isOk());

        first.andExpect(jsonPath("$.content.length()").value(20))
                .andExpect(jsonPath("$.page.totalElements").value(30))
                .andExpect(jsonPath("$.page.totalPages").value(2));
        second.andExpect(jsonPath("$.content.length()").value(10));
        var ids = concat(ids(first), ids(second));
        assertThat(ids).containsExactlyElementsOf(historyInTheDatabase(incident));
        var instants = concat(instants(first), instants(second));
        assertThat(instants).isSortedAccordingTo(Instant::compareTo);
    }

    // T3: 25 more technicians come in pages, and the pages together hold every one.
    @Test
    void twentyFiveTechniciansComeInPagesAndTogetherHoldEveryOne() throws Exception {
        for (int i = 0; i < 25; i++) {
            user("Paging technician " + i, Role.TECHNICIAN);
        }
        var inTheDatabase = enabledTechniciansInTheDatabase();

        var first = read(operator, TECHNICIANS, "page", "0", "size", "20");
        first.andExpect(status().isOk())
                .andExpect(jsonPath("$.content.length()").value(20))
                .andExpect(jsonPath("$.page.totalElements").value(inTheDatabase.size()));

        assertThat(everyPage(operator, TECHNICIANS, 20)).containsExactlyElementsOf(inTheDatabase);
    }

    // T6: text or a decimal in page or size; out of range is tested in each endpoint's class.
    @ParameterizedTest(name = "{0} with {1}={2}")
    @CsvSource({
        "map, page, abc",
        "map, size, abc",
        "map, size, 1.5",
        "map, page, ''",
        "history, page, abc",
        "history, size, abc",
        "history, size, 1.5",
        "history, page, ''",
        "technicians, page, abc",
        "technicians, size, abc",
        "technicians, size, 1.5",
        "technicians, page, ''",
    })
    void aPageOrASizeThatIsNotAWholeNumberIsABadRequest(String endpoint, String name, String value)
            throws Exception {
        read(operator, path(endpoint), name, value)
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.code").value("MALFORMED_REQUEST"));
    }

    // T7: incidents reported at the same instant, which the id orders.
    @Test
    void mapIncidentsReportedAtTheSameInstantNeitherRepeatNorSkipAcrossPages() throws Exception {
        incidents(25, true);

        var everyId = everyPage(operator, LOCATIONS + "?categoryId=" + category, 10);

        assertThat(everyId)
                .doesNotHaveDuplicates()
                .containsExactlyElementsOf(
                        jdbc.queryForList(
                                "SELECT i.public_id::text FROM incident i JOIN category c"
                                        + " ON c.id = i.category_id WHERE c.public_id = ?"
                                        + " ORDER BY i.id DESC",
                                String.class,
                                category));
    }

    // T7: changes at the same instant, which the id orders.
    @Test
    void changesAtTheSameInstantNeitherRepeatNorSkipAcrossPages() throws Exception {
        UUID incident = incident();
        for (int i = 0; i < 25; i++) {
            statusChange(incident, JAN_1);
        }

        var everyId = everyPage(operator, INCIDENTS + "/" + incident + "/status-changes", 10);

        assertThat(everyId)
                .doesNotHaveDuplicates()
                .containsExactlyElementsOf(historyInTheDatabase(incident));
    }

    // T7: technicians with the same name, which the id orders.
    @Test
    void techniciansWithTheSameNameNeitherRepeatNorSkipAcrossPages() throws Exception {
        for (int i = 0; i < 25; i++) {
            user("Paging Twin", Role.TECHNICIAN);
        }

        var everyId = everyPage(operator, TECHNICIANS, 10);

        assertThat(everyId)
                .doesNotHaveDuplicates()
                .containsExactlyElementsOf(enabledTechniciansInTheDatabase());
    }

    // T9: the permissions of each endpoint are tested in its own class (IncidentLocationApiIT,
    // IncidentReadApiIT and TechnicianApiIT); here, that asking for a page does not change them.
    @Test
    void aPageDoesNotChangeWhoMayReadEachList() throws Exception {
        UUID incident = incident();
        String history = INCIDENTS + "/" + incident + "/status-changes";
        String[] aPage = {"page", "0", "size", "100"};

        read(citizen, LOCATIONS, aPage).andExpect(status().isForbidden());
        read(analyst, LOCATIONS, aPage).andExpect(status().isForbidden());
        read(citizen, TECHNICIANS, aPage).andExpect(status().isForbidden());
        read(technician, TECHNICIANS, aPage).andExpect(status().isForbidden());
        read(analyst, history, aPage).andExpect(status().isForbidden());
        read(otherCitizen, history, aPage).andExpect(status().isNotFound());
        read(technician, history, aPage).andExpect(status().isNotFound());
        read(citizen, history, aPage).andExpect(status().isOk());
        for (String path : List.of(LOCATIONS, history, TECHNICIANS)) {
            mvc.perform(get(path).param("page", "0").param("size", "100"))
                    .andExpect(status().isUnauthorized());
        }
    }

    private String path(String endpoint) {
        return switch (endpoint) {
            case "map" -> LOCATIONS;
            case "history" -> INCIDENTS + "/" + incident() + "/status-changes";
            case "technicians" -> TECHNICIANS;
            default -> throw new IllegalArgumentException(endpoint);
        };
    }

    private UUID user(String name, Role role) {
        return jdbc.queryForObject(
                "INSERT INTO users (name, email, password_hash, role)"
                        + " VALUES (?, ?, '{bcrypt}not-used', ?) RETURNING public_id",
                UUID.class,
                name,
                role.name().toLowerCase() + "-" + UUID.randomUUID() + "@example.com",
                role.name());
    }

    /** A reported incident of the citizen, in the test's category. */
    private UUID incident() {
        UUID incident =
                jdbc.queryForObject(
                        "INSERT INTO incident (reporter_id, category_id, title, description, status,"
                                + " reported_at, updated_at) VALUES"
                                + " ((SELECT id FROM users WHERE public_id = ?),"
                                + " (SELECT id FROM category WHERE public_id = ?),"
                                + " 'Broken streetlight', 'The lamp is off.', 'REPORTED', ?, ?)"
                                + " RETURNING public_id",
                        UUID.class,
                        citizen,
                        category,
                        Timestamp.from(JAN_1),
                        Timestamp.from(JAN_1));
        TestReports.openTheIncidentsWithoutOne(jdbc);
        return incident;
    }

    /**
     * {@code count} reported incidents of the test's category at the town hall, one second apart,
     * or all at the same instant when {@code sameInstant}.
     */
    private void incidents(int count, boolean sameInstant) {
        jdbc.update(
                "WITH created AS ("
                        + " INSERT INTO incident (reporter_id, category_id, title, description, status,"
                        + " reported_at, updated_at)"
                        // A parameter in a SELECT has no type to infer, so each one is cast.
                        + " SELECT (SELECT id FROM users WHERE public_id = CAST(? AS uuid)),"
                        + " (SELECT id FROM category WHERE public_id = CAST(? AS uuid)),"
                        + " 'Broken streetlight', 'The lamp is off.', 'REPORTED',"
                        + " CAST(? AS timestamptz) + n * CAST(? AS integer) * interval '1 second',"
                        + " CAST(? AS timestamptz)"
                        + " FROM generate_series(1, CAST(? AS integer)) AS n RETURNING id)"
                        + " INSERT INTO location (incident_id, coordinates)"
                        + " SELECT id, ST_SetSRID(ST_MakePoint(-4.4176, 36.7190), 4326)::geography"
                        + " FROM created",
                citizen,
                category,
                Timestamp.from(JAN_1),
                sameInstant ? 0 : 1,
                Timestamp.from(JAN_1),
                count);
        TestReports.openTheIncidentsWithoutOne(jdbc);
    }

    /** A change of the incident visible to the citizen, made by the operator at {@code instant}. */
    private void statusChange(UUID incident, Instant instant) {
        jdbc.update(
                "INSERT INTO status_change (incident_id, actor_id, instant,"
                        + " previous_status, new_status, reason, visible_to_citizen) VALUES"
                        + " ((SELECT id FROM incident WHERE public_id = ?),"
                        + " (SELECT id FROM users WHERE public_id = ?), ?,"
                        + " 'REPORTED', 'REPORTED', 'A note of the test.', true)",
                incident,
                operator,
                Timestamp.from(instant));
    }

    /** The history in the order the contract asks: by instant, then by id. */
    private List<String> historyInTheDatabase(UUID incident) {
        return jdbc.queryForList(
                "SELECT s.public_id::text FROM status_change s JOIN incident i"
                        + " ON i.id = s.incident_id WHERE i.public_id = ? ORDER BY s.instant, s.id",
                String.class,
                incident);
    }

    /** The enabled technicians in the order the contract asks: by name, then by id. */
    private List<String> enabledTechniciansInTheDatabase() {
        return jdbc.queryForList(
                "SELECT public_id::text FROM users WHERE role = 'TECHNICIAN' AND enabled"
                        + " ORDER BY name, id",
                String.class);
    }

    /** {@code GET path} as {@code caller}, with the query parameters as name, value pairs. */
    private ResultActions read(UUID caller, String path, String... nameValuePairs)
            throws Exception {
        MockHttpServletRequestBuilder request =
                get(path).header(HttpHeaders.AUTHORIZATION, tokens.bearer(caller, roleOf(caller)));
        for (int i = 0; i < nameValuePairs.length; i += 2) {
            request = request.param(nameValuePairs[i], nameValuePairs[i + 1]);
        }
        return mvc.perform(request);
    }

    /** The ids of every page of {@code path}, read in pages of {@code size}. */
    private List<String> everyPage(UUID caller, String path, int size) throws Exception {
        var ids = new ArrayList<String>();
        for (int page = 0; ; page++) {
            var result =
                    read(caller, path, "page", String.valueOf(page), "size", String.valueOf(size))
                            .andExpect(status().isOk());
            ids.addAll(ids(result));
            int totalPages = JsonPath.read(body(result), "$.page.totalPages");
            if (page + 1 >= totalPages) {
                return ids;
            }
        }
    }

    private Role roleOf(UUID userId) {
        return Role.valueOf(
                jdbc.queryForObject(
                        "SELECT role FROM users WHERE public_id = ?", String.class, userId));
    }

    private static List<String> ids(ResultActions result) throws Exception {
        return JsonPath.read(body(result), "$.content[*].id");
    }

    private static List<Instant> instants(ResultActions result) throws Exception {
        List<String> instants = JsonPath.read(body(result), "$.content[*].instant");
        return instants.stream().map(Instant::parse).toList();
    }

    private static String body(ResultActions result) throws Exception {
        return result.andReturn().getResponse().getContentAsString();
    }

    private static <T> List<T> concat(List<T> first, List<T> second) {
        var all = new ArrayList<T>(first);
        all.addAll(second);
        return all;
    }
}
