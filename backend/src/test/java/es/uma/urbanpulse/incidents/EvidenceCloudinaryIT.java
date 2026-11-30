package es.uma.urbanpulse.incidents;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import es.uma.urbanpulse.ApiContract;
import es.uma.urbanpulse.TestcontainersConfiguration;
import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.shared.security.TestTokens;
import es.uma.urbanpulse.shared.storage.FakeCloudinary;
import es.uma.urbanpulse.shared.storage.FakeCloudinary.Failure;
import es.uma.urbanpulse.shared.storage.StorageService;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.AbstractMockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.MockMultipartHttpServletRequestBuilder;
import org.springframework.transaction.annotation.Transactional;

/**
 * The photos with {@code STORAGE_PROVIDER=cloudinary}, against {@link FakeCloudinary} (#344): the
 * API and the clients do not notice the provider. Upload, list and download go through the adapter;
 * a user who may not see a photo cannot get it and the provider is not even asked; no URL of the
 * provider reaches a response or a log; and with the provider down the report is still created
 * while the upload fails with {@code 503}. Nothing calls the real Cloudinary.
 */
@SpringBootTest(properties = "urbanpulse.storage.provider=cloudinary")
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestTokens.class, ApiContract.EveryResponse.class})
@ExtendWith(OutputCaptureExtension.class)
@Transactional
class EvidenceCloudinaryIT {

    private static final String API = "/api/v1";
    private static final Instant MONDAY = Instant.parse("2026-11-02T09:00:00Z");

    private static final FakeCloudinary cloudinary = startFake();

    @DynamicPropertySource
    static void pointToTheFake(DynamicPropertyRegistry registry) {
        var prefix = "urbanpulse.storage.cloudinary.";
        registry.add(prefix + "cloud-name", () -> FakeCloudinary.CLOUD);
        registry.add(prefix + "api-key", () -> FakeCloudinary.API_KEY);
        registry.add(prefix + "api-secret", () -> FakeCloudinary.API_SECRET);
        registry.add(prefix + "prefix", () -> FakeCloudinary.PREFIX);
        registry.add(prefix + "api-base-url", () -> cloudinary.baseUrl().toString());
        registry.add(prefix + "delivery-base-url", () -> cloudinary.baseUrl().toString());
        registry.add(prefix + "upload-timeout", () -> "PT2S");
        registry.add(prefix + "read-timeout", () -> "PT2S");
    }

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TestTokens tokens;
    @Autowired private StorageService storage;

    private UUID citizen;
    private UUID otherCitizen;
    private UUID operator;

    @AfterAll
    static void stopFake() {
        cloudinary.close();
    }

    @BeforeEach
    void freshAccountAndUsers() {
        cloudinary.reset();
        citizen = user(Role.CITIZEN);
        otherCitizen = user(Role.CITIZEN);
        operator = user(Role.MUNICIPAL_OPERATOR);
    }

    @Test
    void theApplicationStoresInCloudinary() {
        assertThat(storage.getClass().getSimpleName()).isEqualTo("CloudinaryStorage");
    }

    @Test
    void uploadListAndDownloadWorkWithoutAnyUrlOfTheProvider(CapturedOutput output)
            throws Exception {
        UUID incident = incident(citizen);
        byte[] photo = TestImages.jpeg(800, 600);

        MvcResult created =
                mvc.perform(upload(citizen, incident, photo))
                        .andExpect(status().isCreated())
                        .andReturn();
        UUID attachment =
                UUID.fromString(JsonPath.read(created.getResponse().getContentAsString(), "$.id"));
        String key =
                jdbc.queryForObject(
                        "SELECT storage_key FROM attachment WHERE public_id = ?",
                        String.class,
                        attachment);
        assertThat(cloudinary.bytesOf(key)).isEqualTo(photo);

        MvcResult listed =
                mvc.perform(as(citizen, get(API + "/incidents/" + incident + "/attachments")))
                        .andExpect(status().isOk())
                        .andExpect(jsonPath("$[0].id").value(attachment.toString()))
                        .andReturn();
        MvcResult downloaded =
                mvc.perform(as(operator, get(API + "/attachments/" + attachment + "/content")))
                        .andExpect(status().isOk())
                        .andExpect(content().contentType(MediaType.IMAGE_JPEG))
                        .andExpect(content().bytes(photo))
                        .andExpect(
                                header().string(
                                                HttpHeaders.CACHE_CONTROL,
                                                containsString("no-store")))
                        .andReturn();
        mvc.perform(as(citizen, get(API + "/attachments/" + attachment + "/thumbnail")))
                .andExpect(status().isOk())
                .andExpect(content().contentType(MediaType.IMAGE_JPEG));

        for (var result : new MvcResult[] {created, listed, downloaded}) {
            var response = result.getResponse();
            assertThat(cloudinary.appearsIn(response.getHeaderNames().toString())).isFalse();
            for (var name : response.getHeaderNames()) {
                assertThat(cloudinary.appearsIn(String.valueOf(response.getHeader(name))))
                        .isFalse();
            }
        }
        assertThat(cloudinary.appearsIn(created.getResponse().getContentAsString())).isFalse();
        assertThat(cloudinary.appearsIn(listed.getResponse().getContentAsString())).isFalse();
        assertThat(cloudinary.appearsIn(output.getAll())).isFalse();
        assertThat(output.getAll()).doesNotContain(FakeCloudinary.API_SECRET);
    }

    @Test
    void aUserWhoMayNotSeeThePhotoCannotGetItAndTheProviderIsNotAsked() throws Exception {
        UUID incident = incident(citizen);
        MvcResult created =
                mvc.perform(upload(citizen, incident, TestImages.jpeg(64, 64)))
                        .andExpect(status().isCreated())
                        .andReturn();
        UUID attachment =
                UUID.fromString(JsonPath.read(created.getResponse().getContentAsString(), "$.id"));
        cloudinary.clearRequests();

        mvc.perform(as(otherCitizen, get(API + "/attachments/" + attachment + "/content")))
                .andExpect(status().isNotFound());
        mvc.perform(as(otherCitizen, get(API + "/attachments/" + attachment + "/thumbnail")))
                .andExpect(status().isNotFound());
        mvc.perform(get(API + "/attachments/" + attachment + "/content"))
                .andExpect(status().isUnauthorized());

        assertThat(cloudinary.requests()).isEmpty();
    }

    @Test
    void withTheProviderDownTheReportIsCreatedAndTheUploadFailsWithAMessage(CapturedOutput output)
            throws Exception {
        cloudinary.failNext(
                Failure.status(503), Failure.status(503), Failure.status(503), Failure.status(503));

        MvcResult reported =
                mvc.perform(
                                as(
                                        citizen,
                                        post(API + "/incidents")
                                                .contentType(MediaType.APPLICATION_JSON)
                                                .content(
                                                        """
                                                        {"title": "Broken streetlight",
                                                         "description": "The lamp is off since Monday.",
                                                         "location": {"latitude": 36.7213,
                                                          "longitude": -4.4214, "accuracy": 10}}
                                                        """)))
                        .andExpect(status().isCreated())
                        .andReturn();
        UUID incident =
                UUID.fromString(JsonPath.read(reported.getResponse().getContentAsString(), "$.id"));

        mvc.perform(upload(citizen, incident, TestImages.jpeg(64, 64)))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("STORAGE_UNAVAILABLE"))
                .andExpect(jsonPath("$.detail").isNotEmpty());

        Integer rows =
                jdbc.queryForObject(
                        "SELECT count(*) FROM attachment WHERE incident_id ="
                                + " (SELECT id FROM incident WHERE public_id = ?)",
                        Integer.class,
                        incident);
        assertThat(rows).isZero();
        // One call: the backend never retries an upload (ADR-0027).
        assertThat(cloudinary.paths())
                .filteredOn(path -> path.contains("/image/upload"))
                .hasSize(1);
        assertThat(cloudinary.appearsIn(output.getAll())).isFalse();
    }

    private MockMultipartHttpServletRequestBuilder upload(
            UUID caller, UUID incident, byte[] bytes) {
        var file = new MockMultipartFile("file", "street-light.jpg", "image/jpeg", bytes);
        return as(caller, multipart(API + "/incidents/" + incident + "/attachments").file(file));
    }

    private <B extends AbstractMockHttpServletRequestBuilder<B>> B as(UUID caller, B request) {
        return request.header(HttpHeaders.AUTHORIZATION, tokens.bearer(caller, roleOf(caller)));
    }

    private UUID user(Role role) {
        return jdbc.queryForObject(
                "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?,"
                        + " '{bcrypt}not-used', ?) RETURNING public_id",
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

    private UUID incident(UUID reporter) {
        UUID incident =
                jdbc.queryForObject(
                        "INSERT INTO incident (reporter_id, title, description, status,"
                                + " reported_at, updated_at) VALUES"
                                + " ((SELECT id FROM users WHERE public_id = ?), 'Broken"
                                + " streetlight', 'The lamp is off.', 'REPORTED', ?, ?)"
                                + " RETURNING public_id",
                        UUID.class,
                        reporter,
                        Timestamp.from(MONDAY),
                        Timestamp.from(MONDAY));
        jdbc.update(
                "INSERT INTO location (incident_id, coordinates) VALUES"
                        + " ((SELECT id FROM incident WHERE public_id = ?),"
                        + " ST_SetSRID(ST_MakePoint(-4.4214, 36.7213), 4326)::geography)",
                incident);
        return incident;
    }

    private static FakeCloudinary startFake() {
        try {
            return FakeCloudinary.start();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
