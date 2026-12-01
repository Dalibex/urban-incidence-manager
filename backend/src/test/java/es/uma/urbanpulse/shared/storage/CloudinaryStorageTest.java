package es.uma.urbanpulse.shared.storage;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import es.uma.urbanpulse.shared.storage.FakeCloudinary.Failure;
import java.io.IOException;
import java.net.ServerSocket;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.UUID;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.json.JsonMapper;

/**
 * {@link CloudinaryStorage} through {@link StorageService}, against {@link FakeCloudinary} (#344):
 * the round trip, the keys, the failures and their retries, and that no URL of the provider leaves
 * the adapter in an exception. No test reaches the real Cloudinary.
 */
class CloudinaryStorageTest {

    private static final byte[] PHOTO =
            "a photo of a broken street light".getBytes(StandardCharsets.UTF_8);
    private static final Duration TIMEOUT = Duration.ofMillis(500);
    private static final Clock CLOCK =
            Clock.fixed(Instant.parse("2026-11-30T10:00:00Z"), ZoneOffset.UTC);

    private static FakeCloudinary cloudinary;

    private StorageService storage;

    @BeforeAll
    static void startFake() throws IOException {
        cloudinary = FakeCloudinary.start();
    }

    @AfterAll
    static void stopFake() {
        cloudinary.close();
    }

    @BeforeEach
    void freshAccount() {
        cloudinary.reset();
        storage =
                new CloudinaryStorage(
                        cloudinary.properties(TIMEOUT), JsonMapper.builder().build(), CLOCK);
    }

    @Test
    void storesAnAuthenticatedAssetUnderThePrefixAndReadsItBack() {
        var key = storage.put(PHOTO);

        assertThat(UUID.fromString(key).toString()).isEqualTo(key);
        assertThat(cloudinary.has(key)).isTrue();
        assertThat(storage.get(key)).isEqualTo(PHOTO);
        assertThat(storage.exists(key)).isTrue();
    }

    @Test
    void storesUnderAGivenKeyForTheCopyProcess() {
        var key = UUID.randomUUID().toString();

        storage.put(key, PHOTO);

        assertThat(cloudinary.bytesOf(key)).isEqualTo(PHOTO);
    }

    @Test
    void neverReplacesTheContentOfAKey() {
        var key = storage.put(PHOTO);

        assertThatThrownBy(() -> storage.put(key, "other".getBytes(StandardCharsets.UTF_8)))
                .isInstanceOf(StorageException.class)
                .isNotInstanceOf(StorageUnavailableException.class);
        assertThat(cloudinary.bytesOf(key)).isEqualTo(PHOTO);
    }

    @Test
    void deletesAndToleratesAKeyWithoutContent() {
        var key = storage.put(PHOTO);

        storage.delete(key);
        storage.delete(key);

        assertThat(storage.exists(key)).isFalse();
        assertThat(cloudinary.has(key)).isFalse();
    }

    @Test
    void readingAKeyWithoutContentIsAStorageFailureNotAnOutage() {
        assertThatThrownBy(() -> storage.get(UUID.randomUUID().toString()))
                .isInstanceOf(StorageException.class)
                .isNotInstanceOf(StorageUnavailableException.class);
    }

    @Test
    void listsEveryKeyUnderThePrefixAcrossPagesWithWhenItWasStored() {
        cloudinary.pageSize(2);
        var stored = Instant.parse("2026-11-29T08:00:00Z");
        var keys = new java.util.ArrayList<String>();
        for (int i = 0; i < 5; i++) {
            var key = UUID.randomUUID().toString();
            cloudinary.store(key, PHOTO, stored);
            keys.add(key);
        }

        var listed = storage.list();

        assertThat(listed).extracting(StoredFile::key).containsExactlyInAnyOrderElementsOf(keys);
        assertThat(listed).extracting(StoredFile::storedAt).containsOnly(stored);
    }

    @Test
    void refusesKeysItCouldNotHaveGenerated() {
        for (var key : new String[] {"../outside", "a/b", "", "not-a-uuid"}) {
            assertThatThrownBy(() -> storage.get(key)).isInstanceOf(IllegalArgumentException.class);
            assertThatThrownBy(() -> storage.put(key, PHOTO))
                    .isInstanceOf(IllegalArgumentException.class);
            assertThatThrownBy(() -> storage.delete(key))
                    .isInstanceOf(IllegalArgumentException.class);
        }
        assertThat(cloudinary.requests()).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(ints = {429, 500, 502, 503})
    void anUploadTheProviderCannotTakeIsAnOutageAndIsNotRetried(int status) {
        cloudinary.failNext(Failure.status(status));

        assertThatThrownBy(() -> storage.put(PHOTO))
                .isInstanceOf(StorageUnavailableException.class);
        assertThat(cloudinary.requests()).hasSize(1);
    }

    @Test
    void anUploadPastTheTimeoutIsAnOutage() {
        cloudinary.failNext(Failure.slow(TIMEOUT.multipliedBy(3)));

        assertThatThrownBy(() -> storage.put(PHOTO))
                .isInstanceOf(StorageUnavailableException.class);
    }

    @Test
    void anUploadTheProviderRefusesIsAFailureNotAnOutage() {
        cloudinary.failNext(Failure.status(401));

        assertThatThrownBy(() -> storage.put(PHOTO))
                .isInstanceOf(StorageException.class)
                .isNotInstanceOf(StorageUnavailableException.class)
                .isNotInstanceOf(StorageRefusedContentException.class);
    }

    @Test
    void aBadRequestAboutTheImageIsTheContentRefused() {
        cloudinary.failNext(Failure.status(400, "Invalid image file"));

        assertThatThrownBy(() -> storage.put(PHOTO))
                .isInstanceOf(StorageRefusedContentException.class);
    }

    @Test
    void anyOtherBadRequestToAnUploadIsAFailureOfTheBackendNotOfThePhoto() {
        cloudinary.failNext(Failure.status(400, "Missing required parameter - timestamp"));

        assertThatThrownBy(() -> storage.put(PHOTO))
                .isInstanceOf(StorageException.class)
                .isNotInstanceOf(StorageRefusedContentException.class)
                .isNotInstanceOf(StorageUnavailableException.class);
    }

    @Test
    void aChunkedAnswerOverTheLimitIsRefusedWithoutReadingItAll() {
        // A timeout far over the time to read the limit: the limit, not the timeout, stops it.
        var patient = cloudinary.storage(Duration.ofSeconds(20), Clock.systemUTC());
        var key = patient.put(PHOTO);
        cloudinary.deliverWithoutLengthFor(key, 40 * 1024 * 1024);

        assertThatThrownBy(() -> patient.get(key))
                .isInstanceOf(StorageException.class)
                .isNotInstanceOf(StorageUnavailableException.class)
                .hasMessageContaining("more than the limit");
    }

    @Test
    void aReadIsRetriedOnceAfterAnOutage() {
        var key = storage.put(PHOTO);
        cloudinary.clearRequests();
        cloudinary.failNext(Failure.status(503));

        assertThat(storage.get(key)).isEqualTo(PHOTO);
        assertThat(cloudinary.requests()).hasSize(2);
    }

    @Test
    void aReadThatFailsTwiceIsAnOutage() {
        var key = storage.put(PHOTO);
        cloudinary.clearRequests();
        cloudinary.failNext(Failure.status(503), Failure.slow(TIMEOUT.multipliedBy(3)));

        assertThatThrownBy(() -> storage.get(key)).isInstanceOf(StorageUnavailableException.class);
        assertThat(cloudinary.requests()).hasSize(2);
    }

    @Test
    void withoutTheNetworkEveryCallIsAnOutageThatNamesNoUrl() throws IOException {
        URI closed;
        try (var socket = new ServerSocket(0)) {
            closed = URI.create("http://localhost:" + socket.getLocalPort());
        }
        var properties =
                new CloudinaryProperties(
                        FakeCloudinary.CLOUD,
                        FakeCloudinary.API_KEY,
                        FakeCloudinary.API_SECRET,
                        FakeCloudinary.PREFIX,
                        closed,
                        closed,
                        null,
                        TIMEOUT,
                        TIMEOUT,
                        TIMEOUT);
        var offline = new CloudinaryStorage(properties, JsonMapper.builder().build(), CLOCK);
        var key = UUID.randomUUID().toString();

        assertThatThrownBy(() -> offline.put(PHOTO))
                .isInstanceOf(StorageUnavailableException.class)
                .satisfies(
                        e ->
                                assertThat(e.getMessage())
                                        .doesNotContain("localhost")
                                        .doesNotContain("http"));
        assertThatThrownBy(() -> offline.get(key))
                .isInstanceOf(StorageUnavailableException.class)
                .satisfies(
                        e ->
                                assertThat(e.getMessage())
                                        .doesNotContain("/image/authenticated/")
                                        .doesNotContain("s--")
                                        .doesNotContain("http"))
                .hasNoCause();
    }

    @Test
    void anIncompleteAccountStopsTheStart() {
        var properties =
                new CloudinaryProperties(
                        "",
                        FakeCloudinary.API_KEY,
                        FakeCloudinary.API_SECRET,
                        FakeCloudinary.PREFIX,
                        cloudinary.baseUrl(),
                        cloudinary.baseUrl(),
                        null,
                        TIMEOUT,
                        TIMEOUT,
                        TIMEOUT);

        assertThatThrownBy(
                        () ->
                                new CloudinaryStorage(
                                        properties, JsonMapper.builder().build(), CLOCK))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("CLOUDINARY_CLOUD_NAME")
                .hasMessageNotContaining(FakeCloudinary.API_SECRET);
    }

    @Test
    void theTextOfThePropertiesNeverHoldsTheSecret() {
        var text = cloudinary.properties(TIMEOUT).toString();

        assertThat(text)
                .doesNotContain(FakeCloudinary.API_SECRET)
                .doesNotContain(FakeCloudinary.API_KEY)
                .contains(FakeCloudinary.CLOUD);
    }

    @Test
    void refusesAProxyThatIsNotPlainHttpWithAPort() {
        var properties =
                new CloudinaryProperties(
                        FakeCloudinary.CLOUD,
                        FakeCloudinary.API_KEY,
                        FakeCloudinary.API_SECRET,
                        FakeCloudinary.PREFIX,
                        cloudinary.baseUrl(),
                        cloudinary.baseUrl(),
                        URI.create("http://egress-proxy:3128/path"),
                        TIMEOUT,
                        TIMEOUT,
                        TIMEOUT);

        assertThatThrownBy(
                        () ->
                                new CloudinaryStorage(
                                        properties, JsonMapper.builder().build(), CLOCK))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("urbanpulse.storage.cloudinary.proxy");
    }

    @Test
    void refusesPlainHttpToARemoteHost() {
        var remote = URI.create("http://api.cloudinary.com");
        var properties =
                new CloudinaryProperties(
                        FakeCloudinary.CLOUD,
                        FakeCloudinary.API_KEY,
                        FakeCloudinary.API_SECRET,
                        FakeCloudinary.PREFIX,
                        remote,
                        remote,
                        null,
                        TIMEOUT,
                        TIMEOUT,
                        TIMEOUT);

        assertThatThrownBy(
                        () ->
                                new CloudinaryStorage(
                                        properties, JsonMapper.builder().build(), CLOCK))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
