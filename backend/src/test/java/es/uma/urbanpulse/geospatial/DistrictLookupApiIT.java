package es.uma.urbanpulse.geospatial;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import es.uma.urbanpulse.ApiContract;
import es.uma.urbanpulse.TestReports;
import es.uma.urbanpulse.TestcontainersConfiguration;
import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.shared.security.TestTokens;
import es.uma.urbanpulse.urbancontext.service.BoundaryRefreshJob;
import jakarta.persistence.EntityManager;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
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
 * The district and neighbourhood of an incident from its position (#59), with test boundaries in
 * the tables of #350: the report, the job that resolves the pending ones, the {@code district}
 * filter and {@code listDistricts} go through HTTP and PostGIS for real. Every response is also
 * validated against the contract ({@link ApiContract}).
 *
 * <p>Each test runs inside a transaction that is rolled back, and starts without boundaries: the
 * ones another test class loaded are deleted inside it.
 *
 * <pre>
 *   36.73 +-----------------+-----------------+
 *         | 1 CENTRO        | 2 ESTE          |
 *         |   +---------+   |                 |
 *         |   | 1 CENTRO|   |                 |
 *         |   |HISTORICO|   |                 |
 *         |   +---------+   |                 |
 *   36.71 +-----------------+-----------------+
 *       -4.43             -4.41             -4.39
 * </pre>
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestTokens.class, ApiContract.EveryResponse.class})
@Transactional
class DistrictLookupApiIT {

    private static final String INCIDENTS = "/api/v1/incidents";
    private static final String DISTRICTS = "/api/v1/districts";

    private static final String CENTRO = "CENTRO";
    private static final String ESTE = "ESTE";
    private static final String CENTRO_HISTORICO = "CENTRO HISTORICO";

    private static final String CENTRO_SQUARE = square(-4.43, 36.71, -4.41, 36.73);
    private static final String ESTE_SQUARE = square(-4.41, 36.71, -4.39, 36.73);
    private static final String HISTORIC_SQUARE = square(-4.425, 36.715, -4.415, 36.725);

    // Positions as latitude, longitude, the order of the report.
    private static final double[] IN_THE_HISTORIC_CENTRE = {36.72, -4.42};
    private static final double[] IN_CENTRO_ONLY = {36.712, -4.428};
    private static final double[] IN_ESTE = {36.72, -4.40};
    private static final double[] ON_THE_LINE_BETWEEN_CENTRO_AND_ESTE = {36.72, -4.41};
    private static final double[] OUTSIDE_MALAGA = {36.60, -4.60};

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TestTokens tokens;
    @Autowired private BoundaryRefreshJob job;
    @Autowired private EntityManager entityManager;

    private UUID citizen;
    private UUID operator;

    @BeforeEach
    void startWithoutBoundaries() {
        jdbc.update("DELETE FROM boundary");
        jdbc.update("DELETE FROM boundary_file");
        citizen = user(Role.CITIZEN);
        operator = user(Role.MUNICIPAL_OPERATOR);
    }

    // T1 of #59: a position inside a known district gets its district and neighbourhood.
    @Test
    void aReportInsideADistrictGetsItsDistrictAndNeighbourhood() throws Exception {
        loadBoth();

        String body = report(IN_THE_HISTORIC_CENTRE);

        assertThat((String) JsonPath.read(body, "$.location.district")).isEqualTo(CENTRO);
        assertThat((String) JsonPath.read(body, "$.location.neighborhood"))
                .isEqualTo(CENTRO_HISTORICO);
        assertThat((String) JsonPath.read(body, "$.location.districtStatus"))
                .isEqualTo("AVAILABLE");
        // The licence of the boundaries asks for this credit wherever they are shown (ADR-0028).
        assertThat((String) JsonPath.read(body, "$.location.districtSource.attribution"))
                .isEqualTo("Ayuntamiento de Málaga, datosabiertos.malaga.eu");
        assertThat((String) JsonPath.read(body, "$.location.districtSource.url"))
                .isEqualTo("https://datosabiertos.malaga.eu/");
        assertThat(stored(id(body)))
                .containsEntry("district_status", "AVAILABLE")
                .containsEntry("district", CENTRO)
                .containsEntry("neighborhood", CENTRO_HISTORICO);
    }

    @Test
    void aDistrictWithoutANeighbourhoodAtThePositionKeepsTheDistrict() throws Exception {
        loadBoth();

        String body = report(IN_CENTRO_ONLY);

        assertThat((String) JsonPath.read(body, "$.location.district")).isEqualTo(CENTRO);
        assertThat((Object) JsonPath.read(body, "$.location.neighborhood")).isNull();
        assertThat((String) JsonPath.read(body, "$.location.districtStatus"))
                .isEqualTo("AVAILABLE");
    }

    // T2 of #59: a position outside Málaga is accepted, with both values empty.
    @Test
    void aReportOutsideMalagaIsAcceptedOutsideTheArea() throws Exception {
        loadBoth();

        String body = report(OUTSIDE_MALAGA);

        assertThat((Object) JsonPath.read(body, "$.location.district")).isNull();
        assertThat((Object) JsonPath.read(body, "$.location.neighborhood")).isNull();
        assertThat((String) JsonPath.read(body, "$.location.districtStatus"))
                .isEqualTo("OUTSIDE_AREA");
        assertThat((Object) JsonPath.read(body, "$.location.districtSource")).isNull();
        assertThat(stored(id(body)))
                .containsEntry("district_status", "OUTSIDE_AREA")
                .containsEntry("district", null)
                .containsEntry("neighborhood", null);
    }

    @Test
    void aPositionOnTheLineBetweenTwoDistrictsAlwaysGetsTheLowestNumber() throws Exception {
        loadBoth();

        String body = report(ON_THE_LINE_BETWEEN_CENTRO_AND_ESTE);

        assertThat((String) JsonPath.read(body, "$.location.district")).isEqualTo(CENTRO);
    }

    // T3 of #59: a report before the first load is accepted as PENDING and resolved after it.
    @Test
    void aReportBeforeTheFirstLoadIsPendingAndGetsItsDistrictAfterTheLoad() throws Exception {
        String inside = id(report(IN_THE_HISTORIC_CENTRE));
        String outside = id(report(OUTSIDE_MALAGA));
        assertThat(stored(inside))
                .containsEntry("district_status", "PENDING")
                .containsEntry("district", null)
                .containsEntry("neighborhood", null);

        loadBoth();
        job.refreshDue();

        assertThat(stored(inside))
                .containsEntry("district_status", "AVAILABLE")
                .containsEntry("district", CENTRO)
                .containsEntry("neighborhood", CENTRO_HISTORICO);
        assertThat(stored(outside)).containsEntry("district_status", "OUTSIDE_AREA");
        // The job writes with SQL, and the reports of this test left their locations in the
        // persistence context of its one transaction; a real read is a request of its own.
        entityManager.clear();
        String read = read(inside);
        assertThat((String) JsonPath.read(read, "$.location.district")).isEqualTo(CENTRO);
        assertThat((String) JsonPath.read(read, "$.location.districtStatus"))
                .isEqualTo("AVAILABLE");
    }

    // The job resolves them a batch per transaction; it goes on until none is left.
    @Test
    void theJobResolvesMorePendingLocationsThanOneBatch() {
        int count = 1_001;
        jdbc.update(
                "INSERT INTO incident (reporter_id, title, description, status, reported_at,"
                        + " updated_at) SELECT (SELECT id FROM users WHERE public_id = ?),"
                        + " 'Batch ' || n, 'One of many.', 'REPORTED', now(), now()"
                        + " FROM generate_series(1, ?) AS n",
                citizen,
                count);
        jdbc.update(
                "INSERT INTO location (incident_id, coordinates) SELECT i.id,"
                        + " ST_SetSRID(ST_MakePoint(-4.42, 36.72), 4326)::geography"
                        + " FROM incident i WHERE i.title LIKE 'Batch %'"
                        + " AND i.reporter_id = (SELECT id FROM users WHERE public_id = ?)",
                citizen);
        TestReports.openTheIncidentsWithoutOne(jdbc);
        loadBoth();

        job.refreshDue();

        assertThat(
                        jdbc.queryForList(
                                "SELECT l.district FROM location l JOIN incident i"
                                        + " ON i.id = l.incident_id"
                                        + " WHERE i.reporter_id = (SELECT id FROM users"
                                        + " WHERE public_id = ?)",
                                String.class,
                                citizen))
                .hasSize(count)
                .containsOnly(CENTRO);
    }

    @Test
    void aPendingReportIsShownAsNotAvailable() throws Exception {
        String body = report(IN_THE_HISTORIC_CENTRE);

        assertThat((Object) JsonPath.read(body, "$.location.district")).isNull();
        assertThat((Object) JsonPath.read(body, "$.location.neighborhood")).isNull();
        assertThat((String) JsonPath.read(body, "$.location.districtStatus")).isEqualTo("PENDING");
        assertThat((Object) JsonPath.read(body, "$.location.districtSource")).isNull();
    }

    // Without the neighbourhoods a district would be resolved without its neighbourhood for ever.
    @Test
    void withOnlyTheDistrictsLoadedAReportStaysPending() throws Exception {
        loadDistricts();

        String id = id(report(IN_THE_HISTORIC_CENTRE));
        job.refreshDue();

        assertThat(stored(id)).containsEntry("district_status", "PENDING");
    }

    // T3 of #59: a load never changes a district already set, nor one outside the area.
    @Test
    void aNewLoadNeverChangesADistrictAlreadyResolved() throws Exception {
        loadBoth();
        String inside = id(report(IN_THE_HISTORIC_CENTRE));
        String outside = id(report(OUTSIDE_MALAGA));

        // New boundaries: another name at the first position, and a district over the second.
        jdbc.update("UPDATE boundary SET name = 'RENAMED' WHERE name = ?", CENTRO);
        insertPolygon("DISTRICT", 3, "NEW", square(-4.61, 36.59, -4.59, 36.61));
        job.refreshDue();

        assertThat(stored(inside)).containsEntry("district", CENTRO);
        assertThat(stored(outside))
                .containsEntry("district_status", "OUTSIDE_AREA")
                .containsEntry("district", null);
    }

    // T4 of #59: the inbox filters by district.
    @Test
    void theListFiltersByDistrict() throws Exception {
        String pending = id(report(IN_THE_HISTORIC_CENTRE));
        loadBoth();
        String centro = id(report(IN_CENTRO_ONLY));
        String este = id(report(IN_ESTE));
        String outside = id(report(OUTSIDE_MALAGA));

        assertThat(listed("district", CENTRO)).containsExactly(centro);
        assertThat(listed("district", CENTRO, "district", ESTE))
                .containsExactlyInAnyOrder(centro, este);
        assertThat(listed("district", "Centro")).isEmpty();
        assertThat(listed()).contains(pending, centro, este, outside);
    }

    // The values are read as they come: a name with a comma is one name, not two.
    @Test
    void aDistrictWithACommaIsOneName() throws Exception {
        loadBoth();
        id(report(IN_CENTRO_ONLY));
        id(report(IN_ESTE));

        assertThat(listed("district", CENTRO + "," + ESTE)).isEmpty();
    }

    @Test
    void theMapPositionsAndTheStatisticsFilterByDistrictToo() throws Exception {
        loadBoth();
        String centro = id(report(IN_CENTRO_ONLY));
        id(report(IN_ESTE));

        String positions =
                ok(
                        get("/api/v1/incident-locations")
                                .param("district", CENTRO)
                                .param("size", "100"),
                        operator);
        assertThat(JsonPath.<List<String>>read(positions, "$.content[*].id"))
                .containsExactly(centro);
        String statistics =
                ok(get("/api/v1/incident-statistics").param("district", CENTRO), operator);
        assertThat((Integer) JsonPath.read(statistics, "$.total")).isEqualTo(1);
    }

    @Test
    void aCitizenCannotFilterByDistrict() throws Exception {
        mvc.perform(
                        get(INCIDENTS)
                                .param("district", CENTRO)
                                .header(HttpHeaders.AUTHORIZATION, bearer(citizen)))
                .andExpect(status().isForbidden());
    }

    @Test
    void aDistrictLongerThan100CharactersIsABadRequest() throws Exception {
        mvc.perform(
                        get(INCIDENTS)
                                .param("district", "A".repeat(101))
                                .header(HttpHeaders.AUTHORIZATION, bearer(operator)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("MALFORMED_REQUEST"));
        assertThat(listed("district", "A".repeat(100))).isEmpty();
    }

    @Test
    void listDistrictsGivesTheLoadedDistrictsByName() throws Exception {
        assertThat(JsonPath.<List<String>>read(ok(get(DISTRICTS), operator), "$[*].name"))
                .isEmpty();

        loadBoth();

        assertThat(JsonPath.<List<String>>read(ok(get(DISTRICTS), operator), "$[*].name"))
                .containsExactly(CENTRO, ESTE);
    }

    @Test
    void onlyStaffMayListTheDistricts() throws Exception {
        for (Role role : List.of(Role.TECHNICIAN, Role.ADMINISTRATOR)) {
            ok(get(DISTRICTS), user(role));
        }
        for (Role role : List.of(Role.CITIZEN, Role.ANALYST)) {
            mvc.perform(get(DISTRICTS).header(HttpHeaders.AUTHORIZATION, bearer(user(role))))
                    .andExpect(status().isForbidden());
        }
        mvc.perform(get(DISTRICTS)).andExpect(status().isUnauthorized());
    }

    private void loadBoth() {
        loadDistricts();
        loadFile("NEIGHBOURHOOD");
        insertPolygon("NEIGHBOURHOOD", 1, CENTRO_HISTORICO, HISTORIC_SQUARE);
    }

    private void loadDistricts() {
        loadFile("DISTRICT");
        // Inserted out of order, so the lowest number wins on the line, not the first row.
        insertPolygon("DISTRICT", 2, ESTE, ESTE_SQUARE);
        insertPolygon("DISTRICT", 1, CENTRO, CENTRO_SQUARE);
    }

    // Checked now, so the job finds the copy up to date and never calls the portal.
    private void loadFile(String kind) {
        Timestamp now = Timestamp.from(Instant.now());
        jdbc.update(
                "INSERT INTO boundary_file (kind, source_url, content_hash, loaded_at, checked_at)"
                        + " VALUES (?, 'http://127.0.0.1:9/test', ?, ?, ?)",
                kind,
                "0".repeat(64),
                now,
                now);
    }

    private void insertPolygon(String kind, int number, String name, String wkt) {
        jdbc.update(
                "INSERT INTO boundary (boundary_file_id, number, name, geometry)"
                        + " VALUES ((SELECT id FROM boundary_file WHERE kind = ?), ?, ?,"
                        + " ST_GeomFromText(?, 4326))",
                kind,
                number,
                name,
                wkt);
    }

    private static String square(double west, double south, double east, double north) {
        return "MULTIPOLYGON(((%s %s, %s %s, %s %s, %s %s, %s %s)))"
                .formatted(west, south, east, south, east, north, west, north, west, south);
    }

    /** {@code createIncident} as the citizen at {@code position}; the body of its {@code 201}. */
    private String report(double[] position) throws Exception {
        return mvc.perform(
                        post(INCIDENTS)
                                .header(HttpHeaders.AUTHORIZATION, bearer(citizen))
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(
                                        """
                                        {"title": "Broken streetlight",
                                         "description": "The lamp is off since Monday.",
                                         "location": {"latitude": %s, "longitude": %s}}
                                        """
                                                .formatted(position[0], position[1])))
                .andExpect(status().isCreated())
                .andReturn()
                .getResponse()
                .getContentAsString();
    }

    private String read(String incident) throws Exception {
        return ok(get(INCIDENTS + "/" + incident), operator);
    }

    /** The ids of the first page of {@code listIncidents} as the operator. */
    private List<String> listed(String... nameValuePairs) throws Exception {
        MockHttpServletRequestBuilder request = get(INCIDENTS).param("size", "100");
        for (int i = 0; i < nameValuePairs.length; i += 2) {
            request = request.param(nameValuePairs[i], nameValuePairs[i + 1]);
        }
        return JsonPath.read(ok(request, operator), "$.content[*].id");
    }

    private String ok(MockHttpServletRequestBuilder request, UUID caller) throws Exception {
        ResultActions result =
                mvc.perform(request.header(HttpHeaders.AUTHORIZATION, bearer(caller)));
        return result.andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    }

    private Map<String, Object> stored(String incident) {
        return jdbc.queryForMap(
                "SELECT l.district_status, l.district, l.neighborhood FROM location l"
                        + " JOIN incident i ON i.id = l.incident_id WHERE i.public_id = ?::uuid",
                incident);
    }

    private static String id(String body) {
        return JsonPath.read(body, "$.id");
    }

    private String bearer(UUID user) {
        return tokens.bearer(user, roleOf(user));
    }

    private Role roleOf(UUID user) {
        return Role.valueOf(
                jdbc.queryForObject(
                        "SELECT role FROM users WHERE public_id = ?", String.class, user));
    }

    private UUID user(Role role) {
        return jdbc.queryForObject(
                "INSERT INTO users (name, email, password_hash, role)"
                        + " VALUES (?, ?, '{bcrypt}not-used', ?) RETURNING public_id",
                UUID.class,
                "Test " + role,
                role.name().toLowerCase() + "-" + UUID.randomUUID() + "@example.com",
                role.name());
    }
}
