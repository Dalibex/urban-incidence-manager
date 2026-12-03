package es.uma.urbanpulse.identity;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import es.uma.urbanpulse.ApiContract;
import es.uma.urbanpulse.TestcontainersConfiguration;
import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.shared.security.TestTokens;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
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
 * Tests of {@code getAuditStatistics} (#358, part 1), written from the contract ({@code
 * docs/api/openapi.yml}) and the {@code audit_entry} view, not from the implementation. Every
 * expected figure comes from a worked example with known data. Every check goes through HTTP, and
 * {@link ApiContract} checks every response against the contract.
 *
 * <p>Other integration tests commit entries that can never be deleted, so a test that checks a
 * figure filters by actors or incidents of its own. The only exception is the request with no
 * filter, which checks that the days add up to the total. Each test runs in a transaction that is
 * rolled back, which the append-only triggers allow.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestTokens.class, ApiContract.EveryResponse.class})
@Transactional
@DisplayName("GET /audit-statistics")
class AuditStatisticsApiIT {

    private static final String AUDIT_STATISTICS = "/api/v1/audit-statistics";
    private static final String AUDIT_ENTRIES = "/api/v1/audit-entries";
    private static final Instant T0 = Instant.parse("2026-11-02T09:00:00Z");
    private static final Instant TUESDAY = Instant.parse("2026-11-03T09:00:00Z");
    private static final Instant WEDNESDAY = Instant.parse("2026-11-04T09:00:00Z");
    private static final Instant THURSDAY = Instant.parse("2026-11-05T09:00:00Z");
    private static final Instant FRIDAY = Instant.parse("2026-11-06T09:00:00Z");

    @Autowired private TestTokens tokens;
    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;

    private AuditTestData data;

    private UUID administrator;
    private UUID otherAdministrator;
    private UUID citizen;
    private UUID operator;

    @BeforeEach
    void createUsers() {
        data = new AuditTestData(jdbc, T0);
        administrator = data.user("Isabel Admin", Role.ADMINISTRATOR);
        otherAdministrator = data.user("Pedro Admin", Role.ADMINISTRATOR);
        citizen = data.user("Ana Citizen", Role.CITIZEN);
        operator = data.user("Raul Operator", Role.MUNICIPAL_OPERATOR);
    }

    @Nested
    @DisplayName("who can read it")
    class Roles {

        @ParameterizedTest
        @EnumSource(
                value = Role.class,
                names = {"ADMINISTRATOR", "AUDITOR"})
        @DisplayName("an administrator and an auditor get the aggregates")
        void administratorAndAuditorGetOk(Role role) throws Exception {
            // Arrange
            var reader = data.user("Reader", role);

            // Act
            var result =
                    mvc.perform(
                            get(AUDIT_STATISTICS)
                                    .param("actorId", administrator.toString())
                                    .header(
                                            HttpHeaders.AUTHORIZATION,
                                            tokens.bearer(reader, role)));

            // Assert
            result.andExpect(status().isOk());
        }

        @ParameterizedTest
        @EnumSource(
                value = Role.class,
                names = {"CITIZEN", "MUNICIPAL_OPERATOR", "TECHNICIAN", "ANALYST"})
        @DisplayName("every other role is forbidden")
        void everyOtherRoleIsForbidden(Role role) throws Exception {
            // Arrange
            data.entry(administrator, "CHANGE_ROLE", T0, operator);

            // Act
            var result =
                    mvc.perform(
                            get(AUDIT_STATISTICS)
                                    .param("actorId", administrator.toString())
                                    .header(HttpHeaders.AUTHORIZATION, tokens.bearer(role)));

            // Assert
            result.andExpect(status().isForbidden())
                    .andExpect(
                            content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                    .andExpect(jsonPath("$.total").doesNotExist());
        }

        @Test
        @DisplayName("without a token it is unauthorized")
        void withoutATokenItIsUnauthorized() throws Exception {
            // Arrange
            var request = get(AUDIT_STATISTICS).param("actorId", administrator.toString());

            // Act
            var result = mvc.perform(request);

            // Assert
            result.andExpect(status().isUnauthorized())
                    .andExpect(jsonPath("$.total").doesNotExist());
        }
    }

    @Nested
    @DisplayName("bad requests")
    class BadRequests {

        static Stream<Arguments> badQueries() {
            return Stream.of(
                    Arguments.of("page is not a parameter", List.of("page", "0")),
                    Arguments.of("size is not a parameter", List.of("size", "10")),
                    Arguments.of("sort is not a parameter", List.of("sort", "instant,asc")),
                    Arguments.of("an unknown parameter", List.of("foo", "bar")),
                    Arguments.of("a parameter with no value", List.of("actorId", "")),
                    Arguments.of(
                            "from equal to to",
                            List.of("from", "2026-11-03T09:00:00Z", "to", "2026-11-03T09:00:00Z")),
                    Arguments.of(
                            "from later than to",
                            List.of("from", "2026-11-04T09:00:00Z", "to", "2026-11-03T09:00:00Z")),
                    Arguments.of(
                            "an action with an empty piece", List.of("action", "CREATE_USER,")),
                    Arguments.of("an action that does not exist", List.of("action", "DROP_TABLE")),
                    Arguments.of(
                            "an incidentId that is not a UUID", List.of("incidentId", "12345")));
        }

        @ParameterizedTest(name = "{0}")
        @MethodSource("badQueries")
        @DisplayName("an invalid query is a bad request")
        void invalidQueryIsABadRequest(String ignoredCase, List<String> query) throws Exception {
            // Arrange
            var pairs = query.toArray(String[]::new);

            // Act
            var result = stats(pairs);

            // Assert
            result.andExpect(status().isBadRequest())
                    .andExpect(
                            content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                    .andExpect(jsonPath("$.total").doesNotExist());
        }
    }

    @Nested
    @DisplayName("total and the same filters as the list")
    class Total {

        @Test
        @DisplayName("total equals the entries of the list for an actor")
        void totalMatchesTheListForAnActor() throws Exception {
            // Arrange
            seed();
            var filters = new String[] {"actorId", administrator.toString()};

            // Act
            var total = totalOf(filters);

            // Assert
            assertThat(total).isEqualTo(listTotal(filters)).isEqualTo(5);
        }

        @Test
        @DisplayName("total equals the entries of the list for an actor and an action")
        void totalMatchesTheListForAnActorAndAnAction() throws Exception {
            // Arrange
            seed();
            var filters =
                    new String[] {"actorId", administrator.toString(), "action", "CREATE_USER"};

            // Act
            var total = totalOf(filters);

            // Assert
            assertThat(total).isEqualTo(listTotal(filters)).isEqualTo(1);
        }

        @Test
        @DisplayName("total equals the entries of the list for an incident")
        void totalMatchesTheListForAnIncident() throws Exception {
            // Arrange
            var incident = seed();
            var filters = new String[] {"incidentId", incident.toString()};

            // Act
            var total = totalOf(filters);

            // Assert
            assertThat(total).isEqualTo(listTotal(filters)).isEqualTo(5);
        }

        @Test
        @DisplayName("total equals the entries of the list for an actor and a period")
        void totalMatchesTheListForAnActorAndAPeriod() throws Exception {
            // Arrange
            seed();
            var filters =
                    new String[] {
                        "actorId", administrator.toString(),
                        "from", "2026-11-03T00:00:00Z",
                        "to", "2026-11-05T00:00:00Z"
                    };

            // Act
            var total = totalOf(filters);

            // Assert
            assertThat(total).isEqualTo(listTotal(filters)).isEqualTo(3);
        }

        @Test
        @DisplayName("with no filter the days add up to the total")
        void withNoFilterTheDaysAddUpToTheTotal() throws Exception {
            // Arrange
            seed();

            // Act
            var body = statsBody();

            // Assert
            List<Number> counts = JsonPath.read(body, "$.byDay[*].count");
            Number total = JsonPath.read(body, "$.total");
            assertThat(counts.stream().mapToLong(Number::longValue).sum())
                    .isEqualTo(total.longValue());
            assertThat(listTotal()).isEqualTo(total.longValue());
        }

        static Stream<Arguments> boundaryQueries() {
            return Stream.of(
                    Arguments.of("from only: an entry at from counts", "from", 4),
                    Arguments.of("to only: an entry at to does not count", "to", 3),
                    Arguments.of("from and to: from counts, to does not", "both", 3),
                    Arguments.of("an action with two values", "action", 4),
                    Arguments.of("an actor", "actor", 4),
                    Arguments.of("an incident", "incident", 3),
                    Arguments.of("every filter together", "all", 2));
        }

        @ParameterizedTest(name = "{0}")
        @MethodSource("boundaryQueries")
        @DisplayName("total equals the list at the edges of the period and for each filter")
        void totalMatchesTheListAtTheEdges(String ignoredCase, String kind, int expected)
                throws Exception {
            // Arrange
            var actor = data.user("Edge Actor", Role.TECHNICIAN);
            var incident = data.incident(citizen);
            data.classification(actor, TUESDAY, incident);
            data.classification(actor, WEDNESDAY, incident);
            data.classification(actor, THURSDAY, incident);
            data.entry(actor, "CREATE_USER", WEDNESDAY, operator);
            var from = TUESDAY.toString();
            var to = THURSDAY.toString();
            var filters =
                    switch (kind) {
                        case "from" -> new String[] {"actorId", actor.toString(), "from", from};
                        case "to" -> new String[] {"actorId", actor.toString(), "to", to};
                        case "both" ->
                                new String[] {"actorId", actor.toString(), "from", from, "to", to};
                        case "action" ->
                                new String[] {
                                    "actorId",
                                    actor.toString(),
                                    "action",
                                    "CLASSIFY_INCIDENT,CREATE_USER"
                                };
                        case "actor" -> new String[] {"actorId", actor.toString()};
                        case "incident" -> new String[] {"incidentId", incident.toString()};
                        default ->
                                new String[] {
                                    "actorId",
                                    actor.toString(),
                                    "incidentId",
                                    incident.toString(),
                                    "action",
                                    "CLASSIFY_INCIDENT,CREATE_USER",
                                    "from",
                                    from,
                                    "to",
                                    to
                                };
                    };

            // Act
            var total = totalOf(filters);

            // Assert
            assertThat(total).isEqualTo(listTotal(filters)).isEqualTo(expected);
        }

        @Test
        @DisplayName("filters that match nothing give zeros and empty lists")
        void filtersThatMatchNothingGiveZerosAndEmptyLists() throws Exception {
            // Arrange
            seed();
            var neverActed = UUID.randomUUID().toString();

            // Act
            var result = stats("actorId", neverActed);

            // Assert
            result.andExpect(status().isOk())
                    .andExpect(jsonPath("$.total").value(0))
                    .andExpect(jsonPath("$.byDay").isEmpty())
                    .andExpect(jsonPath("$.byActor").isEmpty())
                    .andExpect(jsonPath("$.timeInStatus").isEmpty())
                    .andExpect(jsonPath("$.rejectedIncidents").value(0))
                    .andExpect(jsonPath("$.reopenedIncidents").value(0));
        }
    }

    @Nested
    @DisplayName("byDay")
    class ByDay {

        @Test
        @DisplayName("counts each entry on its day in Malaga, ordered by day and then by action")
        void countsOnMadridDaysInOrder() throws Exception {
            // Arrange
            // 23:30 UTC on 1 Nov is 00:30 on 2 Nov in Malaga.
            data.entry(
                    administrator, "CREATE_USER", Instant.parse("2026-11-01T23:30:00Z"), operator);
            data.entry(
                    administrator, "CREATE_USER", Instant.parse("2026-11-02T08:00:00Z"), operator);
            // 00:30 UTC on 29 Mar, before the clocks go forward at 01:00 UTC, is 01:30 on 29 Mar.
            data.entry(
                    administrator, "CREATE_USER", Instant.parse("2026-03-29T00:30:00Z"), operator);
            // 22:30 UTC on 25 Oct, after the clocks go back, is 23:30 on 25 Oct.
            data.entry(
                    administrator, "CREATE_USER", Instant.parse("2026-10-25T22:30:00Z"), operator);
            // Inserted last, and its action comes after CREATE_USER in AuditAction.
            data.statusChange(
                    data.incident(citizen),
                    administrator,
                    Instant.parse("2026-11-02T10:00:00Z"),
                    "REPORTED",
                    "VALIDATED",
                    null,
                    null);

            // Act
            var body = statsBody("actorId", administrator.toString());

            // Assert
            assertThat((List<Object>) JsonPath.read(body, "$.byDay"))
                    .containsExactly(
                            dayCount("2026-03-29", "CREATE_USER", 1),
                            dayCount("2026-10-25", "CREATE_USER", 1),
                            dayCount("2026-11-02", "CREATE_USER", 2),
                            dayCount("2026-11-02", "CHANGE_INCIDENT_STATUS", 1));
        }
    }

    @Nested
    @DisplayName("byActor")
    class ByActor {

        @Test
        @DisplayName("keeps the 10 actors with the most entries, most first")
        void keepsTheTenBusiestActors() throws Exception {
            // Arrange
            var incident = data.incident(citizen);
            var actors = new ArrayList<UUID>();
            for (int n = 1; n <= 11; n++) {
                var actor = data.user("Actor %02d".formatted(n), Role.TECHNICIAN);
                actors.add(actor);
                for (int i = 0; i < n; i++) {
                    data.comment(incident, actor, "Note", T0, false);
                }
            }

            // Act
            var body = statsBody("incidentId", incident.toString());

            // Assert
            var expected = new ArrayList<Object>();
            for (int n = 11; n >= 2; n--) {
                expected.add(actorCount(actors.get(n - 1), "Actor %02d".formatted(n), n));
            }
            assertThat((List<Object>) JsonPath.read(body, "$.byActor"))
                    .containsExactlyElementsOf(expected);
        }

        @Test
        @DisplayName("orders actors with the same count by name")
        void ordersTiesByName() throws Exception {
            // Arrange
            var incident = data.incident(citizen);
            // Bea is created before Ana, so only the name puts Ana first.
            var bea = data.user("Bea", Role.TECHNICIAN);
            var ana = data.user("Ana", Role.TECHNICIAN);
            var carl = data.user("Carl", Role.TECHNICIAN);
            for (int i = 0; i < 2; i++) {
                data.comment(incident, bea, "Note", T0, false);
                data.comment(incident, ana, "Note", T0, false);
            }
            for (int i = 0; i < 3; i++) {
                data.comment(incident, carl, "Note", T0, false);
            }

            // Act
            var body = statsBody("incidentId", incident.toString());

            // Assert
            assertThat((List<Object>) JsonPath.read(body, "$.byActor"))
                    .containsExactly(
                            actorCount(carl, "Carl", 3),
                            actorCount(ana, "Ana", 2),
                            actorCount(bea, "Bea", 2));
        }
    }

    @Nested
    @DisplayName("timeInStatus")
    class TimeInStatus {

        @Test
        @DisplayName("measures each closed stay, an information request or a reassignment keeps it")
        void measuresClosedStays() throws Exception {
            // Arrange
            var incident = data.incident(citizen);
            data.statusChange(incident, citizen, T0, null, "REPORTED", null, null);
            data.statusChange(
                    incident,
                    operator,
                    T0.plus(Duration.ofHours(1)),
                    "REPORTED",
                    "REPORTED",
                    null,
                    "{\"action\": \"INFORMATION_REQUESTED\"}");
            data.statusChange(incident, operator, after(2), "REPORTED", "VALIDATED", null, null);
            data.statusChange(
                    incident, operator, after(3), "VALIDATED", "ASSIGNED", null, assigned());
            data.statusChange(
                    incident, operator, after(5), "ASSIGNED", "ASSIGNED", null, assigned());
            data.statusChange(incident, operator, after(12), "ASSIGNED", "IN_PROGRESS", null, null);

            // Act
            var body = statsBody("incidentId", incident.toString());

            // Assert
            assertThat((List<Object>) JsonPath.read(body, "$.timeInStatus"))
                    .containsExactly(
                            stay("REPORTED", 1, 172800, 172800),
                            stay("VALIDATED", 1, 86400, 86400),
                            stay("ASSIGNED", 1, 777600, 777600));
        }

        @Test
        @DisplayName("the reports merged into an incident keep its stay")
        void aMergeIntoTheIncidentKeepsTheStay() throws Exception {
            // Arrange
            var incident = data.incident(citizen);
            data.statusChange(incident, citizen, T0, null, "REPORTED", null, null);
            data.statusChange(incident, operator, after(2), "REPORTED", "VALIDATED", null, null);
            data.statusChange(
                    incident,
                    operator,
                    after(3),
                    "VALIDATED",
                    "VALIDATED",
                    null,
                    "{\"action\": \"REPORTS_MERGED\"}");
            data.statusChange(
                    incident, operator, after(5), "VALIDATED", "ASSIGNED", null, assigned());

            // Act
            var body = statsBody("incidentId", incident.toString());

            // Assert
            assertThat((List<Object>) JsonPath.read(body, "$.timeInStatus"))
                    .containsExactly(
                            stay("REPORTED", 1, 172800, 172800),
                            stay("VALIDATED", 1, 259200, 259200));
        }

        @Test
        @DisplayName("takes the median and the 90th percentile of real stays")
        void takesMedianAndPercentile() throws Exception {
            // Arrange
            for (var seconds : List.of(3600L, 7200L, 36000L)) {
                var incident = data.incident(citizen);
                data.statusChange(incident, citizen, T0, null, "REPORTED", null, null);
                data.statusChange(
                        incident,
                        operator,
                        T0.plusSeconds(seconds),
                        "REPORTED",
                        "VALIDATED",
                        null,
                        null);
            }

            // Act
            var body = statsBody("actorId", operator.toString());

            // Assert
            assertThat((List<Object>) JsonPath.read(body, "$.timeInStatus"))
                    .containsExactly(stay("REPORTED", 3, 7200, 36000));
        }

        @Test
        @DisplayName("rounds a stay of 3600.6 seconds down to 3600")
        void roundsASecondFractionDown() throws Exception {
            // Arrange
            var incident = data.incident(citizen);
            data.statusChange(incident, citizen, T0, null, "REPORTED", null, null);
            data.statusChange(
                    incident,
                    operator,
                    T0.plusSeconds(3600).plus(Duration.ofMillis(600)),
                    "REPORTED",
                    "VALIDATED",
                    null,
                    null);

            // Act
            var body = statsBody("actorId", operator.toString());

            // Assert
            assertThat((List<Object>) JsonPath.read(body, "$.timeInStatus"))
                    .containsExactly(stay("REPORTED", 1, 3600, 3600));
        }

        @Test
        @DisplayName("counts a stay whose ending change is in the period, with its full duration")
        void countsAStayThatEndsInThePeriod() throws Exception {
            // Arrange
            var incident = threeChanges();

            // Act
            // The period holds the validation (T0 + 2 days) but not the creation (T0).
            var body =
                    statsBody(
                            "incidentId", incident.toString(),
                            "from", T0.plus(Duration.ofDays(1)).toString(),
                            "to", T0.plus(Duration.ofHours(60)).toString());

            // Assert
            assertThat((List<Object>) JsonPath.read(body, "$.timeInStatus"))
                    .containsExactly(stay("REPORTED", 1, 172800, 172800));
        }

        @Test
        @DisplayName("does not count a stay that starts in the period and ends after it")
        void doesNotCountAStayThatEndsAfterThePeriod() throws Exception {
            // Arrange
            var incident = threeChanges();

            // Act
            // The period holds the creation (T0) but not the validation (T0 + 2 days).
            var body =
                    statsBody(
                            "incidentId", incident.toString(),
                            "from", T0.toString(),
                            "to", T0.plus(Duration.ofDays(1)).toString());

            // Assert
            assertThat((List<Object>) JsonPath.read(body, "$.timeInStatus")).isEmpty();
        }

        @Test
        @DisplayName("is empty, and so are the counters, when only user actions match")
        void isEmptyWhenOnlyUserActionsMatch() throws Exception {
            // Arrange
            data.entry(administrator, "CREATE_USER", T0, operator);
            var rejected = data.incident(citizen);
            data.statusChange(rejected, citizen, T0, null, "REPORTED", null, null);
            data.statusChange(
                    rejected, administrator, after(1), "REPORTED", "REJECTED", null, null);
            var reopened = data.incident(citizen);
            data.statusChange(reopened, citizen, T0, null, "REPORTED", null, null);
            data.statusChange(
                    reopened, administrator, after(1), "RESOLVED", "REOPENED", null, null);

            // Act
            var result = stats("actorId", administrator.toString(), "action", "CREATE_USER");

            // Assert
            result.andExpect(status().isOk())
                    .andExpect(jsonPath("$.total").value(1))
                    .andExpect(jsonPath("$.timeInStatus").isEmpty())
                    .andExpect(jsonPath("$.rejectedIncidents").value(0))
                    .andExpect(jsonPath("$.reopenedIncidents").value(0));
        }

        /** Creation at T0, validation at T0 + 2 days and assignment at T0 + 3 days. */
        private UUID threeChanges() {
            var incident = data.incident(citizen);
            data.statusChange(incident, citizen, T0, null, "REPORTED", null, null);
            data.statusChange(incident, operator, after(2), "REPORTED", "VALIDATED", null, null);
            data.statusChange(
                    incident, operator, after(3), "VALIDATED", "ASSIGNED", null, assigned());
            return incident;
        }
    }

    @Nested
    @DisplayName("rejected and reopened incidents")
    class RejectedAndReopened {

        @Test
        @DisplayName("counts distinct incidents, not entries")
        void countsDistinctIncidents() throws Exception {
            // Arrange
            var rejected = data.incident(citizen);
            data.statusChange(rejected, citizen, T0, null, "REPORTED", null, null);
            data.statusChange(rejected, operator, after(1), "REPORTED", "REJECTED", null, null);
            var reopened = data.incident(citizen);
            data.statusChange(reopened, citizen, T0, null, "REPORTED", null, null);
            data.statusChange(reopened, operator, after(1), "RESOLVED", "REOPENED", null, null);
            data.statusChange(reopened, operator, after(3), "RESOLVED", "REOPENED", null, null);

            // Act
            var result = stats("actorId", operator.toString());

            // Assert
            result.andExpect(status().isOk())
                    .andExpect(jsonPath("$.rejectedIncidents").value(1))
                    .andExpect(jsonPath("$.reopenedIncidents").value(1));
        }
    }

    @Nested
    @DisplayName("free text")
    class FreeText {

        @Test
        @DisplayName("the response holds neither a reason, nor a team, nor a comment")
        void holdsNoFreeText() throws Exception {
            // Arrange
            var marker = "FREE-TEXT-" + UUID.randomUUID();
            var incident = data.incident(citizen);
            data.statusChange(incident, citizen, T0, null, "REPORTED", null, null);
            data.statusChange(incident, operator, after(1), "REPORTED", "REJECTED", marker, null);
            data.statusChange(
                    incident,
                    operator,
                    after(2),
                    "VALIDATED",
                    "ASSIGNED",
                    null,
                    "{\"departmentId\": \""
                            + UUID.randomUUID()
                            + "\", \"team\": \""
                            + marker
                            + "\"}");
            data.comment(incident, operator, marker, after(3), false);

            // Act
            var body = statsBody("incidentId", incident.toString());

            // Assert
            assertThat(body).doesNotContain(marker);
        }
    }

    // Seeds, requests and inserts.

    /**
     * Entries of the test: an incident created by the citizen, validated and assigned by {@link
     * #administrator}, commented by {@link #otherAdministrator} and classified by {@link
     * #administrator}; and three entries of {@code audit_log}. Returns the incident. The five
     * entries of the incident are all about it; {@link #administrator} made five entries in total.
     */
    private UUID seed() {
        var incident = data.incident(citizen);
        data.statusChange(incident, citizen, T0, null, "REPORTED", null, null);
        data.statusChange(incident, administrator, TUESDAY, "REPORTED", "VALIDATED", null, null);
        data.statusChange(
                incident, administrator, WEDNESDAY, "VALIDATED", "ASSIGNED", null, assigned());
        data.comment(incident, otherAdministrator, "On my way", THURSDAY, false);
        data.classification(administrator, FRIDAY, incident);
        data.entry(administrator, "CREATE_USER", T0, operator);
        data.entry(administrator, "CHANGE_ROLE", TUESDAY, operator);
        data.entry(otherAdministrator, "CREATE_USER", TUESDAY, operator);
        return incident;
    }

    private static Instant after(int days) {
        return T0.plus(Duration.ofDays(days));
    }

    private static String assigned() {
        return "{\"departmentId\": \"" + UUID.randomUUID() + "\"}";
    }

    private static Map<String, Object> dayCount(String day, String action, int count) {
        return Map.of("day", day, "action", action, "count", count);
    }

    private static Map<String, Object> actorCount(UUID actor, String name, int count) {
        return Map.of("actor", Map.of("id", actor.toString(), "name", name), "count", count);
    }

    private static Map<String, Object> stay(String status, int stays, int median, int p90) {
        return Map.of("status", status, "stays", stays, "medianSeconds", median, "p90Seconds", p90);
    }

    /**
     * The statistics as the administrator, with the query parameters given as name, value pairs.
     */
    private ResultActions stats(String... nameValuePairs) throws Exception {
        return mvc.perform(asAdministrator(AUDIT_STATISTICS, nameValuePairs));
    }

    private MockHttpServletRequestBuilder asAdministrator(String path, String... nameValuePairs) {
        var request =
                get(path)
                        .header(
                                HttpHeaders.AUTHORIZATION,
                                tokens.bearer(administrator, Role.ADMINISTRATOR));
        for (int i = 0; i < nameValuePairs.length; i += 2) {
            request.param(nameValuePairs[i], nameValuePairs[i + 1]);
        }
        return request;
    }

    private String statsBody(String... nameValuePairs) throws Exception {
        return stats(nameValuePairs)
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString();
    }

    private long totalOf(String... nameValuePairs) throws Exception {
        Number total = JsonPath.read(statsBody(nameValuePairs), "$.total");
        return total.longValue();
    }

    /** The {@code totalElements} of the list of entries with the same filters. */
    private long listTotal(String... nameValuePairs) throws Exception {
        var body =
                mvc.perform(asAdministrator(AUDIT_ENTRIES, nameValuePairs))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        Number total = JsonPath.read(body, "$.page.totalElements");
        return total.longValue();
    }
}
