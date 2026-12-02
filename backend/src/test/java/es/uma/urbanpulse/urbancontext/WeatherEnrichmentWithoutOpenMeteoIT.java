package es.uma.urbanpulse.urbancontext;

import static org.assertj.core.api.Assertions.assertThat;

import es.uma.urbanpulse.TestcontainersConfiguration;
import es.uma.urbanpulse.shared.security.TestTokens;
import es.uma.urbanpulse.urbancontext.service.WeatherEnrichmentWorker;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;

/**
 * Acceptance tests of #309 for #307 with Open-Meteo really unreachable (T8 and T15), and criterion
 * 3 of #451 on the worker side: the backend starts with the test configuration, whose {@code
 * urbanpulse.weather.open-meteo-base-url} is a closed port of the loopback interface, so every call
 * would be a refused connection, as with no network. The worker never calls Open-Meteo (ADR-0028):
 * with no reading in the grid, a context only waits. The rest of the cases are in {@link
 * WeatherEnrichmentIT}.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import({
    TestcontainersConfiguration.class,
    TestTokens.class,
    WeatherEnrichmentWithoutOpenMeteoIT.Clocks.class
})
class WeatherEnrichmentWithoutOpenMeteoIT {

    // The default WEATHER_MAX_DELAY of ADR-0028, which the tests do not change.
    private static final Duration MAX_DELAY = Duration.ofHours(6);
    private static final String OPEN_METEO_CALLS = "urbanpulse.open_meteo.calls";

    @TestConfiguration
    static class Clocks {
        @Bean
        @Primary
        MutableClock mutableClock() {
            return new MutableClock();
        }
    }

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TestTokens tokens;
    @Autowired private WeatherEnrichmentWorker worker;
    @Autowired private MutableClock clock;
    @Autowired private MeterRegistry meters;

    private final List<UUID> createdIncidents = new ArrayList<>();
    private UUID citizen;

    @BeforeEach
    void createCitizen() {
        clock.reset();
        citizen = WeatherTestRows.insertCitizen(jdbc);
    }

    @AfterEach
    void deleteTheRowsOfTheTest() {
        clock.reset();
        createdIncidents.forEach(incident -> WeatherTestRows.deleteIncident(jdbc, incident));
        WeatherTestRows.deleteCitizen(jdbc, citizen);
    }

    // T15: the backend started with Open-Meteo unreachable (this test runs at all), reporting
    // works, and the context waits as PENDING.
    @Test
    void reportingWorksWithOpenMeteoUnreachable() throws Exception {
        UUID incident = report();

        assertThat(contextStatus(incident)).isEqualTo("PENDING");
    }

    // T8 and criterion 3 of #451: with Open-Meteo unreachable and no reading in the grid, every
    // run leaves the context PENDING until the report is older than WEATHER_MAX_DELAY (6 h by
    // default); then it is UNAVAILABLE, with no value stored. The worker makes no call, and the
    // incident is never touched.
    @Test
    void withoutReadingsTheContextStaysPendingUntilTheMaximumDelay() throws Exception {
        UUID incident = report();
        Map<String, Object> incidentBefore = incidentRow(incident);
        double callsBefore = openMeteoCalls();

        worker.enrichPending();
        assertThat(contextStatus(incident)).isEqualTo("PENDING");

        clock.advance(MAX_DELAY.minusMinutes(1));
        worker.enrichPending();
        assertThat(contextStatus(incident)).isEqualTo("PENDING");

        clock.advance(Duration.ofMinutes(2));
        worker.enrichPending();
        assertThat(contextStatus(incident)).isEqualTo("UNAVAILABLE");
        assertThat(openMeteoCalls() - callsBefore).isZero();
        assertThat(
                        jdbc.queryForObject(
                                "SELECT count(*) FROM external_observation o"
                                        + " JOIN urban_context c ON c.id = o.urban_context_id"
                                        + " WHERE c.incident_id = (SELECT id FROM incident WHERE public_id = ?)",
                                Integer.class,
                                incident))
                .isZero();
        assertThat(incidentRow(incident)).isEqualTo(incidentBefore);
    }

    /** Every call of the Open-Meteo client, whatever its outcome (ADR-0018). */
    private double openMeteoCalls() {
        return meters.find(OPEN_METEO_CALLS).counters().stream().mapToDouble(Counter::count).sum();
    }

    /** What the worker must never change in the incident. */
    private Map<String, Object> incidentRow(UUID incident) {
        return jdbc.queryForMap(
                "SELECT i.status, i.category_id, i.priority, i.version, i.updated_at,"
                        + " (SELECT count(*) FROM status_change s WHERE s.incident_id = i.id)"
                        + " AS history FROM incident i WHERE i.public_id = ?",
                incident);
    }

    private UUID report() throws Exception {
        UUID incident = WeatherTestRows.report(mvc, tokens, citizen, 36.7213, -4.4214);
        createdIncidents.add(incident);
        return incident;
    }

    private String contextStatus(UUID incident) {
        return jdbc.queryForObject(
                "SELECT status FROM urban_context WHERE incident_id = (SELECT id FROM incident WHERE public_id = ?)",
                String.class,
                incident);
    }
}
