package es.uma.urbanpulse.shared.logging;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.jayway.jsonpath.JsonPath;
import es.uma.urbanpulse.TestcontainersConfiguration;
import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.shared.security.TestTokens;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.logging.LoggingInitializationContext;
import org.springframework.boot.logging.LoggingSystem;
import org.springframework.boot.logging.LoggingSystemProperty;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/**
 * Acceptance tests of #365: with the format of the containers ({@code
 * LOGGING_STRUCTURED_FORMAT_CONSOLE=ecs}, ADR-0030), every line is one JSON object with the agreed
 * fields, a request's lines carry its {@code requestId} and {@code incidentId}, and the sign-in,
 * the refresh and the password change write none of the values listed under <em>Never logged</em>.
 */
@SpringBootTest(properties = "logging.structured.format.console=ecs")
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestTokens.class})
@ExtendWith(OutputCaptureExtension.class)
class StructuredLogsIT {

    private static final String REQUEST_ID = "X-Request-ID";

    @Autowired private MockMvc mvc;
    @Autowired private TestTokens tokens;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private PasswordEncoder passwordEncoder;

    /**
     * Back to plain text for the classes that run after this one. The logging system belongs to the
     * JVM, and a class that reuses a cached context does not configure it again, so without this it
     * would keep writing JSON and break the tests that read a plain line, such as ErrorResponseIT.
     */
    @AfterAll
    static void restorePlainText(@Autowired ConfigurableEnvironment environment) {
        var plain = new StandardEnvironment();
        environment.getPropertySources().forEach(plain.getPropertySources()::addLast);
        plain.getPropertySources()
                .addFirst(
                        new MapPropertySource(
                                "plain-text-logs",
                                Map.of("logging.structured.format.console", "")));
        System.clearProperty(
                LoggingSystemProperty.CONSOLE_STRUCTURED_FORMAT.getEnvironmentVariableName());
        var logging = LoggingSystem.get(StructuredLogsIT.class.getClassLoader());
        logging.cleanUp();
        logging.beforeInitialize();
        logging.initialize(new LoggingInitializationContext(plain), null, null);
    }

    // Every line written since the logging was configured, the start-up of the backend included.
    @Test
    void everyLineIsJsonWithTheAgreedFields(CapturedOutput output) throws Exception {
        call(get("/api/v1/incidents"), "10.65.0.1");

        var lines = lines(output);

        assertThat(lines).isNotEmpty();
        for (var line : lines) {
            var json = json(line);
            assertThat(field(json, "@timestamp")).as(line).isNotNull();
            assertThat(field(json, "log.level")).as(line).isNotNull();
            assertThat(field(json, "log.logger")).as(line).isNotNull();
            assertThat(field(json, "message")).as(line).isNotNull();
            assertThat(field(json, "service.name")).as(line).isEqualTo("urbanpulse");
        }
    }

    @Test
    void theErrorLineOfAnIncidentRequestCarriesItsRequestAndItsIncident(CapturedOutput output)
            throws Exception {
        var incidentId = UUID.randomUUID();

        var response =
                call(
                        get("/api/v1/incidents/" + incidentId)
                                .header(
                                        HttpHeaders.AUTHORIZATION,
                                        tokens.bearer(Role.MUNICIPAL_OPERATOR)),
                        "10.65.1.1");

        assertThat(response.getStatus()).isEqualTo(404);
        var requestId = response.getHeader(REQUEST_ID);
        var answered =
                lines(output).stream()
                        .map(StructuredLogsIT::json)
                        .filter(json -> requestId.equals(json.get("requestId")))
                        .toList();
        assertThat(answered)
                .singleElement()
                .satisfies(
                        json -> {
                            assertThat(field(json, "message"))
                                    .asString()
                                    .startsWith("Answered 404");
                            assertThat(json.get("incidentId")).isEqualTo(incidentId.toString());
                        });
    }

    @Test
    void aRequestOutsideAnIncidentHasNoIncidentId(CapturedOutput output) throws Exception {
        var response = call(get("/api/v1/incidents"), "10.65.2.1");

        assertThat(response.getStatus()).isEqualTo(401);
        var requestId = response.getHeader(REQUEST_ID);
        assertThat(
                        lines(output).stream()
                                .map(StructuredLogsIT::json)
                                .filter(json -> requestId.equals(json.get("requestId"))))
                .isNotEmpty()
                .allSatisfy(json -> assertThat(json).doesNotContainKey("incidentId"));
    }

    @Test
    void aLongMessageWithCharactersToEscapeIsStillOneJsonLine(CapturedOutput output) {
        var marker = UUID.randomUUID().toString();
        var message =
                marker + " \"quoted\"\r\nsecond line\ttab \\ backslash é " + "x".repeat(20_000);

        LoggerFactory.getLogger(StructuredLogsIT.class).warn(message);

        assertThat(lines(output).stream().filter(line -> line.contains(marker)))
                .singleElement()
                .satisfies(line -> assertThat(field(json(line), "message")).isEqualTo(message));
    }

    // A wrong password, a sign-in, a refresh, a revoked refresh token presented again (which
    // writes a warning), a forced password change and a sign-in with the new password.
    @Test
    void signInRefreshAndPasswordChangeWriteNoSecret(CapturedOutput output) throws Exception {
        var unique = UUID.randomUUID().toString();
        var email = "logs-" + unique + "@example.com";
        var name = "Logged Nobody " + unique;
        var givenPassword = "Given-" + unique;
        var newPassword = "Chosen-" + unique;
        var client = "10.65.3.1";
        jdbc.update(
                "INSERT INTO users (name, email, password_hash, role, password_change_required)"
                        + " VALUES (?, ?, ?, 'MUNICIPAL_OPERATOR', true)",
                name,
                email,
                passwordEncoder.encode(givenPassword));

        assertThat(signIn(email, "Wrong-" + unique, client).getStatus()).isEqualTo(401);
        assertThat(
                        call(
                                        json(
                                                post("/api/v1/password-changes"),
                                                """
                                                {"email": "%s", "currentPassword": "%s",
                                                 "newPassword": "%s"}
                                                """
                                                        .formatted(
                                                                email, givenPassword, newPassword)),
                                        client)
                                .getStatus())
                .isEqualTo(204);
        var session = signIn(email, newPassword, client);
        assertThat(session.getStatus()).isEqualTo(201);
        String accessToken = JsonPath.read(session.getContentAsString(), "$.accessToken");
        String refreshToken = JsonPath.read(session.getContentAsString(), "$.refreshToken");
        var refreshed = refresh(refreshToken, client);
        assertThat(refreshed.getStatus()).isEqualTo(200);
        String newAccessToken = JsonPath.read(refreshed.getContentAsString(), "$.accessToken");
        String newRefreshToken = JsonPath.read(refreshed.getContentAsString(), "$.refreshToken");
        assertThat(refresh(refreshToken, client).getStatus()).isEqualTo(401);

        var log = output.getAll();
        assertThat(log).contains("presented again");
        for (var secret :
                List.of(
                        givenPassword,
                        newPassword,
                        "Wrong-" + unique,
                        accessToken,
                        refreshToken,
                        newAccessToken,
                        newRefreshToken,
                        email,
                        name)) {
            assertThat(log).doesNotContain(secret);
        }
    }

    private MockHttpServletResponse signIn(String email, String password, String client)
            throws Exception {
        return call(
                json(
                        post("/api/v1/sessions"),
                        """
                        {"email": "%s", "password": "%s"}
                        """
                                .formatted(email, password)),
                client);
    }

    private MockHttpServletResponse refresh(String refreshToken, String client) throws Exception {
        return call(
                json(
                        post("/api/v1/sessions/refresh"),
                        "{\"refreshToken\": \"%s\"}".formatted(refreshToken)),
                client);
    }

    private static MockHttpServletRequestBuilder json(
            MockHttpServletRequestBuilder request, String body) {
        return request.contentType(MediaType.APPLICATION_JSON).content(body);
    }

    /** Each call from its own address, so the sign-in limits of other tests never answer it. */
    private MockHttpServletResponse call(MockHttpServletRequestBuilder request, String client)
            throws Exception {
        return mvc.perform(
                        request.with(
                                servlet -> {
                                    servlet.setRemoteAddr(client);
                                    return servlet;
                                }))
                .andReturn()
                .getResponse();
    }

    /**
     * The lines written since Spring Boot configured the logging: the first lines of the class are
     * JUnit and the Spring test framework looking for the configuration, in Logback's default
     * format, before the backend starts. In a container nothing runs before it. Only stdout, where
     * the backend logs: stderr carries the warnings of the test JVM, such as Mockito's agent.
     */
    private static List<String> lines(CapturedOutput output) {
        var all = output.getOut().lines().filter(line -> !line.isBlank()).toList();
        var first = 0;
        while (first < all.size() && !all.get(first).startsWith("{")) {
            first++;
        }
        return all.subList(first, all.size());
    }

    /** Fails the test if the line is not one JSON object. */
    private static Map<String, Object> json(String line) {
        Object parsed = JsonPath.parse(line).json();
        assertThat(parsed).as("one JSON object: %s", line).isInstanceOf(Map.class);
        @SuppressWarnings("unchecked")
        var object = (Map<String, Object>) parsed;
        return object;
    }

    /**
     * A field of ECS by its dotted name, whether the format writes it flat ({@code "log.level"}) or
     * nested ({@code "log": {"level": ...}}).
     */
    @SuppressWarnings("unchecked")
    private static Object field(Map<String, Object> json, String name) {
        if (json.containsKey(name)) {
            return json.get(name);
        }
        Object value = json;
        for (var part : name.split("\\.")) {
            if (!(value instanceof Map<?, ?> object)) {
                return null;
            }
            value = ((Map<String, Object>) object).get(part);
        }
        return value;
    }
}
