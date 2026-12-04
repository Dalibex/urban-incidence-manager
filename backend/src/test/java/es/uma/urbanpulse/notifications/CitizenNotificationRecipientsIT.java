package es.uma.urbanpulse.notifications;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import es.uma.urbanpulse.TestCitizenReports;
import es.uma.urbanpulse.TestCitizenReports.Citizen;
import es.uma.urbanpulse.TestcontainersConfiguration;
import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.incidents.repository.ReportRecipient;
import es.uma.urbanpulse.incidents.repository.ReportRepository;
import es.uma.urbanpulse.shared.security.TestTokens;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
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
import org.springframework.test.web.servlet.request.AbstractMockHttpServletRequestBuilder;
import org.springframework.transaction.annotation.Transactional;

/**
 * #373 and ADR-0029: after a merge of reports, a status change that the citizen sees, and the merge
 * itself, notify every citizen with a report in the incident, each with the title of their own
 * report, not the title of the incident.
 *
 * <p>The incidents are reported through the API, as a citizen does, and merged and changed through
 * the API, as an operator does. Every citizen has both channels on and a registered phone, so each
 * notification leaves one row for email and one for push. Each test runs in a transaction that is
 * rolled back, and the persistence context is cleared around each request.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestTokens.class})
@Transactional
@DisplayName("Notifications to every citizen with a report in the incident")
class CitizenNotificationRecipientsIT {

    private static final String API = "/api/v1";
    private static final String REASON = "The same broken streetlight, reported twice.";
    private static final String ASK = "Add a photo of the lamp.";
    private static final Instant NOW = Instant.parse("2026-11-02T09:00:00Z");

    private static final String TITLE_A = "Streetlight off at number 12";
    private static final String TITLE_B = "Lamp off in front of the bakery";
    private static final String TITLE_C = "Dark crossing near the school";
    private static final String TITLE_D = "Broken light by the fountain";

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TestTokens tokens;
    @Autowired private ReportRepository reports;
    @PersistenceContext private EntityManager entityManager;

    private UUID operator;

    @BeforeEach
    void createAnOperator() {
        operator =
                jdbc.queryForObject(
                        "INSERT INTO users (name, email, password_hash, role)"
                                + " VALUES ('Test operator', ?, '{bcrypt}not-used',"
                                + " 'MUNICIPAL_OPERATOR') RETURNING public_id",
                        UUID.class,
                        "operator-" + UUID.randomUUID() + "@example.com");
    }

    // --- A status change the citizen sees
    // ---------------------------------------------------------

    @Test
    @DisplayName(
            "a change notifies each citizen of the incident, each with the title of their report")
    void aChangeNotifiesEachCitizenWithTheirOwnTitle() throws Exception {
        // Arrange
        Citizen a = citizen();
        Citizen b = citizen();
        Reported remains = reported(a, TITLE_A);
        Reported joined = reported(b, TITLE_B);
        merge(joined.incident(), remains.incident()).andExpect(status().isOk());

        // Act
        Long change = requestInformation(remains.incident());

        // Assert
        var rowsOfA = rowsOf(a, change);
        var rowsOfB = rowsOf(b, change);
        assertThat(rowsOfA).extracting(row -> row.get("channel")).containsExactly("EMAIL", "PUSH");
        assertThat(rowsOfB).extracting(row -> row.get("channel")).containsExactly("EMAIL", "PUSH");
        assertThat(rowsOfA)
                .extracting(row -> (String) row.get("message"))
                .allSatisfy(message -> assertThat(message).contains("\"" + TITLE_A + "\""));
        assertThat(rowsOfB)
                .extracting(row -> (String) row.get("message"))
                .allSatisfy(
                        message ->
                                assertThat(message)
                                        .contains("\"" + TITLE_B + "\"")
                                        .doesNotContain(TITLE_A));
    }

    @Test
    @DisplayName("a disabled citizen of the incident gets no row, and the others still get theirs")
    void aDisabledCitizenGetsNoRow() throws Exception {
        // Arrange
        Citizen a = citizen();
        Citizen disabled = citizen();
        Citizen b = citizen();
        Reported remains = reported(a, TITLE_A);
        merge(reported(disabled, TITLE_D).incident(), remains.incident())
                .andExpect(status().isOk());
        merge(reported(b, TITLE_B).incident(), remains.incident()).andExpect(status().isOk());
        disable(disabled);

        // Act
        Long change = requestInformation(remains.incident());

        // Assert
        assertThat(rowsOf(disabled, change)).isEmpty();
        assertThat(rowsOf(a, change)).hasSize(2);
        assertThat(rowsOf(b, change)).hasSize(2);
    }

    @Test
    @DisplayName("a citizen with two reports and the same reported_at gets the lower id's title")
    void twoReportsAtTheSameInstantGiveTheTitleOfTheLowerId() throws Exception {
        // Arrange
        Citizen opener = citizen();
        Citizen twice = citizen();
        Reported remains = reported(opener, TITLE_A);
        Reported first = reported(twice, TITLE_B);
        Reported second = reported(twice, TITLE_C);
        merge(first.incident(), remains.incident()).andExpect(status().isOk());
        merge(second.incident(), remains.incident()).andExpect(status().isOk());
        reportedAt(first, NOW);
        reportedAt(second, NOW);

        // Act
        Long change = requestInformation(remains.incident());

        // Assert
        assertBothChannelsNameOnly(rowsOf(twice, change), TITLE_B, TITLE_C);
    }

    @Test
    @DisplayName("a citizen with two reports and different reported_at gets the oldest title")
    void twoReportsAtDifferentInstantsGiveTheOldestTitle() throws Exception {
        // Arrange
        MergedTwice merged = twoReportsOfOneCitizenMergedIntoAnIncident();

        // Act
        Long change = requestInformation(merged.remains().incident());

        // Assert
        assertBothChannelsNameOnly(rowsOf(merged.twice(), change), TITLE_C, TITLE_B);
    }

    // #373 part 2b: each row stores the report of its recipient, the one whose title the message
    // names, so the push can carry the report id.
    @Test
    @DisplayName("a change stores in each row the oldest report of the citizen in the incident")
    void aChangeStoresTheOldestReportOfTheCitizen() throws Exception {
        // Arrange
        MergedTwice merged = twoReportsOfOneCitizenMergedIntoAnIncident();

        // Act
        Long change = requestInformation(merged.remains().incident());

        // Assert
        assertThat(reportIdsOf(merged.twice(), change))
                .containsExactly(idOf(merged.oldest()), idOf(merged.oldest()));
        assertThat(reportIdsOf(merged.opener(), change))
                .containsExactly(idOf(merged.remains()), idOf(merged.remains()));
    }

    @Test
    @DisplayName(
            "the oldest report is looked for only inside the incident: an older report elsewhere"
                    + " does not give the title")
    void anOlderReportInAnotherIncidentDoesNotGiveTheTitle() throws Exception {
        // Arrange
        Citizen x = citizen();
        Reported older = reported(x, TITLE_A);
        Reported newer = reported(x, TITLE_B);
        reportedAt(older, NOW.minusSeconds(3600));
        reportedAt(newer, NOW);

        // Act
        Long change = requestInformation(newer.incident());

        // Assert
        assertBothChannelsNameOnly(rowsOf(x, change), TITLE_B, TITLE_A);
    }

    @Test
    @DisplayName("findRecipientsOfIncident: two reports at the same instant give the lower id")
    void aTieInTheIncidentGivesOneRecipientWithTheLowerIdTitle() throws Exception {
        // Arrange
        Citizen twice = citizen();
        Reported first = reported(twice, TITLE_B);
        Reported second = reported(twice, TITLE_C);
        merge(second.incident(), first.incident()).andExpect(status().isOk());
        reportedAt(first, NOW);
        reportedAt(second, NOW);

        // Act
        List<ReportRecipient> recipients = reports.findRecipientsOfIncident(idOf(first.incident()));

        // Assert
        assertThat(recipients)
                .extracting(ReportRecipient::citizenId, ReportRecipient::title)
                .containsExactly(tuple(twice.id(), TITLE_B));
    }

    @Test
    @DisplayName("findRecipientsOfReports: two reports at the same instant give the lower id")
    void aTieInTheMovedReportsGivesOneRecipientWithTheLowerIdTitle() throws Exception {
        // Arrange
        Citizen twice = citizen();
        Reported first = reported(twice, TITLE_B);
        Reported second = reported(twice, TITLE_C);
        reportedAt(first, NOW);
        reportedAt(second, NOW);

        // Act
        List<ReportRecipient> recipients =
                reports.findRecipientsOfReports(List.of(first.report(), second.report()));

        // Assert
        assertThat(recipients)
                .extracting(ReportRecipient::citizenId, ReportRecipient::title)
                .containsExactly(tuple(twice.id(), TITLE_B));
    }

    // --- The merge itself
    // -------------------------------------------------------------------------

    @Test
    @DisplayName("a merge notifies each citizen of the merged incident, with their own title")
    void aMergeNotifiesTheCitizensOfTheMergedIncident() throws Exception {
        // Arrange
        Citizen onlyInRemains = citizen();
        Citizen b = citizen();
        Citizen c = citizen();
        Reported remains = reported(onlyInRemains, TITLE_A);
        Reported merged = reported(b, TITLE_B);
        merge(reported(c, TITLE_C).incident(), merged.incident()).andExpect(status().isOk());

        // Act
        merge(merged.incident(), remains.incident()).andExpect(status().isOk());

        // Assert
        Long mergedEntry = mergedEntryOf(merged.incident());
        Long internalEntry = reportsMergedEntryOf(remains.incident());
        assertThat(mergedEntry).isNotNull();
        for (Citizen citizen : List.of(b, c)) {
            String title = citizen == b ? TITLE_B : TITLE_C;
            var rows = rowsOf(citizen, mergedEntry);
            assertThat(rows).extracting(row -> row.get("channel")).containsExactly("EMAIL", "PUSH");
            assertThat(rows)
                    .extracting(row -> (String) row.get("message"))
                    .containsOnly(joinedText(title));
            assertThat(rows)
                    .extracting(row -> row.get("incident_id"))
                    .containsOnly(idOf(merged.incident()));
        }
        assertThat(rowsOf(onlyInRemains, mergedEntry)).isEmpty();
        assertThat(
                        jdbc.queryForObject(
                                "SELECT count(*) FROM notification WHERE status_change_id = ?",
                                Integer.class,
                                internalEntry))
                .as("the internal entry of the incident that remains notifies nobody")
                .isZero();
    }

    @Test
    @DisplayName("a merge notice stores the oldest of the merged reports of the citizen")
    void aMergeNoticeStoresTheOldestMergedReportOfTheCitizen() throws Exception {
        // Arrange
        Citizen onlyInRemains = citizen();
        Citizen twice = citizen();
        Reported remains = reported(onlyInRemains, TITLE_A);
        Reported merged = reported(twice, TITLE_B);
        Reported older = reported(twice, TITLE_C);
        merge(older.incident(), merged.incident()).andExpect(status().isOk());
        reportedAt(merged, NOW);
        reportedAt(older, NOW.minusSeconds(3600));

        // Act
        merge(merged.incident(), remains.incident()).andExpect(status().isOk());

        // Assert
        assertThat(reportIdsOf(twice, mergedEntryOf(merged.incident())))
                .containsExactly(idOf(older), idOf(older));
    }

    @Test
    @DisplayName("a citizen with a report in each incident gets one merge row per channel")
    void aCitizenWithAReportInBothIncidentsGetsOneMergeRowPerChannel() throws Exception {
        // Arrange
        Citizen opener = citizen();
        Citizen both = citizen();
        Reported remains = reported(opener, TITLE_A);
        merge(reported(both, TITLE_B).incident(), remains.incident()).andExpect(status().isOk());
        Reported merged = reported(both, TITLE_C);

        // Act
        merge(merged.incident(), remains.incident()).andExpect(status().isOk());

        // Assert
        var rows = rowsOf(both, mergedEntryOf(merged.incident()));
        assertThat(rows).extracting(row -> row.get("channel")).containsExactly("EMAIL", "PUSH");
    }

    @Test
    @DisplayName("a chain of merges notifies the citizen of the first report once per merge")
    void aChainOfMergesNotifiesOncePerMerge() throws Exception {
        // Arrange
        Citizen a = citizen();
        Citizen b = citizen();
        Citizen c = citizen();
        Reported first = reported(a, TITLE_A);
        Reported second = reported(b, TITLE_B);
        Reported third = reported(c, TITLE_C);
        merge(first.incident(), second.incident()).andExpect(status().isOk());

        // Act
        merge(second.incident(), third.incident()).andExpect(status().isOk());

        // Assert
        assertThat(mergeRowChannelsOf(a))
                .containsExactlyInAnyOrder("EMAIL", "EMAIL", "PUSH", "PUSH");
        assertThat(mergeRowChannelsOf(b)).containsExactlyInAnyOrder("EMAIL", "PUSH");
        assertThat(mergeRowChannelsOf(c)).isEmpty();
    }

    @Test
    @DisplayName("a merge refused with 409 for a stale version creates no notification")
    void aRefusedMergeCreatesNoNotification() throws Exception {
        // Arrange
        Reported remains = reported(citizen(), TITLE_A);
        Reported merged = reported(citizen(), TITLE_B);
        int before = notificationsOf(remains, merged);
        int staleVersion = versionOf(merged.incident()) + 3;

        // Act
        ResultActions answer = merge(merged.incident(), staleVersion, remains.incident());

        // Assert
        answer.andExpect(status().isConflict());
        assertThat(notificationsOf(remains, merged)).isEqualTo(before);
    }

    @Test
    @DisplayName("a merge whose only reporter is disabled succeeds and creates no row")
    void aMergeOfADisabledReporterCreatesNoRow() throws Exception {
        // Arrange
        Citizen disabled = citizen();
        Reported remains = reported(citizen(), TITLE_A);
        Reported merged = reported(disabled, TITLE_D);
        disable(disabled);

        // Act
        ResultActions answer = merge(merged.incident(), remains.incident());

        // Assert
        answer.andExpect(status().isOk());
        assertThat(rowsOf(disabled, mergedEntryOf(merged.incident()))).isEmpty();
        assertThat(
                        jdbc.queryForObject(
                                "SELECT count(*) FROM notification n JOIN status_change s"
                                        + " ON s.id = n.status_change_id WHERE s.new_status = 'MERGED'"
                                        + " AND s.incident_id = ?",
                                Integer.class,
                                idOf(merged.incident())))
                .isZero();
    }

    // --- Helpers
    // ----------------------------------------------------------------------------------

    /** A citizen's report and the incident it opened. */
    private record Reported(UUID report, UUID incident) {}

    /**
     * An incident that keeps its opener's report, and the two reports of {@code twice} merged in.
     */
    private record MergedTwice(Citizen opener, Citizen twice, Reported remains, Reported oldest) {}

    /** {@code twice} reported TITLE_B (lower id, now) and TITLE_C (the oldest), both merged. */
    private MergedTwice twoReportsOfOneCitizenMergedIntoAnIncident() throws Exception {
        Citizen opener = citizen();
        Citizen twice = citizen();
        Reported remains = reported(opener, TITLE_A);
        Reported lowerId = reported(twice, TITLE_B);
        Reported oldest = reported(twice, TITLE_C);
        merge(lowerId.incident(), remains.incident()).andExpect(status().isOk());
        merge(oldest.incident(), remains.incident()).andExpect(status().isOk());
        reportedAt(lowerId, NOW);
        reportedAt(oldest, NOW.minusSeconds(3600));
        return new MergedTwice(opener, twice, remains, oldest);
    }

    private Citizen citizen() {
        return TestCitizenReports.citizenWithAPhone(jdbc, NOW);
    }

    private void disable(Citizen citizen) {
        jdbc.update("UPDATE users SET enabled = false WHERE id = ?", citizen.id());
    }

    private Reported reported(Citizen reporter, String title) throws Exception {
        String created =
                perform(
                                post(API + "/reports")
                                        .contentType(MediaType.APPLICATION_JSON)
                                        .content(TestCitizenReports.reportBody(title)),
                                reporter.publicId(),
                                Role.CITIZEN)
                        .andExpect(status().isCreated())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        UUID report = TestCitizenReports.reportIdOf(created);
        return new Reported(report, TestCitizenReports.incidentOpenedBy(jdbc, report));
    }

    private ResultActions merge(UUID incident, UUID target) throws Exception {
        return merge(incident, versionOf(incident), target);
    }

    private ResultActions merge(UUID incident, int version, UUID target) throws Exception {
        return perform(
                post(API + "/incidents/" + incident + "/merge")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(
                                """
                                {"version": %d, "targetIncidentId": "%s", "targetVersion": %d,
                                 "reason": "%s"}
                                """
                                        .formatted(version, target, versionOf(target), REASON)),
                operator,
                Role.MUNICIPAL_OPERATOR);
    }

    /** The operator asks the citizens for more information: a change they all see. */
    private Long requestInformation(UUID incident) throws Exception {
        perform(
                        post(API + "/incidents/" + incident + "/information-requests")
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(
                                        "{\"version\": "
                                                + versionOf(incident)
                                                + ", \"reason\": \""
                                                + ASK
                                                + "\"}"),
                        operator,
                        Role.MUNICIPAL_OPERATOR)
                .andExpect(status().isOk());
        return jdbc.queryForObject(
                "SELECT id FROM status_change WHERE incident_id = ? AND visible_to_citizen"
                        + " ORDER BY id DESC LIMIT 1",
                Long.class,
                idOf(incident));
    }

    /** One request as a new request finds the database: with nothing cached before or after. */
    private ResultActions perform(
            AbstractMockHttpServletRequestBuilder<?> request, UUID caller, Role role)
            throws Exception {
        entityManager.flush();
        entityManager.clear();
        var result =
                mvc.perform(request.header(HttpHeaders.AUTHORIZATION, tokens.bearer(caller, role)));
        entityManager.flush();
        entityManager.clear();
        return result;
    }

    /** Sets the instant of the report; the next request reads it from the database. */
    private void reportedAt(Reported reported, Instant instant) {
        jdbc.update(
                "UPDATE report SET reported_at = ? WHERE public_id = ?",
                Timestamp.from(instant),
                reported.report());
        entityManager.clear();
    }

    private List<Map<String, Object>> rowsOf(Citizen citizen, Long change) {
        return jdbc.queryForList(
                "SELECT channel, message, incident_id, status_change_id FROM notification"
                        + " WHERE recipient_id = ? AND status_change_id = ? ORDER BY channel",
                citizen.id(),
                change);
    }

    /** The channel of every notification the citizen got for a merge entry, on any incident. */
    private List<String> mergeRowChannelsOf(Citizen citizen) {
        return jdbc.queryForList(
                "SELECT n.channel FROM notification n JOIN status_change s"
                        + " ON s.id = n.status_change_id"
                        + " WHERE n.recipient_id = ? AND s.new_status = 'MERGED'",
                String.class,
                citizen.id());
    }

    private int notificationsOf(Reported first, Reported second) {
        return jdbc.queryForObject(
                "SELECT count(*) FROM notification WHERE incident_id IN (?, ?)",
                Integer.class,
                idOf(first.incident()),
                idOf(second.incident()));
    }

    /** The history entry the merge wrote on the merged incident. */
    private Long mergedEntryOf(UUID incident) {
        return jdbc.queryForObject(
                "SELECT id FROM status_change WHERE incident_id = ? AND new_status = 'MERGED'"
                        + " ORDER BY id DESC LIMIT 1",
                Long.class,
                idOf(incident));
    }

    /** The internal entry a merge wrote on the incident that remains. */
    private Long reportsMergedEntryOf(UUID incident) {
        return jdbc.queryForObject(
                "SELECT id FROM status_change WHERE incident_id = ?"
                        + " AND associated_data ->> 'action' = 'REPORTS_MERGED'"
                        + " ORDER BY id DESC LIMIT 1",
                Long.class,
                idOf(incident));
    }

    /** One row for email and one for push, each message with the title and not the other one. */
    private static void assertBothChannelsNameOnly(
            List<Map<String, Object>> rows, String title, String other) {
        assertThat(rows).extracting(row -> row.get("channel")).containsExactly("EMAIL", "PUSH");
        assertThat(rows)
                .extracting(row -> (String) row.get("message"))
                .allSatisfy(
                        message ->
                                assertThat(message)
                                        .contains("\"" + title + "\"")
                                        .doesNotContain(other));
    }

    /** The report_id of the rows of the citizen for a change, one per channel. */
    private List<Long> reportIdsOf(Citizen citizen, Long change) {
        return jdbc.queryForList(
                "SELECT report_id FROM notification WHERE recipient_id = ? AND status_change_id = ?"
                        + " ORDER BY channel",
                Long.class,
                citizen.id(),
                change);
    }

    private Long idOf(Reported reported) {
        return jdbc.queryForObject(
                "SELECT id FROM report WHERE public_id = ?", Long.class, reported.report());
    }

    private Long idOf(UUID incident) {
        return jdbc.queryForObject(
                "SELECT id FROM incident WHERE public_id = ?", Long.class, incident);
    }

    private int versionOf(UUID incident) {
        return jdbc.queryForObject(
                "SELECT version FROM incident WHERE public_id = ?", Integer.class, incident);
    }

    private static String joinedText(String title) {
        return "Your report \"%s\" was joined to another report of the same problem."
                .formatted(title);
    }
}
