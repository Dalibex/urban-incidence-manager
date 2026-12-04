package es.uma.urbanpulse.incidents;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import es.uma.urbanpulse.ApiContract;
import es.uma.urbanpulse.TestcontainersConfiguration;
import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.incidents.service.MergeSuggestionService;
import es.uma.urbanpulse.shared.security.TestTokens;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.AbstractMockHttpServletRequestBuilder;
import org.springframework.transaction.annotation.Transactional;

/**
 * The merge suggestions of ADR-0029 ({@code listIncidentMergeSuggestions}): the acceptance criteria
 * of #337 and the case T4 of #340, with the defaults of the ADR (50 m, 30 days, 5 candidates).
 *
 * <p>The incidents are reported through {@code createReport}, as a citizen does, at positions a few
 * metres apart along a meridian (0.0001 degrees of latitude is about 11 m); the statuses and dates
 * staff work would set are set with SQL. Each test runs in a transaction that is rolled back, and
 * every response is checked against the contract.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestTokens.class, ApiContract.EveryResponse.class})
@Transactional
class MergeSuggestionApiIT {

    private static final String API = "/api/v1";
    private static final double LATITUDE = 36.7213;
    private static final double LONGITUDE = -4.4214;

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TestTokens tokens;
    @PersistenceContext private EntityManager entityManager;
    @MockitoSpyBean private MergeSuggestionService suggestions;

    private UUID citizen;
    private UUID operator;
    private UUID administrator;

    @BeforeEach
    void createUsers() {
        citizen = user(Role.CITIZEN);
        operator = user(Role.MUNICIPAL_OPERATOR);
        administrator = user(Role.ADMINISTRATOR);
        // Other tests of the context may leave committed incidents at the same place.
        jdbc.update(
                "UPDATE location SET coordinates = ST_GeogFromText('POINT(0 0)')"
                        + " WHERE ST_DWithin(coordinates, ST_GeogFromText(?), 1000)",
                "POINT(%s %s)".formatted(LONGITUDE, LATITUDE));
    }

    // #337 criterion 1, T4: a report near an open incident is created as always, and the operator
    // gets that incident as a suggestion; reporting never asks for suggestions (criterion 2).
    @Test
    void aReportNearAnOpenIncidentIsCreatedAndGetsItAsASuggestion() throws Exception {
        UUID open = report(0);
        setStatus(open, "ASSIGNED");

        UUID duplicate = report(0.0001);

        verify(suggestions, never()).suggestionsFor(any(), any(), any());
        suggestionsOf(duplicate, operator)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value(open.toString()))
                .andExpect(jsonPath("$[0].status").value("ASSIGNED"))
                .andExpect(jsonPath("$[0].version").value(1))
                .andExpect(jsonPath("$[0].addressStatus").exists());
        double distance =
                JsonPath.parse(contentOf(suggestionsOf(duplicate, operator)))
                        .read("$[0].distanceMeters", Double.class);
        assertThat(distance).isBetween(10.0, 12.5);
    }

    // #337 criterion 1: an incident further than the distance, or reported outside the window,
    // is not suggested.
    @Test
    void anIncidentTooFarOrOutsideTheWindowIsNotSuggested() throws Exception {
        UUID asks = report(0);
        UUID near = report(0.0004);
        report(0.0006);
        UUID older = report(0.0001);
        shiftReportedAt(older, "-31 days");
        UUID newer = report(0.0002);
        shiftReportedAt(newer, "+31 days");
        UUID insideWindow = report(0.0003);
        shiftReportedAt(insideWindow, "-29 days");

        assertThat(suggestedIds(asks, operator)).containsExactly(insideWindow, near);
    }

    // ADR-0029: only the valid targets of a merge are listed, never the incident that asks.
    @Test
    void onlyTheValidTargetsOfAMergeAreSuggested() throws Exception {
        UUID asks = report(0);
        List<UUID> targets =
                List.of(
                        withStatus(0.00005, "REPORTED"),
                        withStatus(0.0001, "VALIDATED"),
                        withStatus(0.00015, "ASSIGNED"),
                        withStatus(0.0002, "IN_PROGRESS"),
                        withStatus(0.00025, "REOPENED"));
        withStatus(0.00003, "RESOLVED");
        withStatus(0.00004, "CLOSED");
        withStatus(0.00006, "REJECTED");
        // A merged incident stays at its place, so it is the likeliest false candidate (#336).
        merged(0.00007, targets.getFirst());

        assertThat(suggestedIds(asks, operator)).containsExactlyElementsOf(targets);
    }

    // The contract: at the same distance, the oldest report first, then by id.
    @Test
    void atTheSameDistanceTheOldestReportComesFirstThenTheId() throws Exception {
        UUID asks = report(0);
        UUID newerReport = report(0.0001);
        UUID firstCreated = report(0.0001);
        UUID secondCreated = report(0.0001);
        UUID oldestReport = report(0.0001);
        shiftReportedAt(oldestReport, "-2 days");
        setReportedAtLike(secondCreated, firstCreated);
        shiftReportedAt(firstCreated, "-1 day");
        shiftReportedAt(secondCreated, "-1 day");

        assertThat(suggestedIds(asks, operator))
                .containsExactly(oldestReport, firstCreated, secondCreated, newerReport);
    }

    // #337 limit case: many candidates give the closest ones, up to the limit of five.
    @Test
    void manyCandidatesGiveTheClosestFive() throws Exception {
        UUID asks = report(0);
        UUID sixth = report(0.0003);
        UUID fifth = report(0.00025);
        UUID third = report(0.00015);
        UUID first = report(0.00005);
        UUID second = report(0.0001);
        UUID fourth = report(0.0002);

        assertThat(suggestedIds(asks, administrator))
                .containsExactly(first, second, third, fourth, fifth)
                .doesNotContain(sixth);
    }

    // #337 limit case: no candidate is an empty list.
    @Test
    void noCandidateIsAnEmptyList() throws Exception {
        UUID alone = report(0);

        suggestionsOf(alone, operator)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));
    }

    // ADR-0029: nothing can be merged from any status other than REPORTED or VALIDATED.
    @ParameterizedTest
    @ValueSource(
            strings = {"ASSIGNED", "IN_PROGRESS", "RESOLVED", "REOPENED", "CLOSED", "REJECTED"})
    void anIncidentThatCannotBeMergedGetsNoSuggestion(String status) throws Exception {
        UUID asks = report(0);
        report(0.0001);
        setStatus(asks, status);

        suggestionsOf(asks, operator)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));
    }

    // A merged incident stays at its place, near the one it was merged into, and gets nothing.
    @Test
    void aMergedIncidentGetsNoSuggestion() throws Exception {
        UUID remains = report(0.0001);
        report(0.0002);
        UUID asks = merged(0, remains);

        suggestionsOf(asks, operator)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));
    }

    @Test
    void aValidatedIncidentGetsSuggestions() throws Exception {
        UUID asks = report(0);
        UUID near = report(0.0001);
        setStatus(asks, "VALIDATED");

        assertThat(suggestedIds(asks, operator)).containsExactly(near);
    }

    // #337 failure cases: 401, 403 and 404 on the read.
    @Test
    void withoutATokenItIsUnauthorized() throws Exception {
        UUID asks = report(0);

        entityManager.flush();
        mvc.perform(get(API + "/incidents/{id}/merge-suggestions", asks))
                .andExpect(status().isUnauthorized());
    }

    @ParameterizedTest
    @EnumSource(
            value = Role.class,
            names = {"CITIZEN", "TECHNICIAN", "ANALYST", "AUDITOR"})
    void otherRolesAreForbidden(Role role) throws Exception {
        UUID asks = report(0);

        suggestionsOf(asks, role == Role.CITIZEN ? citizen : user(role))
                .andExpect(status().isForbidden());
    }

    @Test
    void anUnknownIncidentIsNotFound() throws Exception {
        suggestionsOf(UUID.randomUUID(), operator).andExpect(status().isNotFound());
    }

    @Test
    void aQueryParameterIsABadRequest() throws Exception {
        UUID asks = report(0);

        perform(get(API + "/incidents/{id}/merge-suggestions", asks).param("limit", "10"), operator)
                .andExpect(status().isBadRequest());
    }

    private UUID withStatus(double northOffset, String status) throws Exception {
        UUID incident = report(northOffset);
        setStatus(incident, status);
        return incident;
    }

    /** An incident merged into {@code into}, as the merge of #336 leaves it. */
    private UUID merged(double northOffset, UUID into) throws Exception {
        UUID incident = report(northOffset);
        jdbc.update(
                "UPDATE incident SET status = 'MERGED', version = version + 1,"
                        + " merged_into_id = (SELECT id FROM incident WHERE public_id = ?)"
                        + " WHERE public_id = ?",
                into,
                incident);
        return incident;
    }

    /** Reports an incident {@code northOffset} degrees of latitude north of the base position. */
    private UUID report(double northOffset) throws Exception {
        var body =
                """
                {"title": "Streetlight off", "description": "The lamp is off since Monday.",
                 "location": {"latitude": %s, "longitude": %s}}
                """
                        .formatted(LATITUDE + northOffset, LONGITUDE);
        String created =
                contentOf(
                        perform(
                                        post(API + "/reports")
                                                .contentType(MediaType.APPLICATION_JSON)
                                                .content(body),
                                        citizen)
                                .andExpect(status().isCreated()));
        UUID report = UUID.fromString(JsonPath.read(created, "$.id"));
        return jdbc.queryForObject(
                "SELECT i.public_id FROM report r JOIN incident i ON i.id = r.origin_incident_id"
                        + " WHERE r.public_id = ?",
                UUID.class,
                report);
    }

    /** The status set by staff; the version goes up by one. */
    private void setStatus(UUID incident, String status) {
        jdbc.update(
                "UPDATE incident SET status = ?, version = version + 1,"
                        + " closed_at = CASE WHEN ? = 'CLOSED' THEN now() END WHERE public_id = ?",
                status,
                status,
                incident);
    }

    private void shiftReportedAt(UUID incident, String interval) {
        jdbc.update(
                "UPDATE incident SET reported_at = reported_at + CAST(? AS interval)"
                        + " WHERE public_id = ?",
                interval,
                incident);
    }

    private void setReportedAtLike(UUID incident, UUID other) {
        jdbc.update(
                "UPDATE incident SET reported_at = (SELECT reported_at FROM incident WHERE"
                        + " public_id = ?) WHERE public_id = ?",
                other,
                incident);
    }

    private List<UUID> suggestedIds(UUID incident, UUID caller) throws Exception {
        List<String> ids =
                JsonPath.read(
                        contentOf(suggestionsOf(incident, caller).andExpect(status().isOk())),
                        "$[*].id");
        return ids.stream().map(UUID::fromString).toList();
    }

    private ResultActions suggestionsOf(UUID incident, UUID caller) throws Exception {
        return perform(get(API + "/incidents/{id}/merge-suggestions", incident), caller);
    }

    private ResultActions perform(AbstractMockHttpServletRequestBuilder<?> request, UUID caller)
            throws Exception {
        entityManager.flush();
        entityManager.clear();
        var result =
                mvc.perform(
                        request.header(
                                HttpHeaders.AUTHORIZATION, tokens.bearer(caller, roleOf(caller))));
        entityManager.flush();
        entityManager.clear();
        return result;
    }

    private static String contentOf(ResultActions result) throws Exception {
        return result.andReturn().getResponse().getContentAsString();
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

    private Role roleOf(UUID userId) {
        return Role.valueOf(
                jdbc.queryForObject(
                        "SELECT role FROM users WHERE public_id = ?", String.class, userId));
    }
}
