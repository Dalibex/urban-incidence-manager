package es.uma.urbanpulse.incidents;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import es.uma.urbanpulse.ApiContract;
import es.uma.urbanpulse.TestcontainersConfiguration;
import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.shared.security.TestTokens;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.AbstractMockHttpServletRequestBuilder;
import org.springframework.transaction.annotation.Transactional;

/**
 * The citizen's reports of ADR-0029 ({@code createReport}, {@code listReports}, {@code getReport},
 * {@code listReportStatusChanges}, {@code listReportAttachments}, {@code createReportAttachment}):
 * the third acceptance criterion of #336, a citizen only reads their own reports, and the old
 * citizen operations under {@code /incidents} keep working for one release. The merge and what it
 * changes for each person are in {@link IncidentMergeApiIT}.
 *
 * <p>Each test runs in a transaction that is rolled back, and every response is checked against the
 * contract.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestTokens.class, ApiContract.EveryResponse.class})
@Transactional
class ReportApiIT {

    private static final String API = "/api/v1";
    private static final byte[] JPEG =
            withHeader(
                    new byte[] {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xE0},
                    "a broken street light".getBytes(StandardCharsets.US_ASCII));

    @TempDir static Path storageFolder;

    @DynamicPropertySource
    static void storeFilesInATemporaryFolder(DynamicPropertyRegistry registry) {
        registry.add("urbanpulse.storage.base-path", () -> storageFolder.toString());
    }

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TestTokens tokens;
    @PersistenceContext private EntityManager entityManager;

    private UUID citizen;
    private UUID otherCitizen;
    private UUID operator;
    private UUID category;

    @BeforeEach
    void createUsers() {
        citizen = user(Role.CITIZEN);
        otherCitizen = user(Role.CITIZEN);
        operator = user(Role.MUNICIPAL_OPERATOR);
        category =
                jdbc.queryForObject(
                        "INSERT INTO category (name) VALUES (?) RETURNING public_id",
                        UUID.class,
                        "Lighting " + UUID.randomUUID());
    }

    // T1 of #340: a report opens its own incident, in one transaction, with its first history
    // entry.
    @Test
    void aReportOpensItsOwnIncident() throws Exception {
        String created =
                perform(
                                post(API + "/reports")
                                        .contentType(MediaType.APPLICATION_JSON)
                                        .content(
                                                """
                                                {"title": "Street light off",
                                                 "description": "Off since Monday.",
                                                 "categoryId": "%s",
                                                 "location": {"latitude": 36.7213,
                                                              "longitude": -4.4214,
                                                              "accuracy": 12.5}}
                                                """
                                                        .formatted(category)),
                                citizen)
                        .andExpect(status().isCreated())
                        .andExpect(jsonPath("$.title").value("Street light off"))
                        .andExpect(jsonPath("$.category.id").value(category.toString()))
                        .andExpect(jsonPath("$.location.latitude").value(36.7213))
                        .andExpect(jsonPath("$.location.longitude").value(-4.4214))
                        .andExpect(jsonPath("$.location.accuracy").value(12.5))
                        .andExpect(jsonPath("$.incident.status").value("REPORTED"))
                        .andExpect(jsonPath("$.incident.category.id").value(category.toString()))
                        .andExpect(jsonPath("$.incident.closedAt").isEmpty())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        UUID report = UUID.fromString(JsonPath.read(created, "$.id"));

        var row =
                jdbc.queryForMap(
                        "SELECT r.incident_id = r.origin_incident_id AS own,"
                                + " i.status, i.reporter_id = r.reporter_id AS same_reporter,"
                                + " (SELECT count(*) FROM status_change s WHERE s.incident_id = i.id)"
                                + " AS history FROM report r JOIN incident i ON i.id = r.incident_id"
                                + " WHERE r.public_id = ?",
                        report);
        assertThat(row)
                .containsEntry("own", true)
                .containsEntry("status", "REPORTED")
                .containsEntry("same_reporter", true)
                .containsEntry("history", 1L);
        perform(get(API + "/reports/" + report), citizen)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(report.toString()));
    }

    @Test
    void theLocationOfANewReportPointsToIt() throws Exception {
        var response = report(citizen, "Street light off").andReturn().getResponse();

        String id = JsonPath.read(response.getContentAsString(), "$.id");
        assertThat(response.getHeader(HttpHeaders.LOCATION)).endsWith(API + "/reports/" + id);
    }

    // Invalid data is 422, as for the old operation, and creates nothing.
    @Test
    void anInvalidReportIsUnprocessable() throws Exception {
        perform(
                        post(API + "/reports")
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("{\"title\": \" \", \"description\": \"x\"}"),
                        citizen)
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));
        assertThat(reportsOf(citizen)).isZero();
    }

    // #336 criterion 3: a citizen lists only their own reports, newest first, paginated.
    @Test
    void aCitizenListsOnlyTheirOwnReportsNewestFirst() throws Exception {
        UUID first = id(report(citizen, "First"));
        UUID second = id(report(citizen, "Second"));
        id(report(otherCitizen, "Somebody else's"));

        perform(get(API + "/reports"), citizen)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.page.totalElements").value(2))
                .andExpect(
                        jsonPath("$.content[*].id", contains(second.toString(), first.toString())));
        perform(get(API + "/reports").param("page", "1").param("size", "1"), citizen)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content[*].id", contains(first.toString())));
        perform(get(API + "/reports").param("sort", "reportedAt,asc"), citizen)
                .andExpect(status().isBadRequest());
    }

    // #339: the citizen pages their open and closed reports apart, by the status of the incident
    // each one belongs to now; a report merged into an open incident is open.
    @Test
    void aCitizenListsTheirReportsByTheStatusOfTheirIncidentNow() throws Exception {
        UUID closed = id(report(citizen, "Closed"));
        UUID merged = id(report(citizen, "Merged"));
        UUID open = id(report(citizen, "Open"));
        UUID other = id(report(otherCitizen, "Somebody else's"));
        jdbc.update(
                "UPDATE incident SET status = 'CLOSED', closed_at = now()"
                        + " WHERE id = (SELECT incident_id FROM report WHERE public_id = ?)",
                closed);
        jdbc.update(
                "UPDATE incident SET status = 'IN_PROGRESS'"
                        + " WHERE id = (SELECT incident_id FROM report WHERE public_id = ?)",
                other);
        // As a merge leaves it: the report follows the open incident of the other report.
        jdbc.update(
                "UPDATE report SET incident_id ="
                        + " (SELECT incident_id FROM report WHERE public_id = ?) WHERE public_id = ?",
                other,
                merged);

        perform(
                        get(API + "/reports")
                                .param("status", "REPORTED")
                                .param("status", "IN_PROGRESS"),
                        citizen)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.page.totalElements").value(2))
                .andExpect(
                        jsonPath("$.content[*].id", contains(open.toString(), merged.toString())));
        perform(get(API + "/reports").param("status", "CLOSED").param("size", "1"), citizen)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.page.totalElements").value(1))
                .andExpect(jsonPath("$.content[*].id", contains(closed.toString())));
        perform(get(API + "/reports").param("status", "RESOLVED"), citizen)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.page.totalElements").value(0));
        perform(get(API + "/reports").param("status", "DONE"), citizen)
                .andExpect(status().isBadRequest());
        perform(get(API + "/reports").param("status", ""), citizen)
                .andExpect(status().isBadRequest());
    }

    // #339: a report carries the id of its first photo, so a list needs no request per row for its
    // thumbnail; a report without photos has none.
    @Test
    void eachReportCarriesItsFirstPhotoForTheThumbnail() throws Exception {
        UUID withPhotos = id(report(citizen, "With photos"));
        UUID withoutPhotos = id(report(citizen, "Without photos"));
        String first = photoOf(withPhotos, photo());
        photoOf(
                withPhotos,
                new MockMultipartFile(
                        "file",
                        "other.jpg",
                        MediaType.IMAGE_JPEG_VALUE,
                        withHeader(JPEG, new byte[] {1, 2, 3})));

        perform(get(API + "/reports"), citizen)
                .andExpect(status().isOk())
                .andExpect(
                        jsonPath(
                                "$.content[*].id",
                                contains(withoutPhotos.toString(), withPhotos.toString())))
                .andExpect(jsonPath("$.content[0].thumbnailAttachmentId").isEmpty())
                .andExpect(jsonPath("$.content[1].thumbnailAttachmentId").value(first));
        perform(get(API + "/reports/" + withPhotos), citizen)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.thumbnailAttachmentId").value(first));
    }

    // #339: the report shows the place of the position its citizen sent, with why a value is
    // missing, so the app can wait for an address that is being looked up (#436).
    @Test
    void aReportShowsThePlaceOfItsOwnPosition() throws Exception {
        UUID report = id(report(citizen, "Street light off"));
        perform(get(API + "/reports/" + report), citizen)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.place.address").isEmpty())
                .andExpect(jsonPath("$.place.addressStatus").value("PENDING"))
                .andExpect(jsonPath("$.place.addressSource").isEmpty());

        setAddressOfTheIncidentOf(report, "Calle Larios, 5, 29005 Málaga");

        perform(get(API + "/reports/" + report), citizen)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.place.address").value("Calle Larios, 5, 29005 Málaga"))
                .andExpect(jsonPath("$.place.addressStatus").value("AVAILABLE"))
                .andExpect(jsonPath("$.place.addressSource.name").value("OpenStreetMap"));
    }

    // ADR-0029, "What each person sees": after a merge the report keeps the place of its own
    // position, never the address, neighbourhood or district of another citizen's position.
    @Test
    void aMergedReportKeepsThePlaceOfItsOwnPosition() throws Exception {
        UUID report = id(report(citizen, "Street light off"));
        setAddressOfTheIncidentOf(report, "Calle Larios, 5, 29005 Málaga");
        UUID other = id(report(otherCitizen, "Lamp post broken"));
        setAddressOfTheIncidentOf(other, "Calle Granada, 12, 29015 Málaga");
        // As a merge leaves it: the report follows the incident of the other report.
        jdbc.update(
                "UPDATE report SET incident_id ="
                        + " (SELECT incident_id FROM report WHERE public_id = ?) WHERE public_id = ?",
                other,
                report);

        String body =
                perform(get(API + "/reports/" + report), citizen)
                        .andExpect(status().isOk())
                        .andExpect(jsonPath("$.title").value("Street light off"))
                        .andExpect(jsonPath("$.location.latitude").value(36.7213))
                        .andExpect(
                                jsonPath("$.place.address").value("Calle Larios, 5, 29005 Málaga"))
                        .andExpect(jsonPath("$.incident.place").doesNotExist())
                        .andExpect(jsonPath("$.incident.title").doesNotExist())
                        .andExpect(jsonPath("$.incident.description").doesNotExist())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        assertThat(body).doesNotContain("Calle Granada");
        perform(get(API + "/reports"), citizen)
                .andExpect(status().isOk())
                .andExpect(
                        jsonPath("$.content[0].place.address")
                                .value("Calle Larios, 5, 29005 Málaga"));
    }

    private void setAddressOfTheIncidentOf(UUID report, String address) {
        jdbc.update(
                "UPDATE location SET address = ?,"
                        + " address_status = 'AVAILABLE', address_source = 'OpenStreetMap',"
                        + " address_resolved_at = now()"
                        + " WHERE incident_id = (SELECT incident_id FROM report WHERE public_id = ?)",
                address,
                report);
    }

    // #336 criterion 3: another citizen's report is a 404, the same as one that does not exist,
    // on every operation.
    @Test
    void anotherCitizensReportIsNotFound() throws Exception {
        UUID report = id(report(citizen, "Street light off"));

        for (UUID unknown : List.of(report, UUID.randomUUID())) {
            perform(get(API + "/reports/" + unknown), otherCitizen)
                    .andExpect(status().isNotFound());
            perform(get(API + "/reports/" + unknown + "/status-changes"), otherCitizen)
                    .andExpect(status().isNotFound());
            perform(get(API + "/reports/" + unknown + "/attachments"), otherCitizen)
                    .andExpect(status().isNotFound());
            perform(
                            multipart(API + "/reports/" + unknown + "/attachments").file(photo()),
                            otherCitizen)
                    .andExpect(status().isNotFound());
        }
        assertThat(
                        jdbc.queryForObject(
                                "SELECT count(*) FROM attachment WHERE uploader_id ="
                                        + " (SELECT id FROM users WHERE public_id = ?)",
                                Integer.class,
                                otherCitizen))
                .isZero();
    }

    // T10: staff do not use /reports; their reads go through the incident (403 from the role
    // rules).
    @Test
    void staffDoNotReadTheCitizensReports() throws Exception {
        UUID report = id(report(citizen, "Street light off"));

        perform(get(API + "/reports/" + report), operator).andExpect(status().isForbidden());
        perform(get(API + "/reports"), operator).andExpect(status().isForbidden());
    }

    // The citizen adds photos to their report while its incident is REPORTED; they are listed
    // with the report and with the incident, as before.
    @Test
    void theCitizenAddsPhotosToTheirReportWhileItIsReported() throws Exception {
        UUID report = id(report(citizen, "Street light off"));

        String photo =
                perform(
                                multipart(API + "/reports/" + report + "/attachments")
                                        .file(photo()),
                                citizen)
                        .andExpect(status().isCreated())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        String photoId = JsonPath.read(photo, "$.id");
        perform(multipart(API + "/reports/" + report + "/attachments").file(photo()), citizen)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(photoId));

        perform(get(API + "/reports/" + report + "/attachments"), citizen)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[*].id", contains(photoId)));
        assertThat(
                        jdbc.queryForObject(
                                "SELECT r.public_id FROM attachment a JOIN report r"
                                        + " ON r.id = a.report_id WHERE a.public_id = ?",
                                UUID.class,
                                UUID.fromString(photoId)))
                .isEqualTo(report);

        jdbc.update(
                "UPDATE incident SET status = 'VALIDATED' WHERE id ="
                        + " (SELECT incident_id FROM report WHERE public_id = ?)",
                report);
        perform(
                        multipart(API + "/reports/" + report + "/attachments")
                                .file(
                                        new MockMultipartFile(
                                                "file",
                                                "other.jpg",
                                                MediaType.IMAGE_JPEG_VALUE,
                                                withHeader(JPEG, new byte[] {1, 2, 3}))),
                        citizen)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("ATTACHMENT_NOT_ALLOWED"));
    }

    // ADR-0029: the old citizen operations keep working for one release, and POST /incidents
    // creates a report too, so the installed app and the new one see the same data.
    @Test
    void theOldOperationsStillWorkAndCreateAReport() throws Exception {
        String created =
                perform(
                                post(API + "/incidents")
                                        .contentType(MediaType.APPLICATION_JSON)
                                        .content(body("Street light off")),
                                citizen)
                        .andExpect(status().isCreated())
                        .andExpect(jsonPath("$.mergedIntoId").isEmpty())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        UUID incident = UUID.fromString(JsonPath.read(created, "$.id"));

        perform(get(API + "/incidents/" + incident), citizen).andExpect(status().isOk());
        perform(get(API + "/incidents"), citizen)
                .andExpect(jsonPath("$.content[*].id", contains(incident.toString())));
        perform(get(API + "/incidents/" + incident), otherCitizen).andExpect(status().isNotFound());
        perform(get(API + "/reports"), citizen)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.page.totalElements").value(1))
                .andExpect(jsonPath("$.content[0].title").value("Street light off"));
    }

    // The key is shared by both operations: a retry through either one finds the same report.
    @Test
    void aRetryWithTheSameKeyFindsTheReportThroughEitherOperation() throws Exception {
        String key = UUID.randomUUID().toString();
        UUID report =
                id(
                        perform(
                                post(API + "/reports")
                                        .header("Idempotency-Key", key)
                                        .contentType(MediaType.APPLICATION_JSON)
                                        .content(body("Street light off")),
                                citizen));

        perform(
                        post(API + "/reports")
                                .header("Idempotency-Key", key)
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(body("Street light off")),
                        citizen)
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").value(report.toString()));
        perform(
                        post(API + "/reports")
                                .header("Idempotency-Key", key)
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(body("Another title")),
                        citizen)
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_KEY_REUSED"));
        perform(
                        post(API + "/incidents")
                                .header("Idempotency-Key", key)
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(body("Street light off")),
                        citizen)
                .andExpect(status().isCreated());
        assertThat(reportsOf(citizen)).isOne();
    }

    private ResultActions report(UUID reporter, String title) throws Exception {
        return perform(
                        post(API + "/reports")
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(body(title)),
                        reporter)
                .andExpect(status().isCreated());
    }

    /** Uploads a photo to a citizen's report and returns its id. */
    private String photoOf(UUID report, MockMultipartFile file) throws Exception {
        String created =
                perform(multipart(API + "/reports/" + report + "/attachments").file(file), citizen)
                        .andExpect(status().isCreated())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        return JsonPath.read(created, "$.id");
    }

    private static UUID id(ResultActions result) throws Exception {
        return UUID.fromString(
                JsonPath.read(result.andReturn().getResponse().getContentAsString(), "$.id"));
    }

    private static String body(String title) {
        return """
                {"title": "%s", "description": "The lamp is off since Monday.",
                 "location": {"latitude": 36.7213, "longitude": -4.4214}}
                """
                .formatted(title);
    }

    private static MockMultipartFile photo() {
        return new MockMultipartFile("file", "photo.jpg", MediaType.IMAGE_JPEG_VALUE, JPEG);
    }

    private static byte[] withHeader(byte[] header, byte[] rest) {
        var bytes = new byte[header.length + rest.length];
        System.arraycopy(header, 0, bytes, 0, header.length);
        System.arraycopy(rest, 0, bytes, header.length, rest.length);
        return bytes;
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

    private int reportsOf(UUID reporter) {
        return jdbc.queryForObject(
                "SELECT count(*) FROM report WHERE reporter_id ="
                        + " (SELECT id FROM users WHERE public_id = ?)",
                Integer.class,
                reporter);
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
