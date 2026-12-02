package es.uma.urbanpulse.urbancontext;

import static es.uma.urbanpulse.urbancontext.FakeOpenDataPortal.DISTRICTS;
import static es.uma.urbanpulse.urbancontext.FakeOpenDataPortal.NEIGHBOURHOODS;
import static org.assertj.core.api.Assertions.assertThat;

import es.uma.urbanpulse.TestcontainersConfiguration;
import es.uma.urbanpulse.urbancontext.FakeOpenDataPortal.Answer;
import es.uma.urbanpulse.urbancontext.FakeOpenDataPortal.Request;
import es.uma.urbanpulse.urbancontext.service.BoundaryRefreshJob;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * The load of the district and neighbourhood polygons of #350 (ADR-0028) against a fake portal: the
 * download, the checks, the transaction that replaces a copy and the schedule go through for real,
 * with PostGIS reading every geometry.
 */
@SpringBootTest
@ExtendWith(OutputCaptureExtension.class)
@Import({TestcontainersConfiguration.class, BoundaryRefreshIT.Clocks.class})
class BoundaryRefreshIT {

    // Long enough for two checks at once to reach the fake while it holds both answers, even on a
    // busy machine; short enough that the slow answer does not slow the build much.
    private static final Duration TIMEOUT = Duration.ofSeconds(2);
    // The default OPEN_DATA_REFRESH_INTERVAL of ADR-0028, which the tests do not change.
    private static final Duration REFRESH_INTERVAL = Duration.ofDays(7);

    private static final String DISTRICT_ETAG = "\"88a8a-65d52f3e56fa2\"";
    private static final String NEIGHBOURHOOD_ETAG = "\"1b63db-65d52f0eaae04\"";

    private static final FakeOpenDataPortal PORTAL = FakeOpenDataPortal.start();

    @DynamicPropertySource
    static void pointToTheFakePortal(DynamicPropertyRegistry registry) {
        registry.add("urbanpulse.open-data.base-url", () -> PORTAL.baseUrl());
        registry.add("urbanpulse.open-data.timeout", TIMEOUT::toString);
    }

    @TestConfiguration
    static class Clocks {
        @Bean
        @Primary
        MutableClock mutableClock() {
            return new MutableClock();
        }
    }

    @Autowired private JdbcTemplate jdbc;
    @Autowired private BoundaryRefreshJob job;
    @Autowired private MutableClock clock;

    @BeforeEach
    void startWithoutPolygons() {
        deleteThePolygons();
        PORTAL.reset();
        clock.reset();
        PORTAL.serve(DISTRICTS, PortalFiles.districts(4), DISTRICT_ETAG);
        PORTAL.serve(NEIGHBOURHOODS, PortalFiles.neighbourhoods(6), NEIGHBOURHOOD_ETAG);
    }

    @AfterEach
    void deleteThePolygons() {
        jdbc.update("DELETE FROM boundary");
        jdbc.update("DELETE FROM boundary_file");
        clock.reset();
    }

    @AfterAll
    static void stopTheFakePortal() {
        PORTAL.close();
    }

    @Test
    void loadsBothFilesWhenThereIsNoCopy() {
        job.refreshDue();

        assertThat(polygons("DISTRICT"))
                .containsExactly("1 DISTRICT 1", "2 DISTRICT 2", "3 DISTRICT 3", "4 DISTRICT 4");
        assertThat(polygons("NEIGHBOURHOOD")).hasSize(6).first().isEqualTo("1 BARRIO 1");
        var district = file("DISTRICT");
        assertThat(district.get("source_url")).isEqualTo(PORTAL.baseUrl() + DISTRICTS);
        assertThat(district.get("etag")).isEqualTo(DISTRICT_ETAG);
        assertThat(instant(district, "last_modified"))
                .isEqualTo(Instant.parse("2026-10-08T11:58:40Z"));
        assertThat((String) district.get("content_hash")).matches("[0-9a-f]{64}");
        assertThat(district.get("loaded_at")).isEqualTo(district.get("checked_at"));
        assertThat(requests())
                .containsExactly(new Request(DISTRICTS, null), new Request(NEIGHBOURHOODS, null));
    }

    @Test
    void storesEveryGeometryAsATwoDimensionalMultiPolygonInEpsg4326() {
        job.refreshDue();

        assertThat(
                        jdbc.queryForList(
                                "SELECT DISTINCT ST_GeometryType(geometry) || ' ' || ST_NDims(geometry)"
                                        + " || ' ' || ST_SRID(geometry) FROM boundary",
                                String.class))
                .containsExactly("ST_MultiPolygon 2 4326");
        // Calle Larios is in none of the test squares; a point inside the first one is.
        assertThat(
                        jdbc.queryForObject(
                                "SELECT name FROM boundary b JOIN boundary_file f ON f.id = b.boundary_file_id"
                                        + " WHERE f.kind = 'DISTRICT' AND ST_Covers(b.geometry,"
                                        + " ST_SetSRID(ST_MakePoint(-4.4495, 36.7005), 4326))",
                                String.class))
                .isEqualTo("DISTRICT 1");
    }

    @Test
    void aRunBeforeTheRefreshIntervalAsksThePortalNothing() {
        job.refreshDue();
        clock.advance(REFRESH_INTERVAL.minusMinutes(1));

        job.refreshDue();

        assertThat(requests()).hasSize(2);
    }

    @Test
    void aCheckAnswered304ChangesNoPolygonAndRecordsTheCheck() {
        job.refreshDue();
        var idsBefore = polygonIds();
        var fileBefore = file("DISTRICT");
        clock.advance(REFRESH_INTERVAL);

        job.refreshDue();

        assertThat(requests())
                .endsWith(
                        new Request(DISTRICTS, DISTRICT_ETAG),
                        new Request(NEIGHBOURHOODS, NEIGHBOURHOOD_ETAG));
        assertThat(polygonIds()).isEqualTo(idsBefore);
        var fileAfter = file("DISTRICT");
        assertThat(fileAfter.get("loaded_at")).isEqualTo(fileBefore.get("loaded_at"));
        assertThat(instant(fileAfter, "checked_at"))
                .isAfterOrEqualTo(instant(fileBefore, "checked_at").plus(REFRESH_INTERVAL));
    }

    @Test
    void theSameContentAgainChangesNoPolygonAndRecordsTheCheck() {
        job.refreshDue();
        var idsBefore = polygonIds();
        var fileBefore = file("DISTRICT");
        clock.advance(REFRESH_INTERVAL);
        // A new ETag for the same bytes: the portal regenerated the file without changing it.
        PORTAL.serve(DISTRICTS, PortalFiles.districts(4), "\"regenerated\"");

        job.refreshDue();

        assertThat(polygonIds()).isEqualTo(idsBefore);
        var fileAfter = file("DISTRICT");
        assertThat(fileAfter.get("etag")).isEqualTo("\"regenerated\"");
        assertThat(fileAfter.get("content_hash")).isEqualTo(fileBefore.get("content_hash"));
        assertThat(fileAfter.get("loaded_at")).isEqualTo(fileBefore.get("loaded_at"));
        assertThat(instant(fileAfter, "checked_at")).isAfter(instant(fileBefore, "checked_at"));
    }

    @Test
    void aNewFileReplacesTheCopyInUse() {
        job.refreshDue();
        var fileBefore = file("DISTRICT");
        clock.advance(REFRESH_INTERVAL);
        PORTAL.serve(DISTRICTS, PortalFiles.districts(5), "\"new\"");

        job.refreshDue();

        assertThat(polygons("DISTRICT")).hasSize(5).last().isEqualTo("5 DISTRICT 5");
        var fileAfter = file("DISTRICT");
        assertThat(fileAfter.get("content_hash")).isNotEqualTo(fileBefore.get("content_hash"));
        assertThat(instant(fileAfter, "loaded_at")).isAfter(instant(fileBefore, "loaded_at"));
        assertThat(polygons("NEIGHBOURHOOD")).hasSize(6);
    }

    static Stream<Arguments> checksThatKeepTheCopy() {
        String noName =
                PortalFiles.collectionOf(
                        PortalFiles.feature(
                                PortalFiles.square(0), "{\"NUMERO\":1,\"NOMBRE\":\"A\"}"),
                        PortalFiles.feature(
                                PortalFiles.square(1), "{\"NUMERO\":2,\"NOMBRE\":\"  \"}"));
        return Stream.of(
                Arguments.of(
                        "a 500", FakeOpenDataPortal.httpStatus(500), "the portal answered 500"),
                Arguments.of(
                        "a 503", FakeOpenDataPortal.httpStatus(503), "the portal answered 503"),
                Arguments.of(
                        "a 429", FakeOpenDataPortal.httpStatus(429), "the portal answered 429"),
                Arguments.of(
                        "a slow answer",
                        FakeOpenDataPortal.file(PortalFiles.districts(4), "\"slow\"")
                                .after(TIMEOUT.multipliedBy(2)),
                        "the portal could not be reached (HttpTimeoutException"),
                Arguments.of(
                        "a page that is not GeoJSON",
                        FakeOpenDataPortal.file("<html>Mantenimiento</html>", "\"html\""),
                        "the file was rejected: it is not JSON"),
                Arguments.of(
                        "a feature without its name",
                        FakeOpenDataPortal.file(noName, "\"no-name\""),
                        "the file was rejected: feature 1 has no NOMBRE"),
                Arguments.of(
                        "a ring that is not closed",
                        FakeOpenDataPortal.file(
                                PortalFiles.collectionOf(
                                        PortalFiles.feature(
                                                PortalFiles.unclosedSquare(),
                                                "{\"NUMERO\":1,\"NOMBRE\":\"A\"}")),
                                "\"open\""),
                        "the file was rejected: feature 0 has a ring that is not closed"),
                Arguments.of(
                        "fewer than half the features in use",
                        FakeOpenDataPortal.file(PortalFiles.districts(1), "\"partial\""),
                        "the file has 1, fewer than half of the 4 in use"));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("checksThatKeepTheCopy")
    void aCheckThatFailsKeepsTheCopyInUseAndLogsWhy(
            String what, Answer answer, String cause, CapturedOutput output) {
        job.refreshDue();
        var idsBefore = polygonIds();
        var fileBefore = file("DISTRICT");
        clock.advance(REFRESH_INTERVAL);
        PORTAL.answerNext(DISTRICTS, answer);

        job.refreshDue();

        assertThat(polygonIds()).isEqualTo(idsBefore);
        assertThat(file("DISTRICT")).isEqualTo(fileBefore);
        assertThat(output).contains("The district polygons").contains(cause);
    }

    @Test
    void aCheckThatFailedIsTriedAgainInTheNextRun() {
        job.refreshDue();
        clock.advance(REFRESH_INTERVAL);
        PORTAL.answerNext(DISTRICTS, FakeOpenDataPortal.httpStatus(503));
        job.refreshDue();
        var checkedAt = instant(file("DISTRICT"), "checked_at");

        clock.advance(Duration.ofHours(1));
        job.refreshDue();

        assertThat(requests().stream().filter(r -> r.path().equals(DISTRICTS))).hasSize(3);
        assertThat(instant(file("DISTRICT"), "checked_at")).isAfter(checkedAt);
    }

    /** Also a restart in the middle of a run: the file that has no copy yet is loaded next. */
    @Test
    void aFileThatFailsDoesNotStopTheOtherAndTheNextRunLoadsIt(CapturedOutput output) {
        PORTAL.answerNext(DISTRICTS, FakeOpenDataPortal.httpStatus(502));

        job.refreshDue();

        assertThat(polygons("DISTRICT")).isEmpty();
        assertThat(polygons("NEIGHBOURHOOD")).hasSize(6);
        assertThat(output).contains("The district polygons were not checked");

        job.refreshDue();

        assertThat(polygons("DISTRICT")).hasSize(4);
        assertThat(requests().stream().filter(r -> r.path().equals(NEIGHBOURHOODS))).hasSize(1);
    }

    /**
     * The replacement is one transaction: a write that fails after some polygons are stored leaves
     * the copy in use as it was. A constraint added for this test alone makes the fourth insert
     * fail.
     */
    @Test
    void aWriteThatFailsHalfwayLeavesTheCopyInUseWhole(CapturedOutput output) {
        job.refreshDue();
        var idsBefore = polygonIds();
        var fileBefore = file("DISTRICT");
        clock.advance(REFRESH_INTERVAL);
        PORTAL.serve(DISTRICTS, PortalFiles.districts(5), "\"new\"");
        jdbc.execute(
                "ALTER TABLE boundary ADD CONSTRAINT ck_test_fourth_fails"
                        + " CHECK (name <> 'DISTRICT 4') NOT VALID");
        try {
            job.refreshDue();
        } finally {
            jdbc.execute("ALTER TABLE boundary DROP CONSTRAINT ck_test_fourth_fails");
        }

        assertThat(polygonIds()).isEqualTo(idsBefore);
        assertThat(file("DISTRICT")).isEqualTo(fileBefore);
        assertThat(output).contains("The district polygons could not be stored");
    }

    /**
     * The upsert and the delete alone would also leave one copy, so the test checks the lock by its
     * effect: the second write waits for the first and finds its content, instead of replacing it.
     */
    @Test
    void twoChecksAtOnceLeaveOneCopy(CapturedOutput output) {
        // Both runs ask for the districts before either gets its answer.
        PORTAL.holdAnswersUntil(2);

        var first = CompletableFuture.runAsync(job::refreshDue);
        var second = CompletableFuture.runAsync(job::refreshDue);
        CompletableFuture.allOf(first, second).join();

        assertThat(requests().stream().filter(r -> r.path().equals(DISTRICTS))).hasSize(2);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM boundary_file", Integer.class))
                .isEqualTo(2);
        assertThat(polygons("DISTRICT")).hasSize(4).doesNotHaveDuplicates();
        assertThat(polygons("NEIGHBOURHOOD")).hasSize(6).doesNotHaveDuplicates();
        assertThat(occurrences(output, "Loaded 4 district polygons")).isEqualTo(1);
        assertThat(occurrences(output, "The district polygons did not change (same content)"))
                .isEqualTo(1);
    }

    /**
     * Half the polygons in use is accepted and fewer is rejected. With 11 in use the half is not a
     * whole number, so a rule that rounded it would fail one of those cases.
     */
    @ParameterizedTest(name = "{1} of {0}: accepted {2}")
    @CsvSource({"4, 2, true", "11, 6, true", "11, 5, false"})
    void aFileWithFewerThanHalfThePolygonsInUseIsRejected(
            int inUse, int inTheFile, boolean accepted) {
        PORTAL.serve(DISTRICTS, PortalFiles.districts(inUse), DISTRICT_ETAG);
        job.refreshDue();
        clock.advance(REFRESH_INTERVAL);
        PORTAL.serve(DISTRICTS, PortalFiles.districts(inTheFile), "\"smaller\"");

        job.refreshDue();

        assertThat(polygons("DISTRICT")).hasSize(accepted ? inTheFile : inUse);
    }

    private static int occurrences(CapturedOutput output, String text) {
        return output.getAll().split(Pattern.quote(text), -1).length - 1;
    }

    private List<String> polygons(String kind) {
        return jdbc.queryForList(
                "SELECT b.number || ' ' || b.name FROM boundary b"
                        + " JOIN boundary_file f ON f.id = b.boundary_file_id"
                        + " WHERE f.kind = ? ORDER BY b.number",
                String.class,
                kind);
    }

    private List<Long> polygonIds() {
        return jdbc.queryForList("SELECT id FROM boundary ORDER BY id", Long.class);
    }

    private Map<String, Object> file(String kind) {
        return jdbc.queryForMap("SELECT * FROM boundary_file WHERE kind = ?", kind);
    }

    private static Instant instant(Map<String, Object> row, String column) {
        return ((Timestamp) row.get(column)).toInstant();
    }

    private static List<Request> requests() {
        return PORTAL.requests();
    }
}
