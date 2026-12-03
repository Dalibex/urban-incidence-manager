package es.uma.urbanpulse.shared.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.http.HttpHeaders.SET_COOKIE;
import static org.springframework.http.HttpHeaders.WWW_AUTHENTICATE;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.nimbusds.jose.jwk.source.ImmutableSecret;
import es.uma.urbanpulse.TestcontainersConfiguration;
import es.uma.urbanpulse.identity.entity.Role;
import jakarta.servlet.http.Cookie;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import org.springframework.security.oauth2.jwt.NimbusJwtEncoder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

/**
 * The whole filter chain with real tokens: who gets {@code 401}, who gets {@code 403}, and what a
 * controller receives as the current user. The endpoint of {@link ProbeController} exists only in
 * this test, outside {@code /api/v1}: every operation there needs its rule in {@code
 * ApiAuthorizationRules}, so a probe there would be refused to every role. The role check uses a
 * real operation for administrators only. MockMvc does not run the error dispatch of a real server:
 * what depends on it is in {@link PublicOperationsIT}.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import({
    TestcontainersConfiguration.class,
    TestTokens.class,
    JwtAuthenticationIT.ProbeController.class
})
class JwtAuthenticationIT {

    private static final String ME = "/test-probe/me";
    private static final String ADMIN_ONLY = "/api/v1/audit-entries";

    private static final Set<String> COOKIE_SETTERS =
            Set.of(
                    "POST /api/v1/sessions",
                    "POST /api/v1/sessions/refresh",
                    "DELETE /api/v1/sessions/current",
                    "POST /api/v1/mfa-verifications");
    private static final String REFRESH_COOKIE = "urbanpulse_refresh_token";

    @Autowired private MockMvc mvc;
    @Autowired private TestTokens tokens;
    @Autowired private JdbcTemplate jdbc;

    @Autowired
    @Qualifier("requestMappingHandlerMapping")
    private RequestMappingHandlerMapping handlerMapping;

    @Autowired private JwtEncoder encoder;

    @Test
    void withoutTokenAnswers401AsProblemDetails() throws Exception {
        mvc.perform(get(ME))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string(WWW_AUTHENTICATE, "Bearer"))
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.type").value("about:blank"))
                .andExpect(jsonPath("$.title").value("Unauthorized"))
                .andExpect(jsonPath("$.status").value(401))
                .andExpect(jsonPath("$.instance").value(ME));
    }

    /** Each way a token can be wrong ends in 401 with Problem Details, never in 500. */
    enum BadToken {
        MALFORMED,
        UNSIGNED,
        SIGNED_WITH_ANOTHER_SECRET,
        EXPIRED,
        WITHOUT_EXPIRY,
        NOT_AN_ACCESS_TOKEN,
        UNKNOWN_ROLE,
        SUBJECT_NOT_A_UUID
    }

    @ParameterizedTest
    @EnumSource(BadToken.class)
    void rejectsAnyBadTokenWith401AsProblemDetails(BadToken bad) throws Exception {
        mvc.perform(get(ME).header(AUTHORIZATION, "Bearer " + tokenThatIs(bad)))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(401));
    }

    @Test
    void doesNotAcceptHttpBasicAnyMore() throws Exception {
        mvc.perform(get(ME).header(AUTHORIZATION, "Basic dXNlcjpwYXNzd29yZA=="))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void givesTheControllerTheUserOfTheToken() throws Exception {
        var userId = UUID.randomUUID();

        mvc.perform(get(ME).header(AUTHORIZATION, tokens.bearer(userId, Role.TECHNICIAN)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(userId.toString()))
                .andExpect(jsonPath("$.role").value("TECHNICIAN"));
    }

    /**
     * Disabling CSRF is safe only while the only credential that travels in a cookie is the refresh
     * token of the web app, which only the session endpoints set and read, behind the {@code
     * Origin} check (ADR-0033, docs/security.md, CSRF; {@code SessionCookieIT}). If a change makes
     * another endpoint set a cookie, read one or keep a session, this test fails on purpose.
     */
    @Test
    void setsNoCookieOutsideTheSessionEndpointsNorKeepsASession() throws Exception {
        var authenticated =
                mvc.perform(get(ME).header(AUTHORIZATION, tokens.bearer(Role.CITIZEN)))
                        .andExpect(status().isOk())
                        .andExpect(header().doesNotExist(SET_COOKIE))
                        .andReturn();
        var anonymous =
                mvc.perform(get(ME))
                        .andExpect(status().isUnauthorized())
                        .andExpect(header().doesNotExist(SET_COOKIE))
                        .andReturn();

        assertThat(authenticated.getRequest().getSession(false)).isNull();
        assertThat(anonymous.getRequest().getSession(false)).isNull();
    }

    /**
     * Every operation of the API, with the refresh token cookie of a real session, an
     * administrator's token and a foreign {@code Origin}: only {@code createSession}, {@code
     * refreshSession}, {@code deleteCurrentSession} and {@code createMfaVerification} may set a
     * cookie, only the refresh and the sign-out read it (and refuse the foreign origin with {@code
     * 403 FOREIGN_ORIGIN}), and no request rotates or revokes it (ADR-0033). The operations are the
     * mapped handlers, so a new endpoint is checked without changing this test.
     */
    @Test
    void onlyTheSessionEndpointsSetTheCookieAndOnlyTheRefreshAndTheSignOutReadIt()
            throws Exception {
        var refreshToken = webSessionCookie();
        var readers = new ArrayList<String>();
        var checked = 0;

        for (var mapping : handlerMapping.getHandlerMethods().keySet()) {
            var patterns = mapping.getPathPatternsCondition();
            if (patterns == null) {
                continue;
            }
            var methods = mapping.getMethodsCondition().getMethods();
            for (var pattern : patterns.getPatternValues()) {
                if (!pattern.startsWith("/api/v1/")) {
                    continue;
                }
                for (var method : methods.isEmpty() ? Set.of(RequestMethod.GET) : methods) {
                    var operation = method + " " + pattern;
                    var result =
                            mvc.perform(withCookieFromAnotherSite(method, pattern, refreshToken))
                                    .andReturn()
                                    .getResponse();
                    checked++;
                    if (!COOKIE_SETTERS.contains(operation)) {
                        assertThat(result.getHeaders(SET_COOKIE))
                                .as("Set-Cookie of %s", operation)
                                .isEmpty();
                    }
                    if (result.getContentAsString().contains("FOREIGN_ORIGIN")) {
                        readers.add(operation);
                    }
                    assertThat(activeSessionsWith(refreshToken))
                            .as("the cookie after %s", operation)
                            .isEqualTo(1);
                }
            }
        }

        assertThat(checked).as("operations checked").isGreaterThan(40);
        assertThat(readers)
                .containsExactlyInAnyOrder(
                        "POST /api/v1/sessions/refresh", "DELETE /api/v1/sessions/current");
    }

    /** The refresh token cookie is no credential outside the session endpoints. */
    @Test
    void theRefreshTokenCookieAuthenticatesNothing() throws Exception {
        mvc.perform(get(ME).cookie(new Cookie("urbanpulse_refresh_token", "any-refresh-token")))
                .andExpect(status().isUnauthorized())
                .andExpect(header().doesNotExist(SET_COOKIE));
        mvc.perform(
                        get(ADMIN_ONLY)
                                .cookie(
                                        new Cookie(
                                                "urbanpulse_refresh_token", "any-refresh-token")))
                .andExpect(status().isUnauthorized())
                .andExpect(header().doesNotExist(SET_COOKIE));
    }

    @Test
    void letsTheRequiredRoleThrough() throws Exception {
        mvc.perform(get(ADMIN_ONLY).header(AUTHORIZATION, tokens.bearer(Role.ADMINISTRATOR)))
                .andExpect(status().isOk());
    }

    @Test
    void answers403AsProblemDetailsToAnotherRole() throws Exception {
        mvc.perform(get(ADMIN_ONLY).header(AUTHORIZATION, tokens.bearer(Role.ANALYST)))
                .andExpect(status().isForbidden())
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.title").value("Forbidden"))
                .andExpect(jsonPath("$.status").value(403))
                .andExpect(jsonPath("$.instance").value(ADMIN_ONLY));
    }

    @Test
    void keepsTheRestOfTheSessionsResourceProtected() throws Exception {
        mvc.perform(get("/api/v1/sessions")).andExpect(status().isUnauthorized());
    }

    private String tokenThatIs(BadToken bad) {
        // Real time is fine here: every instant is hours away from the limit being tested.
        var now = Instant.now();
        var valid =
                JwtClaimsSet.builder()
                        .issuer(JwtClaimNames.ISSUER)
                        .subject(UUID.randomUUID().toString())
                        .issuedAt(now)
                        .expiresAt(now.plus(Duration.ofMinutes(15)))
                        .claim(JwtClaimNames.ROLE, "CITIZEN")
                        .claim(JwtClaimNames.SESSION_ID, UUID.randomUUID().toString());
        var accessTokenHeader =
                JwsHeader.with(MacAlgorithm.HS256).type(JwtClaimNames.ACCESS_TOKEN_TYPE).build();
        return switch (bad) {
            case MALFORMED -> "not-a-jwt";
            case UNSIGNED -> unsigned(sign(encoder, accessTokenHeader, valid.build()));
            case SIGNED_WITH_ANOTHER_SECRET ->
                    sign(
                            new NimbusJwtEncoder(
                                    new ImmutableSecret<>(
                                            "another-secret-of-at-least-32-bytes!"
                                                    .getBytes(StandardCharsets.UTF_8))),
                            accessTokenHeader,
                            valid.build());
            case EXPIRED ->
                    sign(
                            encoder,
                            accessTokenHeader,
                            valid.issuedAt(now.minus(Duration.ofHours(2)))
                                    .expiresAt(now.minus(Duration.ofHours(1)))
                                    .build());
            case WITHOUT_EXPIRY ->
                    sign(encoder, accessTokenHeader, valid.claims(c -> c.remove("exp")).build());
            case NOT_AN_ACCESS_TOKEN ->
                    sign(encoder, JwsHeader.with(MacAlgorithm.HS256).build(), valid.build());
            case UNKNOWN_ROLE ->
                    sign(
                            encoder,
                            accessTokenHeader,
                            valid.claim(JwtClaimNames.ROLE, "SUPERUSER").build());
            case SUBJECT_NOT_A_UUID ->
                    sign(encoder, accessTokenHeader, valid.subject("admin").build());
        };
    }

    private static String sign(JwtEncoder encoder, JwsHeader header, JwtClaimsSet claims) {
        return encoder.encode(JwtEncoderParameters.from(header, claims)).getTokenValue();
    }

    /** Same payload with the header {@code "alg":"none"} and no signature. */
    private static String unsigned(String signedToken) {
        var payload = signedToken.split("\\.")[1];
        var header =
                Base64.getUrlEncoder()
                        .withoutPadding()
                        .encodeToString(
                                "{\"alg\":\"none\",\"typ\":\"at+jwt\"}"
                                        .getBytes(StandardCharsets.UTF_8));
        return header + "." + payload + ".";
    }

    /** Signs up a citizen and opens a web session: the value of its refresh token cookie. */
    private String webSessionCookie() throws Exception {
        var email = "cookie-" + UUID.randomUUID() + "@example.com";
        var password = "Correct-Horse-Battery-9";
        mvc.perform(
                        post("/api/v1/registrations")
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(
                                        "{\"name\":\"Cookie Citizen\",\"email\":\"%s\",\"password\":\"%s\"}"
                                                .formatted(email, password)))
                .andExpect(status().isCreated());
        var cookie =
                mvc.perform(
                                post("/api/v1/sessions")
                                        .contentType(MediaType.APPLICATION_JSON)
                                        .content(
                                                ("{\"email\":\"%s\",\"password\":\"%s\","
                                                                + "\"refreshTokenTransport\":\"COOKIE\"}")
                                                        .formatted(email, password)))
                        .andExpect(status().isCreated())
                        .andReturn()
                        .getResponse()
                        .getCookie(REFRESH_COOKIE);
        assertThat(cookie).isNotNull();
        return cookie.getValue();
    }

    /**
     * Path variables get a random id, and no request has a body: an operation that needs one
     * refuses it, and the refresh, whose body is optional, reaches the cookie, as from the web app.
     */
    private MockHttpServletRequestBuilder withCookieFromAnotherSite(
            RequestMethod method, String pattern, String refreshToken) {
        var uri = pattern.replaceAll("\\{[^}]+}", UUID.randomUUID().toString());
        return request(HttpMethod.valueOf(method.name()), uri)
                .header(AUTHORIZATION, tokens.bearer(Role.ADMINISTRATOR))
                .header(HttpHeaders.ORIGIN, "https://evil.example")
                .cookie(new Cookie(REFRESH_COOKIE, refreshToken));
    }

    private int activeSessionsWith(String refreshToken) {
        Integer count =
                jdbc.queryForObject(
                        "SELECT count(*) FROM refresh_token WHERE revoked_at IS NULL AND token_hash ="
                                + " encode(sha256(convert_to(?, 'UTF8')), 'hex')",
                        Integer.class,
                        refreshToken);
        return count == null ? 0 : count;
    }

    @RestController
    static class ProbeController {

        @GetMapping(ME)
        AuthenticatedUser me(@AuthenticationPrincipal AuthenticatedUser user) {
            return user;
        }
    }
}
