package es.uma.urbanpulse.notifications;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import es.uma.urbanpulse.TestCitizenReports;
import es.uma.urbanpulse.TestCitizenReports.Citizen;
import es.uma.urbanpulse.TestHistories;
import es.uma.urbanpulse.TestReports;
import es.uma.urbanpulse.TestcontainersConfiguration;
import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.shared.security.TestTokens;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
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
import org.springframework.test.web.servlet.request.AbstractMockHttpServletRequestBuilder;

/**
 * #373 and ADR-0029: a status change of an incident and a merge into it, at the same time. The two
 * calls carry the version they read, so one of them wins and the other ends {@code 409}; the loser
 * then reads the incident again and repeats, as a client does. Whoever came first, the citizens of
 * the merged reports either get the change notification in full (the merge came first) or none of
 * it (the change came first), never a part of their channels. This class does not run in a
 * transaction, because each call must see what the other committed; the rows are deleted after each
 * test.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestTokens.class})
@DisplayName("A status change and a merge at the same time")
class CitizenNotificationRecipientsConcurrencyIT {

    private static final String API = "/api/v1";
    private static final String REASON = "The same broken streetlight, reported twice.";
    private static final Instant NOW = Instant.parse("2026-11-02T09:00:00Z");
    private static final int WAIT_SECONDS = 30;

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TestTokens tokens;

    private UUID operator;
    private Citizen opener;
    private Citizen joined;

    @BeforeEach
    void createTheUsers() {
        operator =
                jdbc.queryForObject(
                        "INSERT INTO users (name, email, password_hash, role)"
                                + " VALUES ('Test operator', ?, '{bcrypt}not-used',"
                                + " 'MUNICIPAL_OPERATOR') RETURNING public_id",
                        UUID.class,
                        "operator-" + UUID.randomUUID() + "@example.com");
        opener = citizen();
        joined = citizen();
    }

    @AfterEach
    void deleteTheRowsOfTheTest() {
        var incidents = "SELECT id FROM incident WHERE reporter_id IN (?, ?)";
        Object[] both = {opener.id(), joined.id()};
        TestHistories.delete(jdbc, "incident_id IN (" + incidents + ")", both);
        jdbc.update(
                "DELETE FROM external_observation WHERE urban_context_id IN"
                        + " (SELECT id FROM urban_context WHERE incident_id IN ("
                        + incidents
                        + "))",
                both);
        jdbc.update("DELETE FROM urban_context WHERE incident_id IN (" + incidents + ")", both);
        jdbc.update("DELETE FROM location WHERE incident_id IN (" + incidents + ")", both);
        TestReports.deleteOfIncidents(jdbc, "reporter_id IN (?, ?)", both);
        jdbc.update(
                "UPDATE incident SET status = 'REPORTED', merged_into_id = NULL"
                        + " WHERE reporter_id IN (?, ?)",
                both);
        jdbc.update("DELETE FROM incident WHERE reporter_id IN (?, ?)", both);
        jdbc.update("DELETE FROM push_token WHERE user_id IN (?, ?)", both);
        // The audit trail is append-only and references its actor: the operator who merged stays.
        for (Object user : List.of(opener.id(), joined.id())) {
            jdbc.update("DELETE FROM users WHERE id = ?", user);
        }
        jdbc.update(
                "DELETE FROM users u WHERE u.public_id = ?"
                        + " AND NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.actor_id = u.id)",
                operator);
    }

    @Test
    @DisplayName("the citizens of the merged reports get the change in full or not at all")
    void theMergedCitizensGetTheChangeInFullOrNotAtAll() throws Exception {
        // Arrange
        UUID remains = reported(opener, "Streetlight off at number 12");
        UUID merged = reported(joined, "Lamp off in front of the bakery");
        int remainsVersion = versionOf(remains);
        int mergedVersion = versionOf(merged);
        var start = new CountDownLatch(1);

        // Act
        Attempt change;
        Attempt merge;
        try (ExecutorService threads = Executors.newFixedThreadPool(2)) {
            Future<Attempt> changing =
                    threads.submit(
                            () -> {
                                awaitTheStart(start);
                                return requestInformation(remains, remainsVersion);
                            });
            Future<Attempt> merging =
                    threads.submit(
                            () -> {
                                awaitTheStart(start);
                                return merge(merged, mergedVersion, remains, remainsVersion);
                            });
            start.countDown();
            change = changing.get(WAIT_SECONDS, TimeUnit.SECONDS);
            merge = merging.get(WAIT_SECONDS, TimeUnit.SECONDS);
        }

        // Assert
        assertThat(List.of(change.first(), merge.first()))
                .as("one call wins and the other is refused, with the same versions")
                .containsExactlyInAnyOrder(200, 409);
        assertThat(List.of(change.last(), merge.last())).containsExactly(200, 200);
        boolean mergeCameFirst = change.first() == 409;
        Long changeEntry = lastVisibleEntryOf(remains);
        assertThat(channelsOf(opener, changeEntry)).containsExactly("EMAIL", "PUSH");
        assertThat(channelsOf(joined, changeEntry))
                .as("the change was made %s the merge", mergeCameFirst ? "after" : "before")
                .isEqualTo(mergeCameFirst ? List.of("EMAIL", "PUSH") : List.of());
        assertThat(channelsOf(joined, mergedEntryOf(merged))).containsExactly("EMAIL", "PUSH");
    }

    // --- Helpers
    // ----------------------------------------------------------------------------------

    /** The answer to the first call, and to the repeated one when the first was a 409. */
    private record Attempt(int first, int last) {}

    private Citizen citizen() {
        return TestCitizenReports.citizenWithAPhone(jdbc, NOW);
    }

    private UUID reported(Citizen reporter, String title) throws Exception {
        return TestCitizenReports.reportThroughTheApi(
                mvc, tokens, jdbc, reporter.publicId(), title);
    }

    private Attempt requestInformation(UUID incident, int version) throws Exception {
        int first = send(informationRequest(incident, version));
        if (first != 409) {
            return new Attempt(first, first);
        }
        return new Attempt(first, send(informationRequest(incident, versionOf(incident))));
    }

    private Attempt merge(UUID incident, int version, UUID target, int targetVersion)
            throws Exception {
        int first = send(mergeRequest(incident, version, target, targetVersion));
        if (first != 409) {
            return new Attempt(first, first);
        }
        return new Attempt(
                first,
                send(mergeRequest(incident, versionOf(incident), target, versionOf(target))));
    }

    private AbstractMockHttpServletRequestBuilder<?> informationRequest(
            UUID incident, int version) {
        return post(API + "/incidents/" + incident + "/information-requests")
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                        "{\"version\": " + version + ", \"reason\": \"Add a photo of the lamp.\"}");
    }

    private AbstractMockHttpServletRequestBuilder<?> mergeRequest(
            UUID incident, int version, UUID target, int targetVersion) {
        return post(API + "/incidents/" + incident + "/merge")
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                        """
                        {"version": %d, "targetIncidentId": "%s", "targetVersion": %d,
                         "reason": "%s"}
                        """
                                .formatted(version, target, targetVersion, REASON));
    }

    private int send(AbstractMockHttpServletRequestBuilder<?> request) throws Exception {
        return mvc.perform(
                        request.header(
                                HttpHeaders.AUTHORIZATION,
                                tokens.bearer(operator, Role.MUNICIPAL_OPERATOR)))
                .andReturn()
                .getResponse()
                .getStatus();
    }

    private List<String> channelsOf(Citizen citizen, Long change) {
        return jdbc.queryForList(
                "SELECT channel FROM notification WHERE recipient_id = ? AND status_change_id = ?"
                        + " ORDER BY channel",
                String.class,
                citizen.id(),
                change);
    }

    private Long lastVisibleEntryOf(UUID incident) {
        return jdbc.queryForObject(
                "SELECT id FROM status_change WHERE visible_to_citizen AND incident_id ="
                        + " (SELECT id FROM incident WHERE public_id = ?)"
                        + " AND new_status <> 'MERGED' ORDER BY id DESC LIMIT 1",
                Long.class,
                incident);
    }

    private Long mergedEntryOf(UUID incident) {
        return jdbc.queryForObject(
                "SELECT id FROM status_change WHERE new_status = 'MERGED' AND incident_id ="
                        + " (SELECT id FROM incident WHERE public_id = ?)",
                Long.class,
                incident);
    }

    private int versionOf(UUID incident) {
        return jdbc.queryForObject(
                "SELECT version FROM incident WHERE public_id = ?", Integer.class, incident);
    }

    private static void awaitTheStart(CountDownLatch start) {
        try {
            if (!start.await(WAIT_SECONDS, TimeUnit.SECONDS)) {
                throw new IllegalStateException("The test did not start the calls");
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }
}
