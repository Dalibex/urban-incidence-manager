package es.uma.urbanpulse.incidents;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import es.uma.urbanpulse.ApiContract;
import es.uma.urbanpulse.TestCitizenReports;
import es.uma.urbanpulse.TestcontainersConfiguration;
import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.shared.security.TestTokens;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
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
import org.springframework.test.web.servlet.request.AbstractMockHttpServletRequestBuilder;
import org.springframework.transaction.annotation.Transactional;

/**
 * The merge of ADR-0029 ({@code createIncidentMerge}) and what each person reads after it: the
 * acceptance criteria of #336 and the cases T3, T9 and T10 of #340. Two merges at the same time
 * (T8, T11) are in {@link IncidentMergeConcurrencyIT}, because they need committed transactions.
 *
 * <p>The incidents are reported through {@code createReport}, as a citizen does, so each one has
 * its report; the statuses that need staff work are set with SQL, with their history entry. Each
 * test runs in a transaction that is rolled back, the persistence context is cleared after each
 * request, as a new request would find it, and every response is checked against the contract.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestTokens.class, ApiContract.EveryResponse.class})
@Transactional
class IncidentMergeApiIT {

    private static final String API = "/api/v1";
    private static final String REASON = "The same broken streetlight, reported twice.";

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TestTokens tokens;
    @PersistenceContext private EntityManager entityManager;

    private UUID citizen;
    private UUID otherCitizen;
    private UUID operator;
    private UUID administrator;
    private UUID technician;
    private UUID otherTechnician;
    private UUID analyst;
    private UUID auditor;
    private UUID category;

    @BeforeEach
    void createUsers() {
        citizen = user(Role.CITIZEN);
        otherCitizen = user(Role.CITIZEN);
        operator = user(Role.MUNICIPAL_OPERATOR);
        administrator = user(Role.ADMINISTRATOR);
        technician = user(Role.TECHNICIAN);
        otherTechnician = user(Role.TECHNICIAN);
        analyst = user(Role.ANALYST);
        auditor = user(Role.AUDITOR);
        category =
                jdbc.queryForObject(
                        "INSERT INTO category (name) VALUES (?) RETURNING public_id",
                        UUID.class,
                        "Lighting " + UUID.randomUUID());
    }

    // #336 criterion 2, T3: the merged incident ends MERGED pointing to the one that remains, its
    // reports move there, and both histories and the audit say who, when and why.
    @Test
    void anOperatorMergesADuplicateIntoTheIncidentThatRemains() throws Exception {
        Reported remains = reported(otherCitizen, "Streetlight off at number 12");
        setStatus(remains.incident(), "VALIDATED");
        Reported duplicate = reported(citizen, "Lamp off in front of number 12");

        merge(operator, duplicate.incident(), 0, remains.incident(), 1, REASON)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(duplicate.incident().toString()))
                .andExpect(jsonPath("$.status").value("MERGED"))
                .andExpect(jsonPath("$.mergedIntoId").value(remains.incident().toString()))
                .andExpect(jsonPath("$.version").value(1));

        assertThat(row("SELECT status, version FROM incident WHERE public_id = ?", remains))
                .containsEntry("status", "VALIDATED")
                .containsEntry("version", 2);
        assertThat(reportsOf(remains.incident()))
                .containsExactlyInAnyOrder(remains.report(), duplicate.report());
        assertThat(reportsOf(duplicate.incident())).isEmpty();
        assertThat(
                        jdbc.queryForObject(
                                "SELECT o.public_id FROM report r JOIN incident o"
                                        + " ON o.id = r.origin_incident_id WHERE r.public_id = ?",
                                UUID.class,
                                duplicate.report()))
                .as("the incident a report opened never changes")
                .isEqualTo(duplicate.incident());

        var merged = lastEntry(duplicate.incident());
        assertThat(merged)
                .containsEntry("previous_status", "REPORTED")
                .containsEntry("new_status", "MERGED")
                .containsEntry("reason", REASON)
                .containsEntry("actor", operator)
                .containsEntry("visible_to_citizen", true)
                .containsEntry("action", "MERGED")
                .containsEntry("target", remains.incident().toString());
        var joined = lastEntry(remains.incident());
        assertThat(joined)
                .containsEntry("previous_status", "VALIDATED")
                .containsEntry("new_status", "VALIDATED")
                .containsEntry("reason", REASON)
                .containsEntry("actor", operator)
                .containsEntry("visible_to_citizen", false)
                .containsEntry("action", "REPORTS_MERGED")
                .containsEntry("merged", duplicate.incident().toString())
                .containsEntry("instant", merged.get("instant"));

        // One audit entry for the merge, not three (#353, ADR-0029): the two history entries of
        // the merge are not derived again.
        assertThat(auditActionsOf(duplicate.incident()))
                .containsExactly("CHANGE_INCIDENT_STATUS", "MERGE_INCIDENT");
        assertThat(auditActionsOf(remains.incident()))
                .containsExactly("CHANGE_INCIDENT_STATUS", "CHANGE_INCIDENT_STATUS");
        assertThat(
                        row(
                                "SELECT (SELECT public_id FROM users WHERE id = actor_id) AS actor,"
                                        + " details -> 'after' ->> 'reason' AS reason,"
                                        + " details -> 'after' ->> 'mergedIntoId' AS merged_into,"
                                        + " details -> 'after' ->> 'status' AS after,"
                                        + " details -> 'before' ->> 'status' AS before"
                                        + " FROM audit_log WHERE target_id = ?"
                                        + " AND action = 'MERGE_INCIDENT'",
                                duplicate.incident()))
                .containsEntry("actor", operator)
                .containsEntry("reason", REASON)
                .containsEntry("merged_into", remains.incident().toString())
                .containsEntry("after", "MERGED")
                .containsEntry("before", "REPORTED");
    }

    // An administrator merges too, from VALIDATED, into every status that still takes reports.
    @ParameterizedTest
    @ValueSource(strings = {"REPORTED", "VALIDATED", "ASSIGNED", "IN_PROGRESS", "REOPENED"})
    void anIncidentJoinsAnyIncidentThatIsStillOpenToWork(String targetStatus) throws Exception {
        Reported remains = reported(otherCitizen, "Streetlight off");
        setStatus(remains.incident(), targetStatus);
        Reported duplicate = reported(citizen, "Lamp off");
        setStatus(duplicate.incident(), "VALIDATED");

        merge(administrator, duplicate.incident(), 1, remains.incident(), 1, REASON)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("MERGED"));

        assertThat(statusOf(remains.incident())).isEqualTo(targetStatus);
    }

    // The photos the citizen added to their report move with it; the photos of staff, the
    // comments and the urban context stay with the merged incident.
    @Test
    void theCitizensPhotosMoveWithTheirReportAndTheStaffPhotosStay() throws Exception {
        Reported remains = reported(otherCitizen, "Streetlight off");
        Reported duplicate = reported(citizen, "Lamp off");
        UUID citizenPhoto = photo(duplicate, citizen, true);
        UUID staffPhoto = photo(duplicate, operator, false);

        merge(operator, duplicate.incident(), 0, remains.incident(), 0, REASON)
                .andExpect(status().isOk());

        assertThat(incidentOfPhoto(citizenPhoto)).isEqualTo(remains.incident());
        assertThat(incidentOfPhoto(staffPhoto)).isEqualTo(duplicate.incident());
        perform(get(API + "/reports/" + duplicate.report() + "/attachments"), citizen)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[*].id", contains(citizenPhoto.toString())));
        // The installed app reads them by the incident the report opened, now MERGED, and its
        // list of reports shows the first one (ADR-0029 keeps the old operations for a release).
        perform(get(API + "/incidents/" + duplicate.incident() + "/attachments"), citizen)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[*].id", contains(citizenPhoto.toString())));
        perform(get(API + "/incidents"), citizen)
                .andExpect(status().isOk())
                .andExpect(
                        jsonPath(
                                "$.content[?(@.id == '%s')].thumbnailAttachmentId"
                                        .formatted(duplicate.incident()),
                                contains(citizenPhoto.toString())));
        perform(get(API + "/incidents/" + remains.incident() + "/attachments"), operator)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[*].id", contains(citizenPhoto.toString())));
    }

    // #336 criterion 3: staff read the reports of an incident, without who sent them.
    @Test
    void staffReadTheReportsOfAnIncidentWithoutTheCitizens() throws Exception {
        Reported remains = reported(otherCitizen, "Streetlight off");
        Reported duplicate = reported(citizen, "Lamp off");
        merge(operator, duplicate.incident(), 0, remains.incident(), 0, REASON)
                .andExpect(status().isOk());

        String page =
                perform(
                                get(API + "/incidents/" + remains.incident() + "/reports")
                                        .param("size", "1"),
                                operator)
                        .andExpect(status().isOk())
                        .andExpect(jsonPath("$.page.totalElements").value(2))
                        .andExpect(jsonPath("$.content.length()").value(1))
                        .andExpect(jsonPath("$.content[0].id").value(remains.report().toString()))
                        .andExpect(
                                jsonPath("$.content[0].originIncidentId")
                                        .value(remains.incident().toString()))
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        assertThat(page).doesNotContain(citizen.toString(), otherCitizen.toString());
        perform(
                        get(API + "/incidents/" + remains.incident() + "/reports")
                                .param("page", "1")
                                .param("size", "1"),
                        administrator)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content[0].id").value(duplicate.report().toString()))
                .andExpect(jsonPath("$.content[0].title").value("Lamp off"))
                .andExpect(
                        jsonPath("$.content[0].originIncidentId")
                                .value(duplicate.incident().toString()));
    }

    // A technician reads the reports only of an incident assigned to them; a citizen never.
    @Test
    void onlyTheAssignedTechnicianAmongTechniciansReadsTheReports() throws Exception {
        Reported incident = reported(citizen, "Streetlight off");
        assign(incident.incident(), technician);
        String reports = API + "/incidents/" + incident.incident() + "/reports";

        perform(get(reports), technician)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.page.totalElements").value(1));
        perform(get(reports), otherTechnician).andExpect(status().isNotFound());
        perform(get(reports), citizen).andExpect(status().isForbidden());
        perform(get(reports), analyst).andExpect(status().isForbidden());
    }

    // ADR-0029, "What each person sees": the citizen of the merged incident sees it merged, never
    // the reason, the incident it joined or its reports; their report follows the one that remains.
    @Test
    void theCitizenOfTheMergedIncidentFollowsTheirReportAndNeverSeesTheOtherOne() throws Exception {
        Reported remains = reported(otherCitizen, "Streetlight off at number 12");
        setStatus(remains.incident(), "VALIDATED");
        Reported duplicate = reported(citizen, "Lamp off in front of number 12");
        merge(operator, duplicate.incident(), 0, remains.incident(), 1, REASON)
                .andExpect(status().isOk());

        // The old paths keep the incident the report opened, now MERGED.
        perform(get(API + "/incidents/" + duplicate.incident()), citizen)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("MERGED"))
                .andExpect(jsonPath("$.mergedIntoId").isEmpty());
        String history =
                perform(
                                get(API + "/incidents/" + duplicate.incident() + "/status-changes"),
                                citizen)
                        .andExpect(status().isOk())
                        .andExpect(jsonPath("$.content[1].newStatus").value("MERGED"))
                        .andExpect(jsonPath("$.content[1].reason").doesNotExist())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        assertThat(history).doesNotContain(REASON);
        perform(get(API + "/incidents/" + remains.incident()), citizen)
                .andExpect(status().isNotFound());

        // The report shows the incident it belongs to now, without its text.
        String report =
                perform(get(API + "/reports/" + duplicate.report()), citizen)
                        .andExpect(status().isOk())
                        .andExpect(jsonPath("$.title").value("Lamp off in front of number 12"))
                        .andExpect(jsonPath("$.incident.status").value("VALIDATED"))
                        .andExpect(jsonPath("$.incident.title").doesNotExist())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        assertThat(report)
                .doesNotContain(
                        "Streetlight off at number 12",
                        remains.incident().toString(),
                        remains.report().toString(),
                        REASON);

        // The citizen of the incident that remains sees no change at all.
        perform(get(API + "/incidents/" + remains.incident() + "/status-changes"), otherCitizen)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.page.totalElements").value(2));
        perform(get(API + "/reports"), otherCitizen)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.page.totalElements").value(1))
                .andExpect(jsonPath("$.content[0].id").value(remains.report().toString()));
    }

    // ADR-0029: the timeline of a report is its origin until the merge, the entry of the merge,
    // and then what happens to the incident that remains, never that incident's earlier history.
    @Test
    void theTimelineOfAReportFollowsItAcrossTheMerge() throws Exception {
        Reported remains = reported(otherCitizen, "Streetlight off");
        jdbc.update(
                "INSERT INTO status_change (incident_id, actor_id, instant, previous_status,"
                        + " new_status, reason, associated_data, visible_to_citizen) VALUES"
                        + " ((SELECT id FROM incident WHERE public_id = ?),"
                        + " (SELECT id FROM users WHERE public_id = ?), now(), 'REPORTED',"
                        + " 'REPORTED', 'Which lamp is it?',"
                        + " '{\"action\": \"INFORMATION_REQUESTED\"}', true)",
                remains.incident(),
                operator);
        Reported duplicate = reported(citizen, "Lamp off");
        merge(operator, duplicate.incident(), 0, remains.incident(), 0, REASON)
                .andExpect(status().isOk());
        int version = versionOf(remains.incident());
        classifyAndValidate(remains.incident(), version);

        String timeline = API + "/reports/" + duplicate.report() + "/status-changes";
        String body =
                perform(get(timeline), citizen)
                        .andExpect(status().isOk())
                        .andExpect(jsonPath("$.page.totalElements").value(3))
                        .andExpect(
                                jsonPath(
                                        "$.content[*].newStatus",
                                        contains("REPORTED", "MERGED", "VALIDATED")))
                        .andExpect(jsonPath("$.content[1].reason").doesNotExist())
                        .andExpect(jsonPath("$.content[0].actor").doesNotExist())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        assertThat(body).doesNotContain("Which lamp is it?", REASON);
        perform(get(timeline).param("page", "1").param("size", "2"), citizen)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content[*].newStatus", contains("VALIDATED")));
    }

    // ADR-0029: a merged incident can be the target of nothing, and the one that remains can be
    // merged later: every report, those that came from the first merge included, moves on, and
    // the timeline of the first report shows both merges.
    @Test
    void theReportsOfAMergedIncidentMoveOnWhenTheIncidentThatKeptThemIsMerged() throws Exception {
        Reported first = reported(citizen, "Lamp off");
        Reported second = reported(otherCitizen, "Streetlight off");
        Reported third = reported(otherCitizen, "Dark street");
        merge(operator, first.incident(), 0, second.incident(), 0, REASON)
                .andExpect(status().isOk());

        merge(operator, third.incident(), 0, first.incident(), 1, REASON)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INVALID_TRANSITION"));
        merge(operator, second.incident(), 1, third.incident(), 0, REASON)
                .andExpect(status().isOk());

        assertThat(reportsOf(third.incident()))
                .containsExactlyInAnyOrder(first.report(), second.report(), third.report());
        perform(get(API + "/reports/" + first.report() + "/status-changes"), citizen)
                .andExpect(status().isOk())
                .andExpect(
                        jsonPath(
                                "$.content[*].newStatus",
                                contains("REPORTED", "MERGED", "MERGED")));
        perform(get(API + "/reports/" + first.report()), citizen)
                .andExpect(jsonPath("$.incident.status").value("REPORTED"));
    }

    // T10, 403: only operators and administrators merge, before anything is looked up.
    @ParameterizedTest
    @ValueSource(strings = {"CITIZEN", "TECHNICIAN", "ANALYST", "AUDITOR"})
    void otherRolesCannotMerge(String role) throws Exception {
        Reported remains = reported(otherCitizen, "Streetlight off");
        Reported duplicate = reported(citizen, "Lamp off");
        UUID caller =
                switch (Role.valueOf(role)) {
                    case CITIZEN -> citizen;
                    case TECHNICIAN -> technician;
                    case ANALYST -> analyst;
                    default -> auditor;
                };

        merge(caller, duplicate.incident(), 0, remains.incident(), 0, REASON)
                .andExpect(status().isForbidden());
        assertUnchanged(duplicate, remains);
    }

    // T10, 404: an incident that does not exist, the merged one or the target.
    @Test
    void anIncidentThatDoesNotExistIsNotFound() throws Exception {
        Reported remains = reported(otherCitizen, "Streetlight off");
        Reported duplicate = reported(citizen, "Lamp off");

        merge(operator, UUID.randomUUID(), 0, remains.incident(), 0, REASON)
                .andExpect(status().isNotFound());
        merge(operator, duplicate.incident(), 0, UUID.randomUUID(), 0, REASON)
                .andExpect(status().isNotFound());
        assertUnchanged(duplicate, remains);
    }

    // T10, 401: without a token nobody merges an incident nor reads its reports.
    @Test
    void withoutATokenNobodyMergesNorReadsTheReports() throws Exception {
        Reported remains = reported(otherCitizen, "Streetlight off");
        Reported duplicate = reported(citizen, "Lamp off");
        entityManager.flush();

        mvc.perform(
                        post(API + "/incidents/" + duplicate.incident() + "/merge")
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(
                                        "{\"version\": 0, \"targetIncidentId\": \""
                                                + remains.incident()
                                                + "\", \"targetVersion\": 0, \"reason\": \""
                                                + REASON
                                                + "\"}"))
                .andExpect(status().isUnauthorized());
        mvc.perform(get(API + "/incidents/" + remains.incident() + "/reports"))
                .andExpect(status().isUnauthorized());
        assertUnchanged(duplicate, remains);
    }

    // T8, 409 CONCURRENT_MODIFICATION: a version that is not the current one, of either incident,
    // even when the merge would be refused for another reason too (ADR-0020 order).
    @Test
    void aStaleVersionOfEitherIncidentIsAConflict() throws Exception {
        Reported remains = reported(otherCitizen, "Streetlight off");
        Reported duplicate = reported(citizen, "Lamp off");

        expectConflict(
                merge(operator, duplicate.incident(), 3, remains.incident(), 0, REASON),
                "CONCURRENT_MODIFICATION");
        expectConflict(
                merge(operator, duplicate.incident(), 0, remains.incident(), 3, REASON),
                "CONCURRENT_MODIFICATION");
        expectConflict(
                merge(operator, duplicate.incident(), 3, remains.incident(), 0, null),
                "CONCURRENT_MODIFICATION");
        assertUnchanged(duplicate, remains);
    }

    // T9, 409 INVALID_TRANSITION: only REPORTED and VALIDATED are merged, and only into an
    // incident that can still be worked on; it comes before the missing data.
    @ParameterizedTest
    @ValueSource(
            strings = {"ASSIGNED", "IN_PROGRESS", "RESOLVED", "REOPENED", "REJECTED", "CLOSED"})
    void anIncidentInAnotherStatusIsNotMerged(String status) throws Exception {
        Reported remains = reported(otherCitizen, "Streetlight off");
        Reported duplicate = reported(citizen, "Lamp off");
        setStatus(duplicate.incident(), status);

        expectConflict(
                merge(operator, duplicate.incident(), 1, remains.incident(), 0, null),
                "INVALID_TRANSITION");
        assertThat(statusOf(duplicate.incident())).isEqualTo(status);
        assertThat(reportsOf(duplicate.incident())).containsExactly(duplicate.report());
    }

    @ParameterizedTest
    @ValueSource(strings = {"RESOLVED", "REJECTED", "CLOSED"})
    void anIncidentIsNotMergedIntoOneThatNoLongerTakesReports(String status) throws Exception {
        Reported remains = reported(otherCitizen, "Streetlight off");
        setStatus(remains.incident(), status);
        Reported duplicate = reported(citizen, "Lamp off");

        expectConflict(
                merge(operator, duplicate.incident(), 0, remains.incident(), 1, REASON),
                "INVALID_TRANSITION");
        assertUnchanged(duplicate, remains);
    }

    // A second merge of the same incident, such as a double submission: the version has changed,
    // and the incident is MERGED.
    @Test
    void aMergedIncidentIsNotMergedAgain() throws Exception {
        Reported remains = reported(otherCitizen, "Streetlight off");
        Reported other = reported(otherCitizen, "Dark street");
        Reported duplicate = reported(citizen, "Lamp off");
        merge(operator, duplicate.incident(), 0, remains.incident(), 0, REASON)
                .andExpect(status().isOk());

        expectConflict(
                merge(operator, duplicate.incident(), 0, remains.incident(), 1, REASON),
                "CONCURRENT_MODIFICATION");
        expectConflict(
                merge(operator, duplicate.incident(), 1, other.incident(), 0, REASON),
                "INVALID_TRANSITION");
        assertThat(reportsOf(remains.incident())).hasSize(2);
        assertThat(reportsOf(other.incident())).containsExactly(other.report());
    }

    // T9, 422: every missing field at once, and an incident cannot join itself.
    @Test
    void missingOrInvalidDataIsUnprocessableAndChangesNothing() throws Exception {
        Reported remains = reported(otherCitizen, "Streetlight off");
        Reported duplicate = reported(citizen, "Lamp off");
        String path = API + "/incidents/" + duplicate.incident() + "/merge";

        expectUnprocessable(
                perform(post(path).contentType(MediaType.APPLICATION_JSON).content("{}"), operator),
                "version",
                "targetIncidentId",
                "targetVersion",
                "reason");
        expectUnprocessable(
                perform(
                        post(path)
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(
                                        "{\"targetIncidentId\": \""
                                                + remains.incident()
                                                + "\", \"reason\": \" \"}"),
                        operator),
                "version",
                "targetVersion",
                "reason");
        expectUnprocessable(
                merge(operator, duplicate.incident(), 0, remains.incident(), 0, "a".repeat(2001)),
                "reason");
        expectUnprocessable(
                merge(operator, duplicate.incident(), 0, duplicate.incident(), 0, REASON),
                "targetIncidentId");
        assertUnchanged(duplicate, remains);
        assertThat(
                        jdbc.queryForObject(
                                "SELECT count(*) FROM audit_log WHERE target_id = ?",
                                Integer.class,
                                duplicate.incident()))
                .isZero();
    }

    // ADR-0029: a merged incident cannot be classified, like REJECTED and CLOSED.
    @Test
    void aMergedIncidentCannotBeClassified() throws Exception {
        Reported remains = reported(otherCitizen, "Streetlight off");
        Reported duplicate = reported(citizen, "Lamp off");
        merge(operator, duplicate.incident(), 0, remains.incident(), 0, REASON)
                .andExpect(status().isOk());

        perform(
                        patch(API + "/incidents/" + duplicate.incident())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("{\"version\": 1, \"categoryId\": \"" + category + "\"}"),
                        operator)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CLASSIFICATION_NOT_ALLOWED"));
    }

    // #336 and ADR-0029: a retry of a report after its incident was merged creates nothing. The old
    // operation
    // answers with the incident the report opened, MERGED and pointing to the one that remains;
    // the new one with the report, which shows the status of the incident it belongs to now.
    @Test
    void aRetryAfterTheMergeAnswersWithWhatTheFirstAnswerNamed() throws Exception {
        Reported remains = reported(otherCitizen, "Streetlight off");
        setStatus(remains.incident(), "VALIDATED");
        String oldKey = UUID.randomUUID().toString();
        String newKey = UUID.randomUUID().toString();
        UUID oldIncident =
                UUID.fromString(
                        JsonPath.read(
                                perform(
                                                post(API + "/incidents")
                                                        .header("Idempotency-Key", oldKey)
                                                        .contentType(MediaType.APPLICATION_JSON)
                                                        .content(
                                                                TestCitizenReports.reportBody(
                                                                        "Lamp off")),
                                                citizen)
                                        .andExpect(status().isCreated())
                                        .andReturn()
                                        .getResponse()
                                        .getContentAsString(),
                                "$.id"));
        Reported viaReports = report(citizen, "Dark street", newKey);
        merge(operator, oldIncident, 0, remains.incident(), 1, REASON).andExpect(status().isOk());
        merge(operator, viaReports.incident(), 0, remains.incident(), 2, REASON)
                .andExpect(status().isOk());
        int reports = count("SELECT count(*) FROM report");
        int incidents = count("SELECT count(*) FROM incident");

        perform(
                        post(API + "/incidents")
                                .header("Idempotency-Key", oldKey)
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(TestCitizenReports.reportBody("Lamp off")),
                        citizen)
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").value(oldIncident.toString()))
                .andExpect(jsonPath("$.status").value("MERGED"))
                .andExpect(jsonPath("$.mergedIntoId").isEmpty());
        perform(
                        post(API + "/reports")
                                .header("Idempotency-Key", newKey)
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(TestCitizenReports.reportBody("Dark street")),
                        citizen)
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").value(viaReports.report().toString()))
                .andExpect(jsonPath("$.incident.status").value("VALIDATED"));

        assertThat(count("SELECT count(*) FROM report")).isEqualTo(reports);
        assertThat(count("SELECT count(*) FROM incident")).isEqualTo(incidents);
    }

    // --- Helpers ---------------------------------------------------------------------------------

    /** A citizen's report and the incident it opened. */
    private record Reported(UUID report, UUID incident) {}

    private Reported reported(UUID reporter, String title) throws Exception {
        return report(reporter, title, null);
    }

    private Reported report(UUID reporter, String title, String key) throws Exception {
        var request =
                post(API + "/reports")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(TestCitizenReports.reportBody(title));
        if (key != null) {
            request.header("Idempotency-Key", key);
        }
        String created =
                perform(request, reporter)
                        .andExpect(status().isCreated())
                        .andExpect(jsonPath("$.incident.status").value("REPORTED"))
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        UUID report = TestCitizenReports.reportIdOf(created);
        return new Reported(report, TestCitizenReports.incidentOpenedBy(jdbc, report));
    }

    /** The status set by staff, with its history entry; the version goes up by one. */
    private void setStatus(UUID incident, String status) {
        jdbc.update(
                "UPDATE incident SET status = ?, version = version + 1, updated_at = clock_timestamp(),"
                        + " closed_at = CASE WHEN ? = 'CLOSED' THEN now() END"
                        + " WHERE public_id = ?",
                status,
                status,
                incident);
        jdbc.update(
                "INSERT INTO status_change (incident_id, actor_id, instant, previous_status,"
                        + " new_status, visible_to_citizen) VALUES"
                        + " ((SELECT id FROM incident WHERE public_id = ?),"
                        + " (SELECT id FROM users WHERE public_id = ?), clock_timestamp(), 'REPORTED', ?, true)",
                incident,
                operator,
                status);
        entityManager.clear();
    }

    private void assign(UUID incident, UUID assignee) {
        setStatus(incident, "ASSIGNED");
        UUID department =
                jdbc.queryForObject(
                        "INSERT INTO department (name) VALUES (?) RETURNING public_id",
                        UUID.class,
                        "Street lighting " + UUID.randomUUID());
        jdbc.update(
                "INSERT INTO assignment (incident_id, department_id, technician_id, assigned_at,"
                        + " is_active) VALUES ((SELECT id FROM incident WHERE public_id = ?),"
                        + " (SELECT id FROM department WHERE public_id = ?),"
                        + " (SELECT id FROM users WHERE public_id = ?), now(), true)",
                incident,
                department,
                assignee);
        entityManager.clear();
    }

    /** Classifies the incident and validates it through the API, as an operator does. */
    private void classifyAndValidate(UUID incident, int version) throws Exception {
        perform(
                        patch(API + "/incidents/" + incident)
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(
                                        """
                                        {"version": %d, "categoryId": "%s", "priority": "LOW",
                                         "priorityReason": "Side street"}
                                        """
                                                .formatted(version, category)),
                        operator)
                .andExpect(status().isOk());
        perform(
                        post(API + "/incidents/" + incident + "/validation")
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("{\"version\": " + (version + 1) + "}"),
                        operator)
                .andExpect(status().isOk());
    }

    private UUID photo(Reported reported, UUID uploader, boolean ofTheReport) {
        return jdbc.queryForObject(
                "INSERT INTO attachment (incident_id, report_id, uploader_id, file_name, file_type,"
                        + " file_size, storage_key, content_hash, uploaded_at) VALUES"
                        + " ((SELECT id FROM incident WHERE public_id = ?),"
                        + " (SELECT id FROM report WHERE public_id = ? AND ?),"
                        + " (SELECT id FROM users WHERE public_id = ?), 'photo.jpg', 'image/jpeg',"
                        + " 100, ?, ?, now()) RETURNING public_id",
                UUID.class,
                reported.incident(),
                reported.report(),
                ofTheReport,
                uploader,
                "test/" + UUID.randomUUID(),
                UUID.randomUUID().toString().replace("-", "")
                        + UUID.randomUUID().toString().replace("-", ""));
    }

    private ResultActions merge(
            UUID caller, UUID incident, int version, UUID target, int targetVersion, String reason)
            throws Exception {
        String body =
                "{\"version\": "
                        + version
                        + ", \"targetIncidentId\": \""
                        + target
                        + "\", \"targetVersion\": "
                        + targetVersion
                        + (reason == null ? "" : ", \"reason\": \"" + reason + "\"")
                        + "}";
        return perform(
                post(API + "/incidents/" + incident + "/merge")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body),
                caller);
    }

    /** One request as a new request finds the database: with nothing cached before or after. */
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

    private int versionOf(UUID incident) {
        return jdbc.queryForObject(
                "SELECT version FROM incident WHERE public_id = ?", Integer.class, incident);
    }

    private String statusOf(UUID incident) {
        return jdbc.queryForObject(
                "SELECT status FROM incident WHERE public_id = ?", String.class, incident);
    }

    private List<UUID> reportsOf(UUID incident) {
        return jdbc.queryForList(
                "SELECT r.public_id FROM report r JOIN incident i ON i.id = r.incident_id"
                        + " WHERE i.public_id = ?",
                UUID.class,
                incident);
    }

    private UUID incidentOfPhoto(UUID attachment) {
        return jdbc.queryForObject(
                "SELECT i.public_id FROM attachment a JOIN incident i ON i.id = a.incident_id"
                        + " WHERE a.public_id = ?",
                UUID.class,
                attachment);
    }

    private Map<String, Object> lastEntry(UUID incident) {
        return jdbc.queryForMap(
                "SELECT s.previous_status, s.new_status, s.reason, s.instant, s.visible_to_citizen,"
                        + " u.public_id AS actor, s.associated_data ->> 'action' AS action,"
                        + " s.associated_data ->> 'targetIncidentId' AS target,"
                        + " s.associated_data ->> 'mergedIncidentId' AS merged"
                        + " FROM status_change s JOIN users u ON u.id = s.actor_id"
                        + " WHERE s.incident_id = (SELECT id FROM incident WHERE public_id = ?)"
                        + " ORDER BY s.instant DESC, s.id DESC LIMIT 1",
                incident);
    }

    private Map<String, Object> row(String sql, Object argument) {
        return jdbc.queryForMap(
                sql, argument instanceof Reported reported ? reported.incident() : argument);
    }

    private List<String> auditActionsOf(UUID incident) {
        return jdbc.queryForList(
                "SELECT action FROM audit_entry WHERE target_id = ? ORDER BY instant, action",
                String.class,
                incident);
    }

    private int count(String sql) {
        return jdbc.queryForObject(sql, Integer.class);
    }

    /** Both incidents keep their status, their version, their reports and their history. */
    private void assertUnchanged(Reported duplicate, Reported remains) {
        for (Reported reported : List.of(duplicate, remains)) {
            assertThat(reportsOf(reported.incident())).containsExactly(reported.report());
            assertThat(
                            jdbc.queryForObject(
                                    "SELECT count(*) FROM status_change WHERE incident_id ="
                                            + " (SELECT id FROM incident WHERE public_id = ?)"
                                            + " AND new_status = 'MERGED' OR"
                                            + " associated_data ->> 'mergedIncidentId' = ?",
                                    Integer.class,
                                    reported.incident(),
                                    reported.incident().toString()))
                    .isZero();
        }
        assertThat(statusOf(duplicate.incident())).isNotEqualTo("MERGED");
        assertThat(
                        jdbc.queryForObject(
                                "SELECT merged_into_id FROM incident WHERE public_id = ?",
                                Long.class,
                                duplicate.incident()))
                .isNull();
    }

    private static void expectConflict(ResultActions result, String code) throws Exception {
        result.andExpect(status().isConflict())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.code").value(code));
    }

    private static void expectUnprocessable(ResultActions result, String... fields)
            throws Exception {
        String body =
                result.andExpect(status().isUnprocessableContent())
                        .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        List<String> invalid = JsonPath.read(body, "$.errors[*].field");
        assertThat(invalid).containsExactlyInAnyOrder(fields);
    }
}
