package es.uma.urbanpulse.identity;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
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
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;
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
 * Acceptance tests of #64 for {@code listAuditEntries} (#41): T2 to T4 and T6 to T11. T5 is the
 * contract, checked on every response by {@link ApiContract}; T1 (the screen) is manual, and the
 * screen side of T9 and T10 is in {@code AuditLogPage.test.tsx}.
 *
 * <p>They are written from the issue, the contract ({@code docs/api/openapi.yml}) and {@code
 * docs/security.md}, not from the implementation. Users and entries are inserted with SQL, except
 * in T11, where the entry is written by a real classification. Every check of behaviour goes
 * through HTTP.
 *
 * <p>Other integration tests commit entries that can never be deleted, so a test never lists the
 * whole trail: it filters by actors of its own, created for each test. Each test runs in a
 * transaction that is rolled back, which the append-only trigger allows.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestTokens.class, ApiContract.EveryResponse.class})
@Transactional
class AuditLogApiIT {

    private static final String AUDIT_ENTRIES = "/api/v1/audit-entries";
    private static final Instant MONDAY = Instant.parse("2026-11-02T09:00:00Z");
    private static final Instant TUESDAY = Instant.parse("2026-11-03T09:00:00Z");
    private static final Instant WEDNESDAY = Instant.parse("2026-11-04T09:00:00Z");
    private static final Instant THURSDAY = Instant.parse("2026-11-05T09:00:00Z");
    private static final Instant FRIDAY = Instant.parse("2026-11-06T09:00:00Z");

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TestTokens tokens;

    private UUID administrator;
    private UUID otherAdministrator;
    private UUID technician;

    @BeforeEach
    void createUsers() {
        administrator = user("Isabel Admin", Role.ADMINISTRATOR);
        otherAdministrator = user("Pedro Admin", Role.ADMINISTRATOR);
        technician = user("Sergio Technician", Role.TECHNICIAN);
    }

    // T2: only administrators read the trail.
    @ParameterizedTest
    @EnumSource(
            value = Role.class,
            names = {"CITIZEN", "MUNICIPAL_OPERATOR", "TECHNICIAN", "ANALYST"})
    void everyOtherRoleIsForbidden(Role role) throws Exception {
        entry(administrator, "CHANGE_ROLE", MONDAY, technician);

        mvc.perform(
                        get(AUDIT_ENTRIES)
                                .param("actorId", administrator.toString())
                                .header(HttpHeaders.AUTHORIZATION, tokens.bearer(role)))
                .andExpect(status().isForbidden())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.content").doesNotExist());
    }

    // T2: the administrator reads the entry: who, what, when and on which record.
    @Test
    void administratorReadsWhoDidWhatWhenAndOnWhichRecord() throws Exception {
        var id = entry(administrator, "CHANGE_ROLE", MONDAY, technician);

        list("actorId", administrator.toString())
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.page.totalElements").value(1))
                .andExpect(jsonPath("$.content[0].id").value(id.toString()))
                .andExpect(jsonPath("$.content[0].instant").value("2026-11-02T09:00:00Z"))
                .andExpect(jsonPath("$.content[0].actor.id").value(administrator.toString()))
                .andExpect(jsonPath("$.content[0].actor.name").value("Isabel Admin"))
                .andExpect(jsonPath("$.content[0].action").value("CHANGE_ROLE"))
                .andExpect(jsonPath("$.content[0].target.type").value("USER"))
                .andExpect(jsonPath("$.content[0].target.id").value(technician.toString()))
                .andExpect(jsonPath("$.content[0].target.label").value("Sergio Technician"))
                .andExpect(jsonPath("$.content[0].details.before.role").value("TECHNICIAN"))
                .andExpect(jsonPath("$.content[0].details.after.role").value("MUNICIPAL_OPERATOR"));
    }

    // T2: the names are the current ones, and a record that no longer exists has no label.
    @Test
    void namesAreTheCurrentOnesAndAMissingRecordHasNoLabel() throws Exception {
        entry(administrator, "CHANGE_ROLE", MONDAY, technician);
        var gone = UUID.randomUUID();
        entry(administrator, "DISABLE_USER", TUESDAY, gone);
        jdbc.update("UPDATE users SET name = 'Isabel Romero' WHERE public_id = ?", administrator);
        jdbc.update("UPDATE users SET name = 'Sergio Molina' WHERE public_id = ?", technician);

        list("actorId", administrator.toString())
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content[0].target.id").value(gone.toString()))
                .andExpect(jsonPath("$.content[0].target.label").doesNotExist())
                .andExpect(jsonPath("$.content[1].actor.name").value("Isabel Romero"))
                .andExpect(jsonPath("$.content[1].target.label").value("Sergio Molina"));
    }

    // T3: actor, actions and range together; `from` is included and `to` is not.
    @Test
    void filtersByActorActionsAndRangeTogether() throws Exception {
        entry(administrator, "CREATE_USER", MONDAY, technician);
        var wanted = entry(administrator, "CHANGE_ROLE", TUESDAY, technician);
        entry(administrator, "DISABLE_USER", WEDNESDAY, technician);
        entry(administrator, "UPDATE_USER", TUESDAY, technician);
        entry(otherAdministrator, "CHANGE_ROLE", TUESDAY, technician);

        list(
                        "actorId", administrator.toString(),
                        "action", "CHANGE_ROLE",
                        "action", "DISABLE_USER",
                        "from", "2026-11-03T09:00:00Z",
                        "to", "2026-11-04T09:00:00Z")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.page.totalElements").value(1))
                .andExpect(jsonPath("$.content[0].id").value(wanted.toString()));
    }

    // T3: consecutive ranges never count an entry twice, and together they hold every entry.
    @Test
    void consecutiveRangesCountEachEntryOnce() throws Exception {
        entry(administrator, "CREATE_USER", MONDAY, technician);
        entry(administrator, "CHANGE_ROLE", TUESDAY, technician);
        entry(administrator, "DISABLE_USER", WEDNESDAY, technician);

        var first = ids("from", "2026-11-02T00:00:00Z", "to", "2026-11-03T09:00:00Z");
        var second = ids("from", "2026-11-03T09:00:00Z", "to", "2026-11-05T00:00:00Z");

        assertThat(first).hasSize(1).doesNotContainAnyElementsOf(second);
        assertThat(second).hasSize(2);
    }

    // T3: newest first by default, and the opposite with sort.
    @Test
    void newestFirstByDefaultAndOldestFirstOnRequest() throws Exception {
        var monday = entry(administrator, "CREATE_USER", MONDAY, technician);
        var wednesday = entry(administrator, "DISABLE_USER", WEDNESDAY, technician);
        var tuesday = entry(administrator, "CHANGE_ROLE", TUESDAY, technician);

        assertThat(ids()).containsExactly(wednesday, tuesday, monday);
        assertThat(ids("sort", "instant,asc")).containsExactly(monday, tuesday, wednesday);
    }

    // T3: entries of the same instant keep one order across pages: every entry once, none lost.
    @Test
    void pagesOfEntriesWithTheSameInstantHoldEachEntryOnce() throws Exception {
        var all = new ArrayList<UUID>();
        for (int i = 0; i < 5; i++) {
            all.add(entry(administrator, "UPDATE_USER", THURSDAY, technician));
        }

        var pages = new ArrayList<UUID>();
        for (int page = 0; page < 3; page++) {
            var body =
                    list("actorId", administrator.toString(), "size", "2", "page", "" + page)
                            .andExpect(status().isOk())
                            .andExpect(jsonPath("$.page.totalElements").value(5))
                            .andExpect(jsonPath("$.page.totalPages").value(3))
                            .andReturn()
                            .getResponse()
                            .getContentAsString();
            pages.addAll(idsIn(body));
        }

        assertThat(pages).doesNotHaveDuplicates().containsExactlyInAnyOrderElementsOf(all);
        // The same request twice gives the same order.
        assertThat(ids("size", "5")).containsExactlyElementsOf(pages);
    }

    // T4: the trail has no operation to create, change or delete an entry.
    @Test
    void noRequestCreatesChangesOrDeletesAnEntry() throws Exception {
        var id = entry(administrator, "CHANGE_ROLE", MONDAY, technician);
        var admin = tokens.bearer(administrator, Role.ADMINISTRATOR);
        var body = "{\"action\":\"CREATE_USER\"}";

        List<MockHttpServletRequestBuilder> requests =
                List.of(
                        post(AUDIT_ENTRIES).contentType(MediaType.APPLICATION_JSON).content(body),
                        put(AUDIT_ENTRIES + "/" + id)
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(body),
                        patch(AUDIT_ENTRIES + "/" + id)
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(body),
                        delete(AUDIT_ENTRIES + "/" + id),
                        delete(AUDIT_ENTRIES));
        for (var request : requests) {
            var answer =
                    mvc.perform(request.header(HttpHeaders.AUTHORIZATION, admin))
                            .andReturn()
                            .getResponse()
                            .getStatus();
            // The API has no rule for them, so the security filters refuse them (deny by default).
            assertThat(answer).as(request.toString()).isEqualTo(403);
        }

        assertThat(
                        jdbc.queryForObject(
                                "SELECT action FROM audit_log WHERE public_id = ?",
                                String.class,
                                id))
                .isEqualTo("CHANGE_ROLE");
        assertThat(ids()).containsExactly(id);
    }

    // T6: `from` must be earlier than `to`.
    @ParameterizedTest
    @ValueSource(strings = {"2026-11-03T09:00:00Z", "2026-11-04T00:00:00Z"})
    void fromNotEarlierThanToIsABadRequest(String from) throws Exception {
        expectBadRequest(list("from", from, "to", "2026-11-03T09:00:00Z"));
    }

    // T6: a date-time without an offset is not an instant.
    @Test
    void aDateTimeWithoutOffsetIsABadRequest() throws Exception {
        expectBadRequest(list("from", "2026-11-01T00:00:00"));
        expectBadRequest(list("to", "2026-11-01"));
    }

    // #432: a date outside the years the database holds is a 400 that names the parameter, as on
    // the other listings, and the first one when both are; the last year still works.
    @Test
    void aDateOutsideTheStorableYearsIsABadRequestAndYear9999Works() throws Exception {
        expectInvalidValue(list("from", "+300000-01-01T00:00:00Z"), "from");
        expectInvalidValue(list("to", "+300000-01-01T00:00:00Z"), "to");
        expectInvalidValue(list("from", "-0001-01-01T00:00:00Z"), "from");
        expectInvalidValue(
                list("from", "+300000-01-01T00:00:00Z", "to", "+300001-01-01T00:00:00Z"), "from");

        list("from", "9999-12-31T00:00:00Z").andExpect(status().isOk());
    }

    // #432, #406: the token and the role are checked before the dates.
    @Test
    void noTokenOrAnotherRoleComesBeforeAnUnstorableDate() throws Exception {
        mvc.perform(get(AUDIT_ENTRIES).param("from", "+300000-01-01T00:00:00Z"))
                .andExpect(status().isUnauthorized());
        mvc.perform(
                        get(AUDIT_ENTRIES)
                                .param("from", "+300000-01-01T00:00:00Z")
                                .header(HttpHeaders.AUTHORIZATION, tokens.bearer(Role.ANALYST)))
                .andExpect(status().isForbidden());
    }

    // T7: an unknown action, an actor that is not a UUID, a page size out of range, an unknown or
    // empty parameter, an unknown sort property.
    @Test
    void invalidValuesAreABadRequest() throws Exception {
        expectBadRequest(list("action", "DROP_TABLE"));
        expectBadRequest(list("action", "change_role"));
        expectBadRequest(list("action", "CREATE_USER,"));
        expectBadRequest(list("action", ""));
        expectBadRequest(list("actorId", "not-a-uuid"));
        expectBadRequest(list("size", "101"));
        expectBadRequest(list("size", "0"));
        expectBadRequest(list("page", "-1"));
        expectBadRequest(list("sort", "action"));
        expectBadRequest(list("actor", administrator.toString()));
    }

    // T7: the largest page size is allowed.
    @Test
    void aPageOfOneHundredIsAllowed() throws Exception {
        list("actorId", administrator.toString(), "size", "100")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.page.size").value(100));
    }

    // #282: page times size beyond what a query can skip is a 400, not a 500; the largest that
    // fits is an empty page.
    @Test
    void aPageTooFarIsABadRequestAndTheLastOneThatFitsIsEmpty() throws Exception {
        expectBadRequest(list("page", "21474837", "size", "100"));

        list("page", "21474836", "size", "100")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content.length()").value(0));
    }

    // T8
    @Test
    void withoutAValidTokenItIsUnauthorized() throws Exception {
        mvc.perform(get(AUDIT_ENTRIES))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.content").doesNotExist());
        mvc.perform(get(AUDIT_ENTRIES).header(HttpHeaders.AUTHORIZATION, "Bearer not-a-token"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.content").doesNotExist());
    }

    // T9: filters that match nothing, an actor who never acted included, are an empty page.
    @Test
    void filtersThatMatchNothingAreAnEmptyPage() throws Exception {
        entry(administrator, "CHANGE_ROLE", MONDAY, technician);

        for (var query :
                List.of(
                        List.of("actorId", administrator.toString(), "action", "ENABLE_USER"),
                        List.of(
                                "actorId",
                                administrator.toString(),
                                "from",
                                "2026-11-03T00:00:00Z"),
                        List.of("actorId", UUID.randomUUID().toString()),
                        List.of("actorId", otherAdministrator.toString()))) {
            list(query.toArray(String[]::new))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.content").isEmpty())
                    .andExpect(jsonPath("$.page.totalElements").value(0));
        }
    }

    // T11: the entry of a real change holds the values it changed, never personal data.
    @Test
    void anEntryOfARealChangeHoldsNoPersonalData() throws Exception {
        var operator = user("Raúl Operator", Role.MUNICIPAL_OPERATOR);
        var citizen = user("Ana Citizen", Role.CITIZEN);
        var category =
                jdbc.queryForObject(
                        "INSERT INTO category (name, is_active) VALUES (?, true) RETURNING public_id",
                        UUID.class,
                        "Lighting " + UUID.randomUUID());
        var incident = incident(citizen);

        mvc.perform(
                        patch("/api/v1/incidents/" + incident)
                                .header(
                                        HttpHeaders.AUTHORIZATION,
                                        tokens.bearer(operator, Role.MUNICIPAL_OPERATOR))
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(
                                        """
                                        {"version": 0, "categoryId": "%s", "priority": "HIGH",
                                         "priorityReason": "Dark crossing"}
                                        """
                                                .formatted(category)))
                .andExpect(status().isOk());

        var body =
                list("actorId", operator.toString())
                        .andExpect(status().isOk())
                        .andExpect(jsonPath("$.page.totalElements").value(1))
                        .andExpect(jsonPath("$.content[0].action").value("CLASSIFY_INCIDENT"))
                        .andExpect(jsonPath("$.content[0].actor.name").value("Raúl Operator"))
                        .andExpect(jsonPath("$.content[0].target.type").value("INCIDENT"))
                        .andExpect(jsonPath("$.content[0].target.id").value(incident.toString()))
                        .andExpect(jsonPath("$.content[0].target.label").value("Broken bench"))
                        .andExpect(jsonPath("$.content[0].details.before.categoryId").isEmpty())
                        .andExpect(
                                jsonPath("$.content[0].details.after.categoryId")
                                        .value(category.toString()))
                        .andExpect(jsonPath("$.content[0].details.after.priority").value("HIGH"))
                        .andReturn()
                        .getResponse()
                        .getContentAsString();

        assertThat(body)
                .doesNotContain(emailOf(operator), emailOf(citizen), passwordHashOf(operator))
                .doesNotContainIgnoringCase("email")
                .doesNotContainIgnoringCase("password")
                .doesNotContainIgnoringCase("hash")
                .doesNotContainIgnoringCase("token");
    }

    // T11: no response holds the email or the hash of the actor or of the target.
    @Test
    void theListHoldsNoEmailHashOrToken() throws Exception {
        entry(administrator, "CHANGE_ROLE", MONDAY, technician);

        var body =
                list("actorId", administrator.toString())
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();

        assertThat(body)
                .doesNotContain(emailOf(administrator), emailOf(technician))
                .doesNotContain(passwordHashOf(administrator), passwordHashOf(technician))
                .doesNotContainIgnoringCase("email")
                .doesNotContainIgnoringCase("password")
                .doesNotContainIgnoringCase("token");
    }

    /**
     * #355 (part 2): the entries the {@code audit_entry} view derives from the status changes,
     * assignments and comments of the incidents, next to the ones written in {@code audit_log}.
     * Each test reads one incident of its own with {@code incidentId}, so the entries other
     * integration tests committed never show up.
     */
    @Nested
    @DisplayName("changes of the incidents (#355)")
    class IncidentChanges {

        private UUID citizen;
        private UUID operator;
        private UUID incidentId;

        @BeforeEach
        void createIncident() {
            citizen = user("Ana Citizen", Role.CITIZEN);
            operator = user("Raúl Operator", Role.MUNICIPAL_OPERATOR);
            incidentId = incident(citizen);
        }

        // One entry per source: the action, the actor, the instant and the incident as target.

        @Test
        @DisplayName("the creation of an incident is a status change of its citizen")
        void creationIsAStatusChangeOfTheCitizen() throws Exception {
            var id = statusChange(incidentId, citizen, MONDAY, null, "REPORTED", null, null);

            expectOneEntry(id, "CHANGE_INCIDENT_STATUS", citizen, "2026-11-02T09:00:00Z");
        }

        @Test
        @DisplayName("a status change with a reason is a status change entry")
        void statusChangeWithAReasonIsAStatusChange() throws Exception {
            var id =
                    statusChange(
                            incidentId,
                            operator,
                            TUESDAY,
                            "REPORTED",
                            "VALIDATED",
                            "Checked",
                            null);

            expectOneEntry(id, "CHANGE_INCIDENT_STATUS", operator, "2026-11-03T09:00:00Z");
        }

        @Test
        @DisplayName("an assignment with a team is an assignment entry")
        void assignmentIsAnAssignmentEntry() throws Exception {
            var id =
                    statusChange(
                            incidentId,
                            operator,
                            WEDNESDAY,
                            "VALIDATED",
                            "ASSIGNED",
                            null,
                            assignmentData(UUID.randomUUID(), UUID.randomUUID(), "Night crew"));

            expectOneEntry(id, "ASSIGN_INCIDENT", operator, "2026-11-04T09:00:00Z");
        }

        @Test
        @DisplayName("an internal comment is a comment entry of its author")
        void commentIsACommentEntryOfItsAuthor() throws Exception {
            var id = comment(incidentId, operator, "Called the owner", THURSDAY, false);

            expectOneEntry(id, "COMMENT_INCIDENT", operator, "2026-11-05T09:00:00Z");
        }

        @Test
        @DisplayName("a classification is a classification entry that audit_log already holds")
        void classificationIsAClassificationEntry() throws Exception {
            var id = classification(operator, FRIDAY, incidentId);

            expectOneEntry(id, "CLASSIFY_INCIDENT", operator, "2026-11-06T09:00:00Z");
        }

        // The details of each action.

        @Test
        @DisplayName("a creation has an empty before and REPORTED after, without a reason")
        void creationDetails() throws Exception {
            statusChange(incidentId, citizen, MONDAY, null, "REPORTED", null, null);

            forIncident()
                    .andExpect(jsonPath("$.content[0].details.before").isEmpty())
                    .andExpect(jsonPath("$.content[0].details.after.status").value("REPORTED"))
                    .andExpect(jsonPath("$.content[0].details.after.reasonGiven").value(false));
        }

        @Test
        @DisplayName(
                "a status change holds the status before and after and that a reason was given")
        void statusChangeDetails() throws Exception {
            statusChange(incidentId, operator, TUESDAY, "REPORTED", "VALIDATED", "Checked", null);

            forIncident()
                    .andExpect(jsonPath("$.content[0].details.before.status").value("REPORTED"))
                    .andExpect(jsonPath("$.content[0].details.after.status").value("VALIDATED"))
                    .andExpect(jsonPath("$.content[0].details.after.reasonGiven").value(true));
        }

        @ParameterizedTest
        @NullAndEmptySource
        @DisplayName("a missing or empty reason is not a reason given")
        void noReasonIsNotAReasonGiven(String reason) throws Exception {
            statusChange(incidentId, operator, TUESDAY, "REPORTED", "VALIDATED", reason, null);

            forIncident()
                    .andExpect(jsonPath("$.content[0].details.after.reasonGiven").value(false));
        }

        @Test
        @DisplayName(
                "an information request, REPORTED to REPORTED, has its own action and no status before or"
                        + " after")
        void informationRequestDetails() throws Exception {
            statusChange(
                    incidentId,
                    operator,
                    TUESDAY,
                    "REPORTED",
                    "REPORTED",
                    "Which street?",
                    "{\"action\": \"INFORMATION_REQUESTED\"}");

            forIncident()
                    .andExpect(
                            jsonPath("$.content[0].action").value("REQUEST_INCIDENT_INFORMATION"))
                    .andExpect(jsonPath("$.content[0].details.before").isEmpty())
                    .andExpect(jsonPath("$.content[0].details.after").isEmpty());
        }

        @Test
        @DisplayName(
                "an assignment holds the department, the technician, their current names and that"
                        + " a team was given")
        void assignmentDetails() throws Exception {
            var departmentName = "Street lighting " + UUID.randomUUID();
            var department =
                    jdbc.queryForObject(
                            "INSERT INTO department (name, is_active) VALUES (?, true)"
                                    + " RETURNING public_id",
                            UUID.class,
                            departmentName);
            var assignee = technician;
            statusChange(
                    incidentId,
                    operator,
                    WEDNESDAY,
                    "VALIDATED",
                    "ASSIGNED",
                    null,
                    assignmentData(department, assignee, "Night crew"));

            forIncident()
                    .andExpect(jsonPath("$.content[0].details.before.status").value("VALIDATED"))
                    .andExpect(jsonPath("$.content[0].details.after.status").value("ASSIGNED"))
                    .andExpect(
                            jsonPath("$.content[0].details.after.departmentId")
                                    .value(department.toString()))
                    .andExpect(
                            jsonPath("$.content[0].details.after.technicianId")
                                    .value(assignee.toString()))
                    .andExpect(
                            jsonPath("$.content[0].details.after.departmentName")
                                    .value(departmentName))
                    .andExpect(
                            jsonPath("$.content[0].details.after.technicianName")
                                    .value("Sergio Technician"))
                    .andExpect(jsonPath("$.content[0].details.after.teamGiven").value(true));
        }

        @Test
        @DisplayName("a reassignment keeps ASSIGNED as the status before and after")
        void reassignmentDetails() throws Exception {
            statusChange(
                    incidentId,
                    operator,
                    WEDNESDAY,
                    "ASSIGNED",
                    "ASSIGNED",
                    null,
                    assignmentData(UUID.randomUUID(), technician, "Day crew"));

            forIncident()
                    .andExpect(jsonPath("$.content[0].action").value("ASSIGN_INCIDENT"))
                    .andExpect(jsonPath("$.content[0].details.before.status").value("ASSIGNED"))
                    .andExpect(jsonPath("$.content[0].details.after.status").value("ASSIGNED"));
        }

        @Test
        @DisplayName("an assignment to a department alone has no technician and no team")
        void assignmentWithoutTechnicianNorTeamDetails() throws Exception {
            var department = UUID.randomUUID();
            statusChange(
                    incidentId,
                    operator,
                    WEDNESDAY,
                    "VALIDATED",
                    "ASSIGNED",
                    null,
                    assignmentData(department, null, null));

            forIncident()
                    .andExpect(
                            jsonPath("$.content[0].details.after.departmentId")
                                    .value(department.toString()))
                    .andExpect(jsonPath("$.content[0].details.after.technicianId").doesNotExist())
                    .andExpect(jsonPath("$.content[0].details.after.technicianName").doesNotExist())
                    // The department does not exist: its id stays and its name is left out.
                    .andExpect(jsonPath("$.content[0].details.after.departmentName").doesNotExist())
                    .andExpect(jsonPath("$.content[0].details.after.teamGiven").value(false));
        }

        @Test
        @DisplayName(
                "an assignment without associated data is an entry with no keys, not a failure")
        void assignmentWithoutAssociatedDataDetails() throws Exception {
            statusChange(incidentId, operator, WEDNESDAY, "VALIDATED", "ASSIGNED", null, null);

            forIncident()
                    .andExpect(jsonPath("$.content[0].action").value("ASSIGN_INCIDENT"))
                    .andExpect(jsonPath("$.content[0].details.after.departmentId").doesNotExist())
                    .andExpect(jsonPath("$.content[0].details.after.technicianId").doesNotExist())
                    .andExpect(jsonPath("$.content[0].details.after.teamGiven").value(false));
        }

        @ParameterizedTest
        @CsvSource({"false,true", "true,false"})
        @DisplayName("a comment holds only whether it is internal")
        void commentDetails(boolean visibleToCitizen, boolean internal) throws Exception {
            comment(incidentId, operator, "A note", THURSDAY, visibleToCitizen);

            forIncident()
                    .andExpect(jsonPath("$.content[0].details.after.internal").value(internal))
                    .andExpect(jsonPath("$.content[0].details.after.length()").value(1));
        }

        // No free text.

        @Test
        @DisplayName("the response holds neither the comment, nor the reason, nor the team")
        void noFreeTextOfTheIncidentIsInTheResponse() throws Exception {
            statusChange(
                    incidentId,
                    operator,
                    TUESDAY,
                    "REPORTED",
                    "REJECTED",
                    "REASON-TEXT-7731",
                    null);
            statusChange(
                    incidentId,
                    operator,
                    WEDNESDAY,
                    "VALIDATED",
                    "ASSIGNED",
                    null,
                    assignmentData(UUID.randomUUID(), null, "TEAM-TEXT-7731"));
            comment(incidentId, operator, "COMMENT-TEXT-7731", THURSDAY, false);

            var body =
                    forIncident()
                            .andExpect(jsonPath("$.page.totalElements").value(3))
                            .andReturn()
                            .getResponse()
                            .getContentAsString();

            assertThat(body)
                    .doesNotContain("REASON-TEXT-7731", "TEAM-TEXT-7731", "COMMENT-TEXT-7731");
        }

        // Filters.

        @Test
        @DisplayName("incidentId returns the entries about that incident and no other")
        void incidentIdReturnsOnlyThatIncident() throws Exception {
            var entries = seed();
            var otherIncident = incident(citizen);
            statusChange(otherIncident, operator, TUESDAY, "REPORTED", "VALIDATED", null, null);
            comment(otherIncident, operator, "Another one", THURSDAY, false);

            var found = forIncidentIds();

            assertThat(found)
                    .containsExactly(
                            entries.classification(),
                            entries.comment(),
                            entries.assignment(),
                            entries.status(),
                            entries.creation());
        }

        @Test
        @DisplayName("incidentId does not match an entry about a user with that id")
        void incidentIdDoesNotMatchAUserTarget() throws Exception {
            var statusId = statusChange(incidentId, citizen, MONDAY, null, "REPORTED", null, null);
            // An entry whose target is a user that happens to have the incident's id.
            entry(administrator, "CHANGE_ROLE", TUESDAY, incidentId);

            assertThat(forIncidentIds()).containsExactly(statusId);
        }

        @Test
        @DisplayName("actorId returns the entries of that actor in every source")
        void actorIdFiltersEverySource() throws Exception {
            var entries = seed();

            assertThat(forIncidentIds("actorId", operator.toString()))
                    .containsExactly(
                            entries.classification(), entries.assignment(), entries.status());
        }

        @Test
        @DisplayName("one derived action returns only its entries")
        void oneDerivedActionFiltersItsEntries() throws Exception {
            var entries = seed();

            assertThat(forIncidentIds("action", "ASSIGN_INCIDENT"))
                    .containsExactly(entries.assignment());
        }

        @Test
        @DisplayName("a status change action excludes the assignment, which is a status change too")
        void statusChangeActionExcludesTheAssignment() throws Exception {
            var entries = seed();

            assertThat(forIncidentIds("action", "CHANGE_INCIDENT_STATUS"))
                    .containsExactly(entries.status(), entries.creation());
        }

        @Test
        @DisplayName("the information request action returns the information request")
        void informationRequestActionReturnsTheRequest() throws Exception {
            var request = informationRequest();

            assertThat(forIncidentIds("action", "REQUEST_INCIDENT_INFORMATION"))
                    .containsExactly(request);
        }

        @Test
        @DisplayName("the status change action does not return the information request")
        void statusChangeActionExcludesTheInformationRequest() throws Exception {
            informationRequest();
            var creation = statusChange(incidentId, citizen, MONDAY, null, "REPORTED", null, null);

            assertThat(forIncidentIds("action", "CHANGE_INCIDENT_STATUS"))
                    .containsExactly(creation);
        }

        @Test
        @DisplayName("several actions return the entries of each, derived or written")
        void severalActionsReturnTheEntriesOfEach() throws Exception {
            var entries = seed();

            assertThat(forIncidentIds("action", "COMMENT_INCIDENT", "action", "CLASSIFY_INCIDENT"))
                    .containsExactly(entries.classification(), entries.comment());
        }

        @Test
        @DisplayName("the period includes from and excludes to in every source")
        void periodIncludesFromAndExcludesTo() throws Exception {
            var entries = seed();

            // TUESDAY (status) and WEDNESDAY (assignment) are in; MONDAY is before from and
            // THURSDAY (comment) is the excluded end.
            assertThat(forIncidentIds("from", "2026-11-03T09:00:00Z", "to", "2026-11-05T09:00:00Z"))
                    .containsExactly(entries.assignment(), entries.status());
        }

        @Test
        @DisplayName("the incident, the actor, the actions and the period apply together")
        void filtersApplyTogether() throws Exception {
            var entries = seed();
            var otherIncident = incident(citizen);
            statusChange(otherIncident, operator, WEDNESDAY, "VALIDATED", "ASSIGNED", null, null);

            assertThat(
                            forIncidentIds(
                                    "actorId", operator.toString(),
                                    "action", "ASSIGN_INCIDENT",
                                    "action", "CHANGE_INCIDENT_STATUS",
                                    "from", "2026-11-04T09:00:00Z"))
                    .containsExactly(entries.assignment());
        }

        @Test
        @DisplayName("an incident without changes is an empty page")
        void incidentWithoutChangesIsAnEmptyPage() throws Exception {
            list("incidentId", UUID.randomUUID().toString())
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.content").isEmpty())
                    .andExpect(jsonPath("$.page.totalElements").value(0));
        }

        @Test
        @DisplayName("incidentId sent twice is a bad request")
        void incidentIdSentTwiceIsABadRequest() throws Exception {
            expectBadRequest(
                    list(
                            "incidentId", incidentId.toString(),
                            "incidentId", UUID.randomUUID().toString()));
        }

        @ParameterizedTest
        @ValueSource(strings = {"not-a-uuid", "12345", " "})
        @DisplayName("an incidentId that is not a UUID is a bad request")
        void incidentIdThatIsNotAUuidIsABadRequest(String value) throws Exception {
            expectBadRequest(list("incidentId", value));
        }

        // Paging.

        @Test
        @DisplayName("entries of the same instant in the three sources keep one order across pages")
        void equalInstantsAcrossSourcesPageStably() throws Exception {
            var all = new ArrayList<UUID>();
            for (int i = 0; i < 2; i++) {
                all.add(
                        statusChange(
                                incidentId, operator, FRIDAY, "REPORTED", "VALIDATED", null, null));
                all.add(comment(incidentId, operator, "Note " + i, FRIDAY, false));
                all.add(classification(operator, FRIDAY, incidentId));
            }

            var pages = new ArrayList<UUID>();
            for (int page = 0; page < all.size(); page++) {
                var body =
                        list("incidentId", incidentId.toString(), "size", "1", "page", "" + page)
                                .andExpect(status().isOk())
                                .andExpect(jsonPath("$.page.totalElements").value(6))
                                .andExpect(jsonPath("$.page.totalPages").value(6))
                                .andReturn()
                                .getResponse()
                                .getContentAsString();
                pages.addAll(idsIn(body));
            }

            assertThat(pages).doesNotHaveDuplicates().containsExactlyInAnyOrderElementsOf(all);
            // The same request twice gives the same order.
            assertThat(forIncidentIds("size", "6")).containsExactlyElementsOf(pages);
            // Equal instants: the tie-breaker is the id, ascending whatever the direction of the
            // instant. PostgreSQL orders a uuid by its bytes, as its lowercase hex text.
            assertThat(pages).isSortedAccordingTo(Comparator.comparing(UUID::toString));
        }

        // The real write path.

        @Test
        @DisplayName(
                "the changes made through the API are listed with their details, in time order")
        void changesMadeThroughTheApiAreListedInTimeOrder() throws Exception {
            var category =
                    jdbc.queryForObject(
                            "INSERT INTO category (name, is_active) VALUES (?, true)"
                                    + " RETURNING public_id",
                            UUID.class,
                            "Lighting " + UUID.randomUUID());
            var department =
                    jdbc.queryForObject(
                            "INSERT INTO department (name, is_active) VALUES (?, true)"
                                    + " RETURNING public_id",
                            UUID.class,
                            "Public lighting " + UUID.randomUUID());
            var created =
                    send(
                            citizen,
                            Role.CITIZEN,
                            post("/api/v1/incidents"),
                            """
                            {"title": "Broken streetlight", "description": "The lamp is off.",
                             "categoryId": "%s",
                             "location": {"latitude": 36.7213, "longitude": -4.4214}}
                            """
                                    .formatted(category));
            var apiIncident = UUID.fromString(JsonPath.read(created, "$.id"));
            var path = "/api/v1/incidents/" + apiIncident;
            var classified =
                    send(
                            operator,
                            Role.MUNICIPAL_OPERATOR,
                            patch(path),
                            """
                            {"version": %s, "categoryId": "%s", "priority": "HIGH",
                             "priorityReason": "Dark crossing"}
                            """
                                    .formatted(0, category));
            var validated =
                    send(
                            operator,
                            Role.MUNICIPAL_OPERATOR,
                            post(path + "/validation"),
                            "{\"version\": %s}"
                                    .formatted(JsonPath.<Integer>read(classified, "$.version")));
            send(
                    operator,
                    Role.MUNICIPAL_OPERATOR,
                    post(path + "/assignments"),
                    "{\"version\": %s, \"departmentId\": \"%s\", \"team\": \"Night crew\"}"
                            .formatted(JsonPath.<Integer>read(validated, "$.version"), department));
            send(
                    operator,
                    Role.MUNICIPAL_OPERATOR,
                    post(path + "/comments"),
                    "{\"text\": \"Called the owner\"}");

            var body =
                    list(
                                    "incidentId",
                                    apiIncident.toString(),
                                    "sort",
                                    "instant,asc",
                                    "action",
                                    "CHANGE_INCIDENT_STATUS",
                                    "action",
                                    "ASSIGN_INCIDENT",
                                    "action",
                                    "COMMENT_INCIDENT")
                            .andExpect(status().isOk())
                            .andReturn()
                            .getResponse()
                            .getContentAsString();

            assertThat((List<String>) JsonPath.read(body, "$.content[*].action"))
                    .containsExactly(
                            "CHANGE_INCIDENT_STATUS",
                            "CHANGE_INCIDENT_STATUS",
                            "ASSIGN_INCIDENT",
                            "COMMENT_INCIDENT");
            assertThat((List<String>) JsonPath.read(body, "$.content[*].actor.id"))
                    .containsExactly(
                            citizen.toString(),
                            operator.toString(),
                            operator.toString(),
                            operator.toString());
            assertThat((Object) JsonPath.read(body, "$.content[0].details.before"))
                    .isEqualTo(Map.of());
            assertThat((String) JsonPath.read(body, "$.content[0].details.after.status"))
                    .isEqualTo("REPORTED");
            assertThat((String) JsonPath.read(body, "$.content[1].details.after.status"))
                    .isEqualTo("VALIDATED");
            assertThat((String) JsonPath.read(body, "$.content[2].details.before.status"))
                    .isEqualTo("VALIDATED");
            assertThat((String) JsonPath.read(body, "$.content[2].details.after.status"))
                    .isEqualTo("ASSIGNED");
            assertThat((String) JsonPath.read(body, "$.content[2].details.after.departmentId"))
                    .isEqualTo(department.toString());
            assertThat((Boolean) JsonPath.read(body, "$.content[2].details.after.teamGiven"))
                    .isTrue();
            assertThat((Boolean) JsonPath.read(body, "$.content[3].details.after.internal"))
                    .isTrue();
        }

        // Who reads.

        @Test
        @DisplayName("an auditor and an administrator get the same details of the same entries")
        void auditorAndAdministratorGetTheSameDetails() throws Exception {
            seed();
            var auditor = user("Alba Auditor", Role.AUDITOR);

            var asAdministrator = detailsOf(listBody(administrator, Role.ADMINISTRATOR));
            var asAuditor = detailsOf(listBody(auditor, Role.AUDITOR));

            assertThat(asAdministrator).hasSize(5);
            assertThat(asAuditor).isEqualTo(asAdministrator);
        }

        // Helpers of the incident.

        /** One entry of each source, a day apart. */
        private Entries seed() {
            var creation = statusChange(incidentId, citizen, MONDAY, null, "REPORTED", null, null);
            var status =
                    statusChange(
                            incidentId,
                            operator,
                            TUESDAY,
                            "REPORTED",
                            "VALIDATED",
                            "Checked",
                            null);
            var assignment =
                    statusChange(
                            incidentId,
                            operator,
                            WEDNESDAY,
                            "VALIDATED",
                            "ASSIGNED",
                            null,
                            assignmentData(UUID.randomUUID(), technician, "Night crew"));
            var comment = comment(incidentId, technician, "On my way", THURSDAY, false);
            var classification = classification(operator, FRIDAY, incidentId);
            return new Entries(creation, status, assignment, comment, classification);
        }

        private UUID informationRequest() {
            return statusChange(
                    incidentId,
                    operator,
                    TUESDAY,
                    "REPORTED",
                    "REPORTED",
                    "Which street?",
                    "{\"action\": \"INFORMATION_REQUESTED\"}");
        }

        private ResultActions forIncident() throws Exception {
            return list("incidentId", incidentId.toString()).andExpect(status().isOk());
        }

        private List<UUID> forIncidentIds(String... nameValuePairs) throws Exception {
            return idsWith("incidentId", incidentId, nameValuePairs);
        }

        private void expectOneEntry(UUID id, String action, UUID actor, String instant)
                throws Exception {
            forIncident()
                    .andExpect(jsonPath("$.page.totalElements").value(1))
                    .andExpect(jsonPath("$.content[0].id").value(id.toString()))
                    .andExpect(jsonPath("$.content[0].action").value(action))
                    .andExpect(jsonPath("$.content[0].actor.id").value(actor.toString()))
                    .andExpect(jsonPath("$.content[0].instant").value(instant))
                    .andExpect(jsonPath("$.content[0].target.type").value("INCIDENT"))
                    .andExpect(jsonPath("$.content[0].target.id").value(incidentId.toString()));
        }

        /** A request of {@code caller} with a JSON body; its response must be 2xx. */
        private String send(
                UUID caller, Role role, MockHttpServletRequestBuilder request, String json)
                throws Exception {
            return mvc.perform(
                            request.header(HttpHeaders.AUTHORIZATION, tokens.bearer(caller, role))
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content(json))
                    .andExpect(status().is2xxSuccessful())
                    .andReturn()
                    .getResponse()
                    .getContentAsString();
        }

        private String listBody(UUID reader, Role role) throws Exception {
            return mvc.perform(
                            get(AUDIT_ENTRIES)
                                    .param("incidentId", incidentId.toString())
                                    .header(HttpHeaders.AUTHORIZATION, tokens.bearer(reader, role)))
                    .andExpect(status().isOk())
                    .andReturn()
                    .getResponse()
                    .getContentAsString();
        }

        private List<Object> detailsOf(String body) {
            return JsonPath.read(body, "$.content[*].details");
        }
    }

    private record Entries(
            UUID creation, UUID status, UUID assignment, UUID comment, UUID classification) {}

    /** The listing as the administrator, with the query parameters given as name, value pairs. */
    private ResultActions list(String... nameValuePairs) throws Exception {
        var request =
                get(AUDIT_ENTRIES)
                        .header(
                                HttpHeaders.AUTHORIZATION,
                                tokens.bearer(administrator, Role.ADMINISTRATOR));
        for (int i = 0; i < nameValuePairs.length; i += 2) {
            request.param(nameValuePairs[i], nameValuePairs[i + 1]);
        }
        return mvc.perform(request);
    }

    /** The ids of the entries of {@link #administrator} that match, in the order of the page. */
    private List<UUID> ids(String... nameValuePairs) throws Exception {
        return idsWith("actorId", administrator, nameValuePairs);
    }

    /** The ids of the entries that match {@code name=value} and the pairs, in page order. */
    private List<UUID> idsWith(String name, UUID value, String... nameValuePairs) throws Exception {
        var query = new ArrayList<>(List.of(name, value.toString()));
        query.addAll(List.of(nameValuePairs));
        var body =
                list(query.toArray(String[]::new))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        return idsIn(body);
    }

    private static List<UUID> idsIn(String body) {
        List<String> ids = JsonPath.read(body, "$.content[*].id");
        return ids.stream().map(UUID::fromString).toList();
    }

    private static void expectBadRequest(ResultActions result) throws Exception {
        result.andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.content").doesNotExist());
    }

    private static void expectInvalidValue(ResultActions result, String parameter)
            throws Exception {
        expectBadRequest(result);
        result.andExpect(jsonPath("$.code").value("MALFORMED_REQUEST"))
                .andExpect(
                        jsonPath("$.detail")
                                .value("Invalid value of the parameter " + parameter + "."));
    }

    /** An entry about a user, as the services write it: the role before and after. */
    private UUID entry(UUID actor, String action, Instant instant, UUID targetUser) {
        return jdbc.queryForObject(
                "INSERT INTO audit_log (actor_id, instant, action, target_id, target_type, details)"
                        + " VALUES ((SELECT id FROM users WHERE public_id = ?), ?, ?, ?, 'USER',"
                        + " '{\"before\": {\"role\": \"TECHNICIAN\"},"
                        + " \"after\": {\"role\": \"MUNICIPAL_OPERATOR\"}}'::jsonb)"
                        + " RETURNING public_id",
                UUID.class,
                actor,
                Timestamp.from(instant),
                action,
                targetUser);
    }

    /** A row of {@code status_change}; {@code associatedData} is JSON text or {@code null}. */
    private UUID statusChange(
            UUID incident,
            UUID actor,
            Instant instant,
            String previous,
            String next,
            String reason,
            String associatedData) {
        return jdbc.queryForObject(
                "INSERT INTO status_change (incident_id, actor_id, instant, previous_status,"
                        + " new_status, reason, associated_data, visible_to_citizen) VALUES"
                        + " ((SELECT id FROM incident WHERE public_id = ?),"
                        + " (SELECT id FROM users WHERE public_id = ?), ?, ?, ?, ?, ?::jsonb, true)"
                        + " RETURNING public_id",
                UUID.class,
                incident,
                actor,
                Timestamp.from(instant),
                previous,
                next,
                reason,
                associatedData);
    }

    /** The {@code associated_data} of an assignment, as {@code Incident.changeStatus} writes it. */
    private static String assignmentData(UUID department, UUID technician, String team) {
        var data = new StringBuilder("{\"departmentId\": \"" + department + "\"");
        if (technician != null) {
            data.append(", \"technicianId\": \"").append(technician).append('"');
        }
        if (team != null) {
            data.append(", \"team\": \"").append(team).append('"');
        }
        return data.append('}').toString();
    }

    private UUID comment(
            UUID incident, UUID author, String text, Instant createdAt, boolean visibleToCitizen) {
        return jdbc.queryForObject(
                "INSERT INTO comment (incident_id, author_id, text, created_at,"
                        + " visible_to_citizen) VALUES"
                        + " ((SELECT id FROM incident WHERE public_id = ?),"
                        + " (SELECT id FROM users WHERE public_id = ?), ?, ?, ?)"
                        + " RETURNING public_id",
                UUID.class,
                incident,
                author,
                text,
                Timestamp.from(createdAt),
                visibleToCitizen);
    }

    /** A classification entry about an incident, as the classification service writes it. */
    private UUID classification(UUID actor, Instant instant, UUID incident) {
        return jdbc.queryForObject(
                "INSERT INTO audit_log (actor_id, instant, action, target_id, target_type, details)"
                        + " VALUES ((SELECT id FROM users WHERE public_id = ?), ?,"
                        + " 'CLASSIFY_INCIDENT', ?, 'INCIDENT',"
                        + " '{\"before\": {}, \"after\": {\"priority\": \"HIGH\"}}'::jsonb)"
                        + " RETURNING public_id",
                UUID.class,
                actor,
                Timestamp.from(instant),
                incident);
    }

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

    private String emailOf(UUID user) {
        return jdbc.queryForObject(
                "SELECT email FROM users WHERE public_id = ?", String.class, user);
    }

    private String passwordHashOf(UUID user) {
        return jdbc.queryForObject(
                "SELECT password_hash FROM users WHERE public_id = ?", String.class, user);
    }

    private UUID incident(UUID reporter) {
        var incident =
                jdbc.queryForObject(
                        "INSERT INTO incident (reporter_id, title, description, status,"
                                + " reported_at, updated_at)"
                                + " VALUES ((SELECT id FROM users WHERE public_id = ?), 'Broken bench',"
                                + " 'Two slats are missing.', 'REPORTED',"
                                + " ?, ?) RETURNING public_id",
                        UUID.class,
                        reporter,
                        Timestamp.from(MONDAY),
                        Timestamp.from(MONDAY));
        jdbc.update(
                "INSERT INTO location (incident_id, coordinates) VALUES"
                        + " ((SELECT id FROM incident WHERE public_id = ?),"
                        + " ST_SetSRID(ST_MakePoint(-4.42, 36.7196), 4326)::geography)",
                incident);
        TestReports.openTheIncidentsWithoutOne(jdbc);
        return incident;
    }
}
