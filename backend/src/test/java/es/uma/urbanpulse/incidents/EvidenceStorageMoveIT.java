package es.uma.urbanpulse.incidents;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.zaxxer.hikari.HikariDataSource;
import es.uma.urbanpulse.TestReports;
import es.uma.urbanpulse.TestcontainersConfiguration;
import es.uma.urbanpulse.UrbanpulseApplication;
import es.uma.urbanpulse.incidents.repository.AttachmentRepository;
import es.uma.urbanpulse.incidents.service.EvidenceCleanup;
import es.uma.urbanpulse.incidents.service.EvidenceCleanup.NotTheDatabaseOfTheStorageException;
import es.uma.urbanpulse.incidents.service.EvidenceCleanup.TooManyUnreferencedFilesException;
import es.uma.urbanpulse.incidents.service.EvidenceCopy;
import es.uma.urbanpulse.shared.storage.FakeCloudinary;
import es.uma.urbanpulse.shared.storage.FakeCloudinary.Failure;
import es.uma.urbanpulse.shared.storage.LocalFsStorage;
import es.uma.urbanpulse.shared.storage.StorageService;
import es.uma.urbanpulse.shared.storage.StoredFile;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * The one-off processes of ADR-0027 (#344): the copy of every photo and thumbnail from the volume
 * to Cloudinary ({@link FakeCloudinary}) under the same key, and the cleanup of the files no row
 * references. The copy keeps every key and SHA-256, a second run copies nothing, a file it cannot
 * copy is named and the rest is copied, and a run cut halfway is finished by the next one.
 *
 * <p>The database is shared with other test classes, so each test checks the rows of its own
 * incident. This class does not run in a transaction: the processes read committed rows. The rows
 * of each test are deleted after it.
 */
@SpringBootTest
@Import(TestcontainersConfiguration.class)
class EvidenceStorageMoveIT {

    private static final Instant NOW = Instant.parse("2026-11-30T10:00:00Z");
    private static final Duration TIMEOUT = Duration.ofSeconds(2);

    private static FakeCloudinary cloudinary;

    @TempDir Path volume;

    @Autowired private JdbcTemplate jdbc;
    @Autowired private DataSource dataSource;
    @Autowired private AttachmentRepository attachments;
    @Autowired private EvidenceCopy copy;

    private LocalFsStorage local;
    private StorageService remote;
    private Long citizen;
    private Long incident;

    @BeforeAll
    static void startFake() throws IOException {
        cloudinary = FakeCloudinary.start();
    }

    @AfterAll
    static void stopFake() {
        cloudinary.close();
    }

    @BeforeEach
    void storagesAndAnIncident() {
        cloudinary.reset();
        local = new LocalFsStorage(volume);
        remote = cloudinary.storage(TIMEOUT, Clock.fixed(NOW, ZoneOffset.UTC));
        citizen =
                jdbc.queryForObject(
                        "INSERT INTO users (name, email, password_hash, role)"
                                + " VALUES ('Test', ?, '{bcrypt}not-used', 'CITIZEN') RETURNING id",
                        Long.class,
                        "citizen-" + UUID.randomUUID() + "@example.com");
        incident =
                jdbc.queryForObject(
                        "INSERT INTO incident (reporter_id, title, description, status,"
                                + " reported_at, updated_at) VALUES (?, 'Broken streetlight',"
                                + " 'The lamp is off.', 'REPORTED', now(), now()) RETURNING id",
                        Long.class,
                        citizen);
    }

    @AfterEach
    void deleteTheRowsOfTheTest() {
        jdbc.update("DELETE FROM attachment WHERE incident_id = ?", incident);
        TestReports.deleteOfIncidents(jdbc, "id = ?", incident);
        jdbc.update("DELETE FROM incident WHERE id = ?", incident);
        jdbc.update("DELETE FROM users WHERE id = ?", citizen);
    }

    @Test
    void copiesEveryPhotoAndThumbnailUnderTheSameKeyAndASecondRunCopiesNothing() {
        byte[] first = TestImages.jpeg(800, 600);
        byte[] second = TestImages.jpeg(640, 480);
        String firstKey = local.put(first);
        String thumbnailKey = local.put(TestImages.jpeg(256, 192));
        String secondKey = local.put(second);
        photo(firstKey, thumbnailKey, first);
        photo(secondKey, null, second);

        var run = copy.run(local, remote);

        assertThat(run.copied()).isEqualTo(3);
        assertThat(problemsOfThisIncident(run)).isEmpty();
        assertThat(cloudinary.bytesOf(firstKey)).isEqualTo(first);
        assertThat(cloudinary.bytesOf(secondKey)).isEqualTo(second);
        assertThat(cloudinary.has(thumbnailKey)).isTrue();
        assertThat(sha256(remote.get(firstKey))).isEqualTo(hashOf(firstKey));
        assertThat(storageKeysOfThisIncident()).containsExactlyInAnyOrder(firstKey, secondKey);

        var again = copy.run(local, remote);

        assertThat(again.copied()).isZero();
        assertThat(again.alreadyThere()).isGreaterThanOrEqualTo(3);
    }

    @Test
    void aFileMissingInTheSourceIsNamedAndTheRestIsCopied() {
        byte[] content = TestImages.jpeg(320, 240);
        String present = local.put(content);
        String missing = UUID.randomUUID().toString();
        photo(present, null, content);
        Long lost = photo(missing, null, TestImages.jpeg(10, 10));

        var run = copy.run(local, remote);

        assertThat(cloudinary.has(present)).isTrue();
        assertThat(run.missing())
                .anySatisfy(
                        problem -> {
                            assertThat(problem.attachmentId()).isEqualTo(lost);
                            assertThat(problem.key()).isEqualTo(missing);
                        });
        assertThat(run.isComplete()).isFalse();

        var again = copy.run(local, remote);

        assertThat(again.copied()).isZero();
        assertThat(again.missing())
                .anySatisfy(problem -> assertThat(problem.key()).isEqualTo(missing));
    }

    @Test
    void aFileTheTargetRefusesIsNamedAndTheNextRunCopiesIt() {
        byte[] refused = TestImages.jpeg(300, 300);
        byte[] accepted = TestImages.jpeg(200, 200);
        String refusedKey = local.put(refused);
        String acceptedKey = local.put(accepted);
        photo(refusedKey, null, refused);
        photo(acceptedKey, null, accepted);
        // The listing of the target, then the first upload is refused.
        cloudinary.failNext(listingThenRefusal());

        var run = copy.run(local, remote);

        assertThat(run.failed()).hasSize(1);
        var notCopied = run.failed().getFirst().key();
        var copiedKey = notCopied.equals(refusedKey) ? acceptedKey : refusedKey;
        assertThat(cloudinary.has(notCopied)).isFalse();
        assertThat(cloudinary.has(copiedKey)).isTrue();

        var again = copy.run(local, remote);

        assertThat(again.copied()).isEqualTo(1);
        assertThat(problemsOfThisIncident(again)).isEmpty();
        assertThat(cloudinary.has(notCopied)).isTrue();
    }

    /**
     * T11 of #345: among valid photos, one the target always refuses and one missing in the source.
     * Both runs name the same two, and the second one copies nothing.
     */
    @Test
    void aFileTheTargetAlwaysRefusesAndAMissingOneAreNamedOnEveryRun() {
        byte[] first = TestImages.jpeg(210, 210);
        byte[] second = TestImages.jpeg(220, 220);
        byte[] refused = TestImages.jpeg(230, 230);
        String firstKey = local.put(first);
        String secondKey = local.put(second);
        String refusedKey = local.put(refused);
        String missingKey = UUID.randomUUID().toString();
        photo(firstKey, null, first);
        photo(secondKey, null, second);
        photo(refusedKey, null, refused);
        photo(missingKey, null, TestImages.jpeg(240, 240));
        cloudinary.refuseEveryUploadOf(refusedKey);

        var run = copy.run(local, remote);

        assertThat(cloudinary.has(firstKey)).isTrue();
        assertThat(cloudinary.has(secondKey)).isTrue();
        assertThat(cloudinary.has(refusedKey)).isFalse();
        assertThat(keysOf(run.failed())).containsExactly(refusedKey);
        assertThat(keysOf(run.missing())).containsExactly(missingKey);

        var again = copy.run(local, remote);

        assertThat(again.copied()).isZero();
        assertThat(keysOf(again.failed())).containsExactly(refusedKey);
        assertThat(keysOf(again.missing())).containsExactly(missingKey);
        assertThat(again.isComplete()).isFalse();
    }

    @Test
    void aCopyWithOtherBytesIsDeletedSoTheNextRunDoesNotCountItAsThere() {
        byte[] content = TestImages.jpeg(250, 250);
        String key = local.put(content);
        photo(key, null, content);
        cloudinary.deliverOtherBytesFor(key);

        var run = copy.run(local, remote);

        assertThat(keysOf(run.failed())).containsExactly(key);
        assertThat(run.failed().getFirst().reason())
                .contains("does not have the SHA-256")
                .contains("deleted from the target");
        assertThat(cloudinary.has(key)).isFalse();

        var again = copy.run(local, remote);

        assertThat(keysOf(again.failed())).containsExactly(key);
        assertThat(again.isComplete()).isFalse();
    }

    @Test
    void aCopiedThumbnailIsReadBackToo() {
        byte[] content = TestImages.jpeg(255, 255);
        String key = local.put(content);
        String thumbnail = local.put(TestImages.jpeg(64, 64));
        photo(key, thumbnail, content);
        cloudinary.deliverOtherBytesFor(thumbnail);

        var run = copy.run(local, remote);

        assertThat(keysOf(run.failed())).containsExactly(thumbnail);
        assertThat(cloudinary.has(thumbnail)).isFalse();
        assertThat(cloudinary.has(key)).isTrue();
    }

    @Test
    void aCopyThatCannotBeReadBackIsDeletedAndNamed() {
        byte[] content = TestImages.jpeg(260, 260);
        String key = local.put(content);
        photo(key, null, content);
        // The listing and the upload pass; both reads of the copy find the provider down.
        cloudinary.failNext(
                Failure.slow(Duration.ofMillis(1)),
                Failure.slow(Duration.ofMillis(1)),
                Failure.status(503),
                Failure.status(503));

        var run = copy.run(local, remote);

        assertThat(keysOf(run.failed())).containsExactly(key);
        assertThat(run.failed().getFirst().reason()).contains("could not be read back");
        assertThat(cloudinary.has(key)).isFalse();
    }

    @Test
    void aRowWhoseKeyNoStorageGeneratesIsNamedAndTheRestIsCopied() {
        byte[] content = TestImages.jpeg(270, 270);
        String key = local.put(content);
        photo(key, null, content);
        photo("perf/" + incident, null, TestImages.jpeg(5, 5));

        var run = copy.run(local, remote);

        assertThat(cloudinary.has(key)).isTrue();
        assertThat(keysOf(run.failed())).containsExactly("perf/" + incident);
    }

    @Test
    void aCopyCutHalfwayIsFinishedByTheNextRun() {
        List<String> keys = new ArrayList<>();
        for (int i = 0; i < 4; i++) {
            byte[] content = TestImages.jpeg(100 + i, 100);
            String key = local.put(content);
            photo(key, null, content);
            keys.add(key);
        }
        // Two of them reach the target before the process dies: as a run that was cut.
        remote.put(keys.get(0), local.get(keys.get(0)));
        remote.put(keys.get(1), local.get(keys.get(1)));

        var run = copy.run(local, remote);

        assertThat(run.copied()).isEqualTo(2);
        assertThat(run.alreadyThere()).isGreaterThanOrEqualTo(2);
        keys.forEach(key -> assertThat(cloudinary.has(key)).as(key).isTrue());
    }

    @Test
    void aSourceFileWithAnotherSha256IsNotCopied() {
        String key = local.put(TestImages.jpeg(50, 50));
        photo(key, null, TestImages.jpeg(60, 60));

        var run = copy.run(local, remote);

        assertThat(run.failed()).anySatisfy(problem -> assertThat(problem.key()).isEqualTo(key));
        assertThat(cloudinary.has(key)).isFalse();
    }

    @Test
    void theProcessCopiesFromTheVolumeToCloudinaryAndEndsWithAnErrorWhileAFileIsMissing() {
        byte[] content = TestImages.jpeg(400, 300);
        String key = local.put(content);
        photo(key, null, content);

        runTheCopyProcess();

        assertThat(cloudinary.bytesOf(key)).isEqualTo(content);

        photo(UUID.randomUUID().toString(), null, TestImages.jpeg(8, 8));

        assertThatThrownBy(this::runTheCopyProcess)
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("were not copied");
    }

    @Test
    void theCleanupListsOnlyOldFilesWithoutARowAndDeletesThemWhenTold() throws IOException {
        byte[] content = TestImages.jpeg(90, 90);
        String referenced = local.put(content);
        String thumbnail = local.put(TestImages.jpeg(20, 20));
        photo(referenced, thumbnail, content);
        String oldOrphan = local.put(TestImages.jpeg(30, 30));
        String youngOrphan = local.put(TestImages.jpeg(40, 40));
        age(referenced, Duration.ofDays(2));
        age(thumbnail, Duration.ofDays(2));
        age(oldOrphan, Duration.ofHours(2));
        age(youngOrphan, Duration.ofMinutes(10));
        var cleanup = new EvidenceCleanup(attachments, Clock.fixed(NOW, ZoneOffset.UTC));

        var listed = cleanup.run(local, false, 100);

        assertThat(listed.unreferenced()).extracting(StoredFile::key).containsExactly(oldOrphan);
        assertThat(listed.deleted()).isZero();
        assertThat(local.exists(oldOrphan)).isTrue();

        var deleted = cleanup.run(local, true, 100);

        assertThat(deleted.deleted()).isEqualTo(1);
        assertThat(local.exists(oldOrphan)).isFalse();
        assertThat(local.exists(youngOrphan)).isTrue();
        assertThat(local.exists(referenced)).isTrue();
        assertThat(local.exists(thumbnail)).isTrue();
    }

    @Test
    void theCleanupDeletesNothingAboveTheMaximumOfARun() throws IOException {
        List<String> orphans = new ArrayList<>();
        for (int i = 0; i < 3; i++) {
            String key = local.put(TestImages.jpeg(10 + i, 10));
            age(key, Duration.ofHours(3));
            orphans.add(key);
        }
        var cleanup = new EvidenceCleanup(attachments, Clock.fixed(NOW, ZoneOffset.UTC));

        assertThatThrownBy(() -> cleanup.run(local, true, 2))
                .isInstanceOf(TooManyUnreferencedFilesException.class);

        orphans.forEach(key -> assertThat(local.exists(key)).isTrue());
    }

    @Test
    void theCleanupFindsTheFilesWithoutARowInCloudinaryToo() {
        byte[] content = TestImages.jpeg(15, 15);
        String referenced = UUID.randomUUID().toString();
        cloudinary.store(referenced, content, NOW.minus(Duration.ofDays(1)));
        photo(referenced, null, content);
        String orphan = UUID.randomUUID().toString();
        cloudinary.store(orphan, TestImages.jpeg(10, 10), NOW.minus(Duration.ofHours(5)));
        var cleanup = new EvidenceCleanup(attachments, Clock.fixed(NOW, ZoneOffset.UTC));

        var run = cleanup.run(remote, true, 10);

        assertThat(run.deleted()).isEqualTo(1);
        assertThat(cloudinary.has(orphan)).isFalse();
        assertThat(cloudinary.has(referenced)).isTrue();
    }

    /**
     * A development database pointed at the account of the demo references none of its photos: the
     * cleanup deletes none of them, even below the maximum of a run.
     */
    @Test
    void theCleanupDeletesNothingWhenTheDatabaseReferencesNoFileOfTheStorage() {
        String first = UUID.randomUUID().toString();
        String second = UUID.randomUUID().toString();
        cloudinary.store(first, TestImages.jpeg(10, 10), NOW.minus(Duration.ofDays(3)));
        cloudinary.store(second, TestImages.jpeg(11, 11), NOW.minus(Duration.ofDays(3)));
        var cleanup = new EvidenceCleanup(attachments, Clock.fixed(NOW, ZoneOffset.UTC));

        assertThat(cleanup.run(remote, false, 100).unreferenced()).hasSize(2);
        assertThatThrownBy(() -> cleanup.run(remote, true, 100))
                .isInstanceOf(NotTheDatabaseOfTheStorageException.class);

        assertThat(cloudinary.has(first)).isTrue();
        assertThat(cloudinary.has(second)).isTrue();
    }

    /**
     * The review of #344: a development database that references one photo of its own, in the
     * folder of development, deletes with {@code --delete} its own file without a row, never the
     * photos of the demo in the folder of the deployment on the same account.
     */
    @Test
    void theCleanupOfDevelopmentNeverSeesTheDemoPhotosOfTheSameAccount() {
        var development = "urbanpulse/development";
        var developmentStorage =
                cloudinary.storage(TIMEOUT, Clock.fixed(NOW, ZoneOffset.UTC), development);
        byte[] own = TestImages.jpeg(17, 17);
        String referenced = UUID.randomUUID().toString();
        cloudinary.store(development, referenced, own, NOW.minus(Duration.ofDays(1)));
        photo(referenced, null, own);
        String orphan = UUID.randomUUID().toString();
        cloudinary.store(
                development, orphan, TestImages.jpeg(18, 18), NOW.minus(Duration.ofDays(1)));
        String firstDemoPhoto = UUID.randomUUID().toString();
        String secondDemoPhoto = UUID.randomUUID().toString();
        cloudinary.store(firstDemoPhoto, TestImages.jpeg(19, 19), NOW.minus(Duration.ofDays(9)));
        cloudinary.store(secondDemoPhoto, TestImages.jpeg(20, 20), NOW.minus(Duration.ofDays(9)));
        var cleanup = new EvidenceCleanup(attachments, Clock.fixed(NOW, ZoneOffset.UTC));

        var run = cleanup.run(developmentStorage, true, 100);

        assertThat(run.unreferenced()).extracting(StoredFile::key).containsExactly(orphan);
        assertThat(cloudinary.has(development, orphan)).isFalse();
        assertThat(cloudinary.has(development, referenced)).isTrue();
        assertThat(cloudinary.has(firstDemoPhoto)).isTrue();
        assertThat(cloudinary.has(secondDemoPhoto)).isTrue();
    }

    private static Failure[] listingThenRefusal() {
        // The listing passes after a millisecond; the upload after it is refused.
        return new Failure[] {Failure.slow(Duration.ofMillis(1)), Failure.status(400)};
    }

    private void runTheCopyProcess() {
        var database = (HikariDataSource) dataSource;
        var prefix = "--urbanpulse.storage.cloudinary.";
        var args =
                List.of(
                        "--spring.profiles.include=copy-evidence",
                        "--spring.datasource.url=" + database.getJdbcUrl(),
                        "--spring.datasource.username=" + database.getUsername(),
                        "--spring.datasource.password=" + database.getPassword(),
                        "--spring.docker.compose.enabled=false",
                        "--urbanpulse.storage.base-path=" + volume,
                        prefix + "cloud-name=" + FakeCloudinary.CLOUD,
                        prefix + "api-key=" + FakeCloudinary.API_KEY,
                        prefix + "api-secret=" + FakeCloudinary.API_SECRET,
                        // Explicit: the .env of a developer sets another folder
                        // (CLOUDINARY_PREFIX).
                        prefix + "prefix=" + FakeCloudinary.PREFIX,
                        prefix + "api-base-url=" + cloudinary.baseUrl(),
                        prefix + "delivery-base-url=" + cloudinary.baseUrl(),
                        "--from=local",
                        "--to=cloudinary");
        new SpringApplicationBuilder(UrbanpulseApplication.class)
                .run(args.toArray(String[]::new))
                .close();
    }

    private Long photo(String key, String thumbnailKey, byte[] content) {
        return jdbc.queryForObject(
                "INSERT INTO attachment (incident_id, uploader_id, file_name, file_type, file_size,"
                        + " storage_key, thumbnail_storage_key, content_hash, uploaded_at)"
                        + " VALUES (?, ?, 'IMG_0001.jpg', 'image/jpeg', ?, ?, ?, ?, ?) RETURNING id",
                Long.class,
                incident,
                citizen,
                content.length,
                key,
                thumbnailKey,
                sha256(content),
                Timestamp.from(NOW));
    }

    private List<EvidenceCopy.Problem> problemsOfThisIncident(EvidenceCopy.Result run) {
        var ids =
                jdbc.queryForList(
                        "SELECT id FROM attachment WHERE incident_id = ?", Long.class, incident);
        var problems = new ArrayList<EvidenceCopy.Problem>();
        run.missing().stream()
                .filter(problem -> ids.contains(problem.attachmentId()))
                .forEach(problems::add);
        run.failed().stream()
                .filter(problem -> ids.contains(problem.attachmentId()))
                .forEach(problems::add);
        return problems;
    }

    /** The keys of the problems of this incident's rows: the database is shared. */
    private List<String> keysOf(List<EvidenceCopy.Problem> problems) {
        var ids =
                jdbc.queryForList(
                        "SELECT id FROM attachment WHERE incident_id = ?", Long.class, incident);
        return problems.stream()
                .filter(problem -> ids.contains(problem.attachmentId()))
                .map(EvidenceCopy.Problem::key)
                .toList();
    }

    private List<String> storageKeysOfThisIncident() {
        return jdbc.queryForList(
                "SELECT storage_key FROM attachment WHERE incident_id = ?", String.class, incident);
    }

    private String hashOf(String key) {
        return jdbc.queryForObject(
                "SELECT content_hash FROM attachment WHERE storage_key = ?", String.class, key);
    }

    private void age(String key, Duration age) throws IOException {
        Files.setLastModifiedTime(volume.resolve(key), FileTime.from(NOW.minus(age)));
    }

    private static String sha256(byte[] content) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(content));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
