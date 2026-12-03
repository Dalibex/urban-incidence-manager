package es.uma.urbanpulse.incidents;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;

import com.zaxxer.hikari.HikariDataSource;
import es.uma.urbanpulse.TestReports;
import es.uma.urbanpulse.TestcontainersConfiguration;
import es.uma.urbanpulse.UrbanpulseApplication;
import es.uma.urbanpulse.incidents.service.ThumbnailBackfill;
import es.uma.urbanpulse.shared.storage.StorageService;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.config.TaskManagementConfigUtils;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

/**
 * Acceptance tests of #425 for the one-off process that generates the missing thumbnails (#423): T7
 * and T18. T7 runs it through its interface, the {@code generate-thumbnails} profile, as a separate
 * application against the same database and storage folder, as {@code docker compose run} does. T18
 * calls its service from this context, where the storage is a spy, to make two runs meet on one
 * photo.
 *
 * <p>This class does not run in a transaction: the process commits each thumbnail on its own. The
 * rows of each test are deleted after it.
 */
@SpringBootTest
@Import(TestcontainersConfiguration.class)
class ThumbnailBackfillIT {

    private static final String PROFILE = "generate-thumbnails";
    private static final Instant MONDAY = Instant.parse("2026-11-02T09:00:00Z");

    @TempDir static Path storageFolder;

    @DynamicPropertySource
    static void storeFilesInATemporaryFolder(DynamicPropertyRegistry registry) {
        registry.add("urbanpulse.storage.base-path", () -> storageFolder.toString());
    }

    @Autowired private JdbcTemplate jdbc;
    @Autowired private DataSource dataSource;
    @Autowired private ThumbnailBackfill backfill;
    @MockitoSpyBean private StorageService storage;

    private Long citizen;
    private Long incident;

    @BeforeEach
    void createCitizenAndIncident() {
        citizen =
                jdbc.queryForObject(
                        "INSERT INTO users (name, email, password_hash, role)"
                                + " VALUES ('Test', ?, '{bcrypt}not-used', 'CITIZEN') RETURNING id",
                        Long.class,
                        "citizen-" + UUID.randomUUID() + "@example.com");
        incident =
                jdbc.queryForObject(
                        "INSERT INTO incident (reporter_id, title, description, status, reported_at,"
                                + " updated_at) VALUES (?, 'Broken streetlight', 'The lamp is off.',"
                                + " 'REPORTED', ?, ?) RETURNING id",
                        Long.class,
                        citizen,
                        Timestamp.from(MONDAY),
                        Timestamp.from(MONDAY));
    }

    @AfterEach
    void deleteTheRowsOfTheTest() {
        jdbc.update("DELETE FROM attachment WHERE incident_id = ?", incident);
        TestReports.deleteOfIncidents(jdbc, "id = ?", incident);
        jdbc.update("DELETE FROM incident WHERE id = ?", incident);
        jdbc.update("DELETE FROM users WHERE id = ?", citizen);
    }

    // T7
    @Test
    void generatesTheMissingThumbnailsAndASecondRunChangesNothing() {
        List<Long> without = new ArrayList<>();
        for (int i = 0; i < 3; i++) {
            without.add(photo("image/jpeg", TestImages.jpeg(800 + i, 600), null));
        }
        String ownThumbnail = storage.put(TestImages.jpeg(256, 192));
        Long with = photo("image/jpeg", TestImages.jpeg(1024, 768), ownThumbnail);
        Long webp = photo("image/webp", TestImages.webp(), null);

        runTheProcess();

        for (Long id : without) {
            String key = thumbnailKeyOf(id);
            assertThat(key).as("the thumbnail of %s", id).isNotNull();
            var image = TestImages.read(storage.get(key));
            assertThat(Math.max(image.getWidth(), image.getHeight())).isEqualTo(256);
        }
        assertThat(thumbnailKeyOf(with)).isEqualTo(ownThumbnail);
        assertThat(thumbnailKeyOf(webp)).isNull();

        var keys = thumbnailKeys();
        long files = files();
        runTheProcess();

        assertThat(thumbnailKeys()).isEqualTo(keys);
        assertThat(files()).as("no file is stored twice").isEqualTo(files);
    }

    // T18: another run sets the thumbnail while this one stores its own. The first key is kept and
    // the one stored second is removed, so no file is left without a row.
    @Test
    void theRunThatComesSecondRemovesItsThumbnail() {
        Long id = photo("image/jpeg", TestImages.jpeg(800, 600), null);
        String firstRunsKey = storage.put(TestImages.jpeg(256, 192));
        List<String> storedBySecondRun = new ArrayList<>();
        doAnswer(
                        invocation -> {
                            jdbc.update(
                                    "UPDATE attachment SET thumbnail_storage_key = ? WHERE id = ?",
                                    firstRunsKey,
                                    id);
                            String key = (String) invocation.callRealMethod();
                            storedBySecondRun.add(key);
                            return key;
                        })
                .when(storage)
                .put(any(byte[].class));

        var result = backfill.run();

        assertThat(result.generated()).isZero();
        assertThat(result.skipped()).isEqualTo(1);
        assertThat(thumbnailKeyOf(id)).isEqualTo(firstRunsKey);
        assertThat(storedBySecondRun).hasSize(1);
        assertThat(storage.exists(storedBySecondRun.getFirst())).isFalse();
    }

    // The photo already has its thumbnail, so a file of the second run that cannot be removed is
    // not a failure: the process must not end with an error for it.
    @Test
    void aFileTheSecondRunCannotRemoveIsNotAFailure() {
        Long id = photo("image/jpeg", TestImages.jpeg(800, 600), null);
        String firstRunsKey = storage.put(TestImages.jpeg(256, 192));
        doAnswer(
                        invocation -> {
                            jdbc.update(
                                    "UPDATE attachment SET thumbnail_storage_key = ? WHERE id = ?",
                                    firstRunsKey,
                                    id);
                            return invocation.callRealMethod();
                        })
                .when(storage)
                .put(any(byte[].class));
        doThrow(new UncheckedIOException(new IOException("disk error")))
                .when(storage)
                .delete(any(String.class));

        var result = backfill.run();

        assertThat(result.failed()).isZero();
        assertThat(result.skipped()).isEqualTo(1);
        assertThat(thumbnailKeyOf(id)).isEqualTo(firstRunsKey);
    }

    // T18: two runs at the same time over more photos than a batch.
    @Test
    void twoRunsAtTheSameTimeLeaveOneThumbnailPerPhoto() throws Exception {
        int photos = 120;
        long filesBefore = files();
        byte[] image = TestImages.jpeg(320, 240);
        for (int i = 0; i < photos; i++) {
            photo("image/jpeg", image, null);
        }

        try (var threads = Executors.newFixedThreadPool(2)) {
            Callable<ThumbnailBackfill.Result> run = backfill::run;
            List<Future<ThumbnailBackfill.Result>> runs = threads.invokeAll(List.of(run, run));
            int generated = 0;
            for (var finished : runs) {
                var result = finished.get(60, TimeUnit.SECONDS);
                assertThat(result.failed()).isZero();
                generated += result.generated();
            }
            assertThat(generated).isEqualTo(photos);
        }

        var keys = thumbnailKeys();
        assertThat(keys).hasSize(photos).doesNotContainNull().doesNotHaveDuplicates();
        assertThat(files() - filesBefore)
                .as("one photo and one thumbnail each, and no file without a row")
                .isEqualTo(2L * photos);
    }

    /** A row whose file is in the storage, as a photo uploaded before #423 or since. */
    private Long photo(String fileType, byte[] content, String thumbnailKey) {
        String key = storage.put(content);
        return jdbc.queryForObject(
                "INSERT INTO attachment (incident_id, uploader_id, file_name, file_type, file_size,"
                        + " storage_key, thumbnail_storage_key, content_hash, uploaded_at)"
                        + " VALUES (?, ?, 'IMG_0001.jpg', ?, ?, ?, ?, ?, now()) RETURNING id",
                Long.class,
                incident,
                citizen,
                fileType,
                content.length,
                key,
                thumbnailKey,
                (UUID.randomUUID().toString() + UUID.randomUUID()).replace("-", ""));
    }

    private String thumbnailKeyOf(Long attachment) {
        return jdbc.queryForObject(
                "SELECT thumbnail_storage_key FROM attachment WHERE id = ?",
                String.class,
                attachment);
    }

    private List<String> thumbnailKeys() {
        return jdbc.queryForList(
                "SELECT thumbnail_storage_key FROM attachment WHERE incident_id = ?"
                        + " AND file_type <> 'image/webp' ORDER BY id",
                String.class,
                incident);
    }

    private static long files() {
        try (var listed = Files.list(storageFolder)) {
            return listed.count();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** Runs the one-off process as a separate application, as {@code docker compose run} does. */
    private void runTheProcess() {
        var database = (HikariDataSource) dataSource;
        var args =
                List.of(
                        "--spring.profiles.include=" + PROFILE,
                        "--spring.datasource.url=" + database.getJdbcUrl(),
                        "--spring.datasource.username=" + database.getUsername(),
                        "--spring.datasource.password=" + database.getPassword(),
                        "--spring.docker.compose.enabled=false",
                        "--urbanpulse.storage.base-path=" + storageFolder,
                        "--server.port=0");
        try (var process =
                new SpringApplicationBuilder(UrbanpulseApplication.class)
                        .run(args.toArray(String[]::new))) {
            assertThat(process.getEnvironment().getActiveProfiles()).contains(PROFILE);
            // It runs next to the backend, so it must not run the backend's jobs a second time.
            assertThat(
                            process.containsBean(
                                    TaskManagementConfigUtils
                                            .SCHEDULED_ANNOTATION_PROCESSOR_BEAN_NAME))
                    .isFalse();
        }
    }
}
