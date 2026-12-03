package es.uma.urbanpulse.incidents;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import es.uma.urbanpulse.ApiContract;
import es.uma.urbanpulse.TestReports;
import es.uma.urbanpulse.TestcontainersConfiguration;
import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.shared.security.TestTokens;
import es.uma.urbanpulse.shared.storage.StorageService;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.AbstractMockHttpServletRequestBuilder;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * The downloads of the photos (#344): the file is read from the storage after the permission check,
 * outside any transaction, so no connection is held while the provider answers; and each user may
 * download a limited number of bytes in a window, so one account cannot spend the monthly credits
 * of the provider. The limit is a few bytes here, so the first download crosses it.
 *
 * <p>Not in a transaction, unlike the other evidence tests: one around the test would hide whether
 * the read runs in one. The rows of each test are deleted after it.
 */
@SpringBootTest(properties = "urbanpulse.storage.evidence.downloads-per-user.max-bytes=100B")
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestTokens.class, ApiContract.EveryResponse.class})
class EvidenceDownloadIT {

    private static final String API = "/api/v1";

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TestTokens tokens;
    @MockitoSpyBean private StorageService storage;

    private final List<UUID> users = new ArrayList<>();
    private UUID citizen;
    private UUID operator;
    private UUID incident;

    @BeforeEach
    void anIncidentWithAPhoto() {
        citizen = user(Role.CITIZEN);
        operator = user(Role.MUNICIPAL_OPERATOR);
        incident =
                jdbc.queryForObject(
                        "INSERT INTO incident (reporter_id, title, description, status,"
                                + " reported_at, updated_at) VALUES ((SELECT id FROM users WHERE"
                                + " public_id = ?), 'Broken streetlight', 'The lamp is off.',"
                                + " 'REPORTED', now(), now()) RETURNING public_id",
                        UUID.class,
                        citizen);
        TestReports.openTheIncidentsWithoutOne(jdbc);
    }

    @AfterEach
    void deleteTheRowsOfTheTest() {
        jdbc.update(
                "DELETE FROM attachment WHERE incident_id = (SELECT id FROM incident WHERE"
                        + " public_id = ?)",
                incident);
        TestReports.deleteOfIncidents(jdbc, "public_id = ?", incident);
        jdbc.update("DELETE FROM incident WHERE public_id = ?", incident);
        users.forEach(user -> jdbc.update("DELETE FROM users WHERE public_id = ?", user));
    }

    @Test
    void theFileIsReadOutsideAnyTransaction() throws Exception {
        UUID attachment = uploaded();
        List<Boolean> inTransaction = new CopyOnWriteArrayList<>();
        doAnswer(
                        call -> {
                            inTransaction.add(
                                    TransactionSynchronizationManager.isActualTransactionActive());
                            return call.callRealMethod();
                        })
                .when(storage)
                .get(anyString());

        mvc.perform(as(citizen, get(API + "/attachments/" + attachment + "/content")))
                .andExpect(status().isOk());
        mvc.perform(as(operator, get(API + "/attachments/" + attachment + "/thumbnail")))
                .andExpect(status().isOk());

        assertThat(inTransaction).containsExactly(false, false);
    }

    @Test
    void pastTheBytesOfTheLimitAUserGets429UntilTheWindowEndsAndOthersDoNot() throws Exception {
        UUID attachment = uploaded();

        // The first download crosses the limit of 100 bytes, and is still served.
        mvc.perform(as(citizen, get(API + "/attachments/" + attachment + "/content")))
                .andExpect(status().isOk());

        mvc.perform(as(citizen, get(API + "/attachments/" + attachment + "/content")))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("TOO_MANY_ATTEMPTS"))
                .andExpect(jsonPath("$.detail").value("Too many downloads. Try again later."))
                .andExpect(header().exists(HttpHeaders.RETRY_AFTER));
        mvc.perform(as(citizen, get(API + "/attachments/" + attachment + "/thumbnail")))
                .andExpect(status().isTooManyRequests());
        mvc.perform(as(operator, get(API + "/attachments/" + attachment + "/content")))
                .andExpect(status().isOk());
    }

    private UUID uploaded() throws Exception {
        var photo =
                new MockMultipartFile(
                        "file", "street-light.jpg", "image/jpeg", TestImages.jpeg(400, 300));
        var created =
                mvc.perform(
                                as(
                                        citizen,
                                        multipart(API + "/incidents/" + incident + "/attachments")
                                                .file(photo)))
                        .andExpect(status().isCreated())
                        .andReturn();
        return UUID.fromString(JsonPath.read(created.getResponse().getContentAsString(), "$.id"));
    }

    private <B extends AbstractMockHttpServletRequestBuilder<B>> B as(UUID caller, B request) {
        return request.header(HttpHeaders.AUTHORIZATION, tokens.bearer(caller, roleOf(caller)));
    }

    private UUID user(Role role) {
        UUID user =
                jdbc.queryForObject(
                        "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?,"
                                + " '{bcrypt}not-used', ?) RETURNING public_id",
                        UUID.class,
                        "Test " + role,
                        role.name().toLowerCase() + "-" + UUID.randomUUID() + "@example.com",
                        role.name());
        users.add(user);
        return user;
    }

    private Role roleOf(UUID userId) {
        return Role.valueOf(
                jdbc.queryForObject(
                        "SELECT role FROM users WHERE public_id = ?", String.class, userId));
    }
}
