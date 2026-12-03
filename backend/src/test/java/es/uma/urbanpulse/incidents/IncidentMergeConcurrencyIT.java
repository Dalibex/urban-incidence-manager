package es.uma.urbanpulse.incidents;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import es.uma.urbanpulse.ApiContract;
import es.uma.urbanpulse.TestHistories;
import es.uma.urbanpulse.TestReports;
import es.uma.urbanpulse.TestcontainersConfiguration;
import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.incidents.dto.MergeIncidentRequest;
import es.uma.urbanpulse.incidents.service.IncidentMergeService;
import es.uma.urbanpulse.shared.security.TestTokens;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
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
import org.springframework.transaction.support.TransactionTemplate;

/**
 * T8 and T11 of #340: two merges at the same time (ADR-0029). The first one is held open in its own
 * transaction after it merged, the second one arrives through HTTP and waits for its locks; once
 * the first commits, the second finds the incidents changed and answers {@code 409
 * CONCURRENT_MODIFICATION}, so only one merge happens. Two merges in opposite directions lock in
 * the same order and do not deadlock. This class does not run in a transaction, because a request
 * only sees what another transaction has committed; the rows are deleted after each test.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestTokens.class, ApiContract.EveryResponse.class})
class IncidentMergeConcurrencyIT {

    private static final String REASON = "The same broken streetlight, reported twice.";

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TestTokens tokens;
    @Autowired private TransactionTemplate transactions;
    @Autowired private IncidentMergeService merges;

    private UUID citizen;
    private UUID operator;

    @BeforeEach
    void createUsers() {
        citizen = user(Role.CITIZEN);
        operator = user(Role.MUNICIPAL_OPERATOR);
    }

    @AfterEach
    void deleteTheRowsOfTheTest() {
        var reported =
                "SELECT id FROM incident WHERE reporter_id = (SELECT id FROM users WHERE public_id = ?)";
        TestHistories.delete(jdbc, "incident_id IN (" + reported + ")", citizen);
        jdbc.update(
                "DELETE FROM external_observation WHERE urban_context_id IN"
                        + " (SELECT id FROM urban_context WHERE incident_id IN ("
                        + reported
                        + "))",
                citizen);
        jdbc.update("DELETE FROM urban_context WHERE incident_id IN (" + reported + ")", citizen);
        jdbc.update("DELETE FROM notification WHERE incident_id IN (" + reported + ")", citizen);
        jdbc.update("DELETE FROM location WHERE incident_id IN (" + reported + ")", citizen);
        TestReports.deleteOfIncidents(
                jdbc, "reporter_id = (SELECT id FROM users WHERE public_id = ?)", citizen);
        jdbc.update(
                "UPDATE incident SET status = 'REPORTED', merged_into_id = NULL"
                        + " WHERE reporter_id = (SELECT id FROM users WHERE public_id = ?)",
                citizen);
        jdbc.update(
                "DELETE FROM incident WHERE reporter_id = (SELECT id FROM users WHERE public_id = ?)",
                citizen);
        // The audit trail is append-only and references its actor: the operator who merged stays.
        for (UUID user : List.of(citizen, operator)) {
            jdbc.update(
                    "DELETE FROM users u WHERE u.public_id = ?"
                            + " AND NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.actor_id = u.id)",
                    user);
        }
    }

    // T8, T11 and #336: a double submission of the same merge makes one merge; the second gets 409.
    @Test
    void theSameMergeTwiceAtOnceMergesOnce() throws Exception {
        UUID remains = reported("Streetlight off");
        UUID duplicate = reported("Lamp off");

        var second = whileAMergeIsOpen(duplicate, remains, () -> merge(duplicate, remains));

        second.andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CONCURRENT_MODIFICATION"));
        assertThat(statusOf(duplicate)).isEqualTo("MERGED");
        assertThat(mergeEntries()).isEqualTo(2);
        assertThat(
                        jdbc.queryForObject(
                                "SELECT count(*) FROM audit_log WHERE target_id = ?"
                                        + " AND action = 'MERGE_INCIDENT'",
                                Integer.class,
                                duplicate))
                .isOne();
    }

    // T8: two merges in opposite directions lock the incidents in the same order, so the second
    // waits instead of deadlocking, then sees the first one's result.
    @Test
    void twoMergesInOppositeDirectionsDoNotDeadlock() throws Exception {
        UUID first = reported("Streetlight off");
        UUID second = reported("Lamp off");

        var other = whileAMergeIsOpen(first, second, () -> merge(second, first));

        other.andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CONCURRENT_MODIFICATION"));
        assertThat(statusOf(first)).isEqualTo("MERGED");
        assertThat(statusOf(second)).isEqualTo("REPORTED");
        assertThat(
                        jdbc.queryForObject(
                                "SELECT count(*) FROM report r JOIN incident i ON i.id = r.incident_id"
                                        + " WHERE i.public_id = ?",
                                Integer.class,
                                second))
                .isEqualTo(2);
    }

    /**
     * Merges {@code incident} into {@code target} in a transaction that stays open until {@code
     * request}, sent meanwhile, waits for a lock; then commits it and returns the answer to {@code
     * request}.
     */
    private ResultActions whileAMergeIsOpen(UUID incident, UUID target, Request request)
            throws Exception {
        CountDownLatch merged = new CountDownLatch(1);
        CountDownLatch commit = new CountDownLatch(1);
        try (ExecutorService threads = Executors.newFixedThreadPool(2)) {
            Future<?> first =
                    threads.submit(
                            () ->
                                    transactions.executeWithoutResult(
                                            transaction -> {
                                                merges.merge(
                                                        incident,
                                                        new MergeIncidentRequest(
                                                                0, target, 0, REASON),
                                                        operator,
                                                        Role.MUNICIPAL_OPERATOR);
                                                merged.countDown();
                                                awaitUninterruptibly(commit);
                                            }));
            assertThat(merged.await(10, TimeUnit.SECONDS)).isTrue();
            Future<ResultActions> second = threads.submit(request::send);
            waitUntilAQueryWaitsForALock();
            commit.countDown();

            first.get(10, TimeUnit.SECONDS);
            return second.get(10, TimeUnit.SECONDS);
        }
    }

    @FunctionalInterface
    private interface Request {
        ResultActions send() throws Exception;
    }

    private ResultActions merge(UUID incident, UUID target) throws Exception {
        return mvc.perform(
                post("/api/v1/incidents/" + incident + "/merge")
                        .header(
                                HttpHeaders.AUTHORIZATION,
                                tokens.bearer(operator, Role.MUNICIPAL_OPERATOR))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(
                                """
                                {"version": 0, "targetIncidentId": "%s", "targetVersion": 0,
                                 "reason": "%s"}
                                """
                                        .formatted(target, REASON)));
    }

    private UUID reported(String title) throws Exception {
        String created =
                mvc.perform(
                                post("/api/v1/reports")
                                        .header(
                                                HttpHeaders.AUTHORIZATION,
                                                tokens.bearer(citizen, Role.CITIZEN))
                                        .contentType(MediaType.APPLICATION_JSON)
                                        .content(
                                                """
                                                {"title": "%s", "description": "Off since Monday.",
                                                 "location": {"latitude": 36.7213, "longitude": -4.4214}}
                                                """
                                                        .formatted(title)))
                        .andExpect(status().isCreated())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        return jdbc.queryForObject(
                "SELECT i.public_id FROM report r JOIN incident i ON i.id = r.origin_incident_id"
                        + " WHERE r.public_id = ?",
                UUID.class,
                UUID.fromString(JsonPath.read(created, "$.id")));
    }

    private UUID user(Role role) {
        return jdbc.queryForObject(
                "INSERT INTO users (name, email, password_hash, role)"
                        + " VALUES ('Test', ?, '{bcrypt}not-used', ?) RETURNING public_id",
                UUID.class,
                role.name().toLowerCase() + "-" + UUID.randomUUID() + "@example.com",
                role.name());
    }

    private String statusOf(UUID incident) {
        return jdbc.queryForObject(
                "SELECT status FROM incident WHERE public_id = ?", String.class, incident);
    }

    /** The history entries the merges wrote, on both incidents. */
    private int mergeEntries() {
        return jdbc.queryForObject(
                "SELECT count(*) FROM status_change s JOIN incident i ON i.id = s.incident_id"
                        + " WHERE i.reporter_id = (SELECT id FROM users WHERE public_id = ?)"
                        + " AND s.associated_data ->> 'action' IN ('MERGED', 'REPORTS_MERGED')",
                Integer.class,
                citizen);
    }

    /** Gives up after 5 seconds, so a request that never waits makes the test fail, not hang. */
    private void waitUntilAQueryWaitsForALock() throws InterruptedException {
        var deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (System.nanoTime() < deadline
                && jdbc.queryForObject(
                                "SELECT count(*) FROM pg_stat_activity"
                                        + " WHERE wait_event_type = 'Lock'"
                                        + " AND datname = current_database()",
                                Integer.class)
                        == 0) {
            Thread.sleep(20);
        }
    }

    private static void awaitUninterruptibly(CountDownLatch latch) {
        try {
            if (!latch.await(10, TimeUnit.SECONDS)) {
                throw new IllegalStateException("The test did not let the merge commit");
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }
}
