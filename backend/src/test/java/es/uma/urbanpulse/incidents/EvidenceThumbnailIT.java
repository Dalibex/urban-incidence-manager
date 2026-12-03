package es.uma.urbanpulse.incidents;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doCallRealMethod;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import es.uma.urbanpulse.ApiContract;
import es.uma.urbanpulse.TestReports;
import es.uma.urbanpulse.TestcontainersConfiguration;
import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.shared.security.TestTokens;
import es.uma.urbanpulse.shared.storage.StorageException;
import es.uma.urbanpulse.shared.storage.StorageService;
import java.nio.file.Path;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.AbstractMockHttpServletRequestBuilder;
import org.springframework.transaction.annotation.Transactional;

/**
 * Acceptance tests of #425 for the small version of each photo (#423): the thumbnail generated on
 * upload and {@code getAttachmentThumbnail}. They cover T1, T3, T5, T8 to T15 and T17; T6 is the
 * contract, checked on every response by {@link ApiContract}. The resizing itself is in {@code
 * PhotoThumbnailTest}; T16 and the race of T17 are in {@code EvidenceConcurrentUploadIT}, and T7
 * and T18 in {@code ThumbnailBackfillIT}.
 *
 * <p>Users and incidents are inserted with SQL, every check of behaviour goes through HTTP and the
 * stored rows are read back with SQL. The images are generated in the test. The files go to a
 * temporary folder, and the {@link StorageService} is a spy, so a test can make it fail (T15).
 *
 * <p>Each test runs in a transaction that is rolled back, so the tests never see each other's data.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestTokens.class, ApiContract.EveryResponse.class})
@Transactional
class EvidenceThumbnailIT {

    private static final String API = "/api/v1";
    private static final Instant MONDAY = Instant.parse("2026-11-02T09:00:00Z");

    private static final byte[] PHOTO = TestImages.jpeg(1920, 1440);

    @TempDir static Path storageFolder;

    @DynamicPropertySource
    static void storeFilesInATemporaryFolder(DynamicPropertyRegistry registry) {
        registry.add("urbanpulse.storage.base-path", () -> storageFolder.toString());
    }

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TestTokens tokens;
    @MockitoSpyBean private StorageService storage;

    private UUID citizen;
    private UUID otherCitizen;
    private UUID operator;
    private UUID analyst;
    private UUID incident;

    @BeforeEach
    void createUsersAndAReportedIncident() {
        citizen = user(Role.CITIZEN);
        otherCitizen = user(Role.CITIZEN);
        operator = user(Role.MUNICIPAL_OPERATOR);
        analyst = user(Role.ANALYST);
        incident = incident(citizen);
    }

    // T1
    @Test
    void aJpegGetsAThumbnailOf256StoredApartFromThePhoto() throws Exception {
        UUID id = idOf(upload(citizen, PHOTO));

        var keys = keysOf(id);
        assertThat(keys.get("thumbnail_storage_key")).isNotNull();
        assertThat(keys.get("thumbnail_storage_key")).isNotEqualTo(keys.get("storage_key"));
        assertThat(storage.exists((String) keys.get("thumbnail_storage_key"))).isTrue();

        var image = TestImages.read(thumbnailOf(citizen, id, MediaType.IMAGE_JPEG));
        assertThat(image.getWidth()).isEqualTo(256);
        assertThat(image.getHeight()).isEqualTo(192);
    }

    // T3
    @Test
    void aTransparentPngGetsAJpegThumbnail() throws Exception {
        UUID id = idOf(upload(citizen, TestImages.transparentPng(800, 400)));

        var image = TestImages.read(thumbnailOf(citizen, id, MediaType.IMAGE_JPEG));
        assertThat(image.getWidth()).isEqualTo(256);
        assertThat(image.getColorModel().hasAlpha()).isFalse();
    }

    // T5
    @Test
    void aWebpHasNoThumbnailAndAnswersThePhoto() throws Exception {
        byte[] webp = TestImages.webp();
        UUID id = idOf(upload(citizen, webp));

        assertThat(keysOf(id).get("thumbnail_storage_key")).isNull();
        assertThat(thumbnailOf(citizen, id, MediaType.parseMediaType("image/webp")))
                .isEqualTo(webp);
    }

    // T5: a photo uploaded before the thumbnails, not processed yet.
    @Test
    void aPhotoFromBeforeTheThumbnailsAnswersThePhoto() throws Exception {
        UUID id = photoWithoutThumbnail(citizen, PHOTO);

        assertThat(thumbnailOf(citizen, id, MediaType.IMAGE_JPEG)).isEqualTo(PHOTO);
    }

    // T8: the thumbnail reveals nothing the photo does not, and no cache keeps it.
    @Test
    void theThumbnailHasTheSameHeadersAsThePhoto() throws Exception {
        UUID id = idOf(upload(citizen, PHOTO));

        var photo = response(as(citizen, get(API + "/attachments/" + id + "/content")));
        var thumbnail = response(as(citizen, get(API + "/attachments/" + id + "/thumbnail")));

        assertThat(thumbnail.getHeader(HttpHeaders.CACHE_CONTROL)).contains("no-store");
        for (String name :
                List.of(
                        HttpHeaders.CACHE_CONTROL,
                        HttpHeaders.PRAGMA,
                        HttpHeaders.EXPIRES,
                        "X-Content-Type-Options",
                        "X-Frame-Options",
                        "Content-Security-Policy",
                        "Referrer-Policy")) {
            assertThat(thumbnail.getHeaderValues(name))
                    .as(name)
                    .isEqualTo(photo.getHeaderValues(name));
        }
    }

    // T9
    @Test
    void withoutATokenItIsUnauthorized() throws Exception {
        UUID id = idOf(upload(citizen, PHOTO));

        mvc.perform(get(API + "/attachments/" + id + "/thumbnail"))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string(HttpHeaders.WWW_AUTHENTICATE, "Bearer"));
    }

    // T10
    @Test
    void theAnalystIsForbidden() throws Exception {
        UUID id = idOf(upload(citizen, PHOTO));

        mvc.perform(as(analyst, get(API + "/attachments/" + id + "/thumbnail")))
                .andExpect(status().isForbidden());
    }

    // T11
    @Test
    void anotherCitizenGetsNotFound() throws Exception {
        UUID id = idOf(upload(citizen, PHOTO));

        expectNotFound(
                mvc.perform(as(otherCitizen, get(API + "/attachments/" + id + "/thumbnail"))));
    }

    // T12 (#284): the reporter never gets the thumbnail of a staff photo of their own incident.
    @Test
    void theReporterGetsNotFoundForTheThumbnailOfAStaffPhoto() throws Exception {
        UUID id = idOf(upload(operator, PHOTO));

        expectNotFound(mvc.perform(as(citizen, get(API + "/attachments/" + id + "/thumbnail"))));
        thumbnailOf(operator, id, MediaType.IMAGE_JPEG);
    }

    @ParameterizedTest
    @EnumSource(
            value = Role.class,
            names = {"MUNICIPAL_OPERATOR", "ADMINISTRATOR"})
    void staffGetTheThumbnailOfTheReportersPhoto(Role role) throws Exception {
        UUID id = idOf(upload(citizen, PHOTO));

        thumbnailOf(user(role), id, MediaType.IMAGE_JPEG);
    }

    // T13
    @Test
    void anUnknownIdIsNotFoundAndAMalformedOneIsABadRequest() throws Exception {
        expectNotFound(
                mvc.perform(
                        as(
                                operator,
                                get(API + "/attachments/" + UUID.randomUUID() + "/thumbnail"))));
        mvc.perform(as(operator, get(API + "/attachments/not-an-id/thumbnail")))
                .andExpect(status().isBadRequest());
    }

    // T14, changed by #344: an image that declares more than 25 megapixels is no longer saved
    // without a thumbnail; the pixel limit of ADR-0027 refuses it before anything is stored.
    @Test
    void anImageThatDeclaresTooManyPixelsIsRefusedBeforeAnythingIsStored() throws Exception {
        upload(citizen, TestImages.pngDeclaring(50_000, 50_000))
                .andExpect(status().isUnprocessableContent());

        verify(storage, never()).put(any(byte[].class));
    }

    // T15
    @Test
    void aStorageFailureForTheThumbnailKeepsThePhotoWithoutOne() throws Exception {
        doCallRealMethod()
                .doThrow(new StorageException("The disk is full"))
                .when(storage)
                .put(any(byte[].class));

        UUID id = idOf(upload(citizen, PHOTO));

        var keys = keysOf(id);
        assertThat(keys.get("thumbnail_storage_key")).isNull();
        assertThat(storage.exists((String) keys.get("storage_key"))).isTrue();
        assertThat(thumbnailOf(citizen, id, MediaType.IMAGE_JPEG)).isEqualTo(PHOTO);
    }

    // T17
    @Test
    void aRetriedUploadKeepsOnePhotoAndOneThumbnail() throws Exception {
        UUID id = idOf(upload(citizen, PHOTO));

        upload(citizen, PHOTO).andExpect(status().isOk());

        verify(storage, times(2)).put(any(byte[].class));
        Integer rows =
                jdbc.queryForObject(
                        "SELECT count(*) FROM attachment WHERE incident_id = (SELECT id FROM incident WHERE public_id = ?)",
                        Integer.class,
                        incident);
        assertThat(rows).isOne();
        assertThat(keysOf(id).get("thumbnail_storage_key")).isNotNull();
    }

    private byte[] thumbnailOf(UUID caller, UUID attachment, MediaType expectedType)
            throws Exception {
        return mvc.perform(as(caller, get(API + "/attachments/" + attachment + "/thumbnail")))
                .andExpect(status().isOk())
                .andExpect(content().contentType(expectedType))
                .andReturn()
                .getResponse()
                .getContentAsByteArray();
    }

    private MockHttpServletResponse response(AbstractMockHttpServletRequestBuilder<?> request)
            throws Exception {
        return mvc.perform(request).andExpect(status().isOk()).andReturn().getResponse();
    }

    private Map<String, Object> keysOf(UUID attachment) {
        return jdbc.queryForMap(
                "SELECT storage_key, thumbnail_storage_key FROM attachment WHERE public_id = ?",
                attachment);
    }

    private ResultActions upload(UUID caller, byte[] bytes) throws Exception {
        var file = new MockMultipartFile("file", "street-light.jpg", "image/jpeg", bytes);
        return mvc.perform(
                as(caller, multipart(API + "/incidents/" + incident + "/attachments").file(file)));
    }

    private static UUID idOf(ResultActions created) throws Exception {
        String body =
                created.andExpect(status().isCreated())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        return UUID.fromString(JsonPath.read(body, "$.id"));
    }

    private static void expectNotFound(ResultActions result) throws Exception {
        result.andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
    }

    private <B extends AbstractMockHttpServletRequestBuilder<B>> B as(UUID caller, B request) {
        return request.header(HttpHeaders.AUTHORIZATION, tokens.bearer(caller, roleOf(caller)));
    }

    /** A row whose file is in the storage and that has no thumbnail, as before #423. */
    private UUID photoWithoutThumbnail(UUID uploader, byte[] bytes) {
        String key = storage.put(bytes);
        return jdbc.queryForObject(
                "INSERT INTO attachment (incident_id, uploader_id, file_name, file_type, file_size,"
                        + " storage_key, content_hash, uploaded_at)"
                        + " VALUES ((SELECT id FROM incident WHERE public_id = ?), (SELECT id FROM users WHERE public_id = ?),"
                        + " 'IMG_0001.jpg', 'image/jpeg', ?, ?, ?, now()) RETURNING public_id",
                UUID.class,
                incident,
                uploader,
                bytes.length,
                key,
                (UUID.randomUUID().toString() + UUID.randomUUID()).replace("-", ""));
    }

    private UUID user(Role role) {
        return jdbc.queryForObject(
                "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, '{bcrypt}not-used', ?)"
                        + " RETURNING public_id",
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
        UUID created =
                jdbc.queryForObject(
                        "INSERT INTO incident (reporter_id, title, description, status,"
                                + " reported_at, updated_at)"
                                + " VALUES ((SELECT id FROM users WHERE public_id = ?), 'Broken streetlight', 'The lamp is off.', 'REPORTED',"
                                + " ?, ?) RETURNING public_id",
                        UUID.class,
                        reporter,
                        Timestamp.from(MONDAY),
                        Timestamp.from(MONDAY));
        jdbc.update(
                "INSERT INTO location (incident_id, coordinates) VALUES"
                        + " ((SELECT id FROM incident WHERE public_id = ?), ST_SetSRID(ST_MakePoint(-4.4214, 36.7213), 4326)::geography)",
                created);
        TestReports.openTheIncidentsWithoutOne(jdbc);
        return created;
    }
}
