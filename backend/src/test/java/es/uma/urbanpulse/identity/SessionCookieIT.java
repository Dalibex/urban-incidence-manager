package es.uma.urbanpulse.identity;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.cookie;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import es.uma.urbanpulse.ApiContract;
import es.uma.urbanpulse.TestcontainersConfiguration;
import jakarta.servlet.http.Cookie;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/**
 * The refresh token of the web app in an {@code HttpOnly} cookie (#310, ADR-0033): the client asks
 * for it on sign-in, the refresh rotates it and the sign-out clears it; both only read it from the
 * API's own origin; and the mobile app, which asks for nothing, keeps the token in the body. The
 * second step of a staff sign-in asks for it the same way ({@code SecondFactorApiIT}).
 *
 * <p>MockMvc answers as {@code http://localhost}, so that is the API's own origin here. Each test
 * signs up its own citizen and uses its own client address, so the rate limits of one test never
 * affect another.
 */
@SpringBootTest(properties = "urbanpulse.security.refresh-token-ttl=P14D")
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, ApiContract.EveryResponse.class})
class SessionCookieIT {

    private static final String REGISTRATIONS = "/api/v1/registrations";
    private static final String SESSIONS = "/api/v1/sessions";
    private static final String REFRESH = "/api/v1/sessions/refresh";
    private static final String CURRENT_SESSION = "/api/v1/sessions/current";
    private static final String COOKIE = "urbanpulse_refresh_token";
    private static final String OWN_ORIGIN = "http://localhost";
    private static final String PASSWORD = "Correct-Horse-Battery-9";
    private static final int FOURTEEN_DAYS = 14 * 24 * 60 * 60;

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;

    private String email;
    private String clientAddress;

    @BeforeEach
    void signUpAFreshCitizen() throws Exception {
        var id = UUID.randomUUID().toString();
        email = "web-" + id + "@example.com";
        clientAddress = "10.70." + (id.hashCode() & 0xff) + "." + ((id.hashCode() >> 8) & 0xff);
        mvc.perform(
                        json(
                                post(REGISTRATIONS),
                                "{\"name\":\"Web Citizen\",\"email\":\"%s\",\"password\":\"%s\"}"
                                        .formatted(email, PASSWORD)))
                .andExpect(status().isCreated());
    }

    @Test
    void signInWithTheCookieSetsItAndLeavesTheTokenOutOfTheBody() throws Exception {
        // Act
        var result = signIn("COOKIE");

        // Assert
        result.andExpect(status().isCreated())
                .andExpect(jsonPath("$.accessToken").isNotEmpty())
                .andExpect(jsonPath("$.refreshTokenExpiresAt").isNotEmpty())
                .andExpect(jsonPath("$.refreshToken").doesNotExist())
                .andExpect(cookie().httpOnly(COOKIE, true))
                .andExpect(cookie().secure(COOKIE, true))
                .andExpect(cookie().sameSite(COOKIE, "Strict"))
                .andExpect(cookie().path(COOKIE, "/api/v1/sessions"))
                .andExpect(cookie().maxAge(COOKIE, FOURTEEN_DAYS));
        assertThat(cookieOf(result.andReturn())).isNotEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"BODY", ""})
    void signInWithTheBodyOrWithoutAskingWorksAsBefore(String transport) throws Exception {
        // Act
        var result = signIn(transport);

        // Assert
        result.andExpect(status().isCreated())
                .andExpect(jsonPath("$.refreshToken").isNotEmpty())
                .andExpect(header().doesNotExist(HttpHeaders.SET_COOKIE));
    }

    @Test
    void refreshWithTheCookieRotatesItAndRejectsTheOldOne() throws Exception {
        // Arrange
        var first = cookieOf(signIn("COOKIE").andReturn());

        // Act
        var rotated = refreshWithCookie(first, OWN_ORIGIN);

        // Assert
        rotated.andExpect(status().isOk())
                .andExpect(jsonPath("$.accessToken").isNotEmpty())
                .andExpect(jsonPath("$.refreshToken").doesNotExist())
                .andExpect(cookie().httpOnly(COOKIE, true))
                .andExpect(cookie().maxAge(COOKIE, FOURTEEN_DAYS));
        var second = cookieOf(rotated.andReturn());
        assertThat(second).isNotEmpty().isNotEqualTo(first);
        // The old cookie is now a reuse: refused and cleared, and every session ends (#125).
        expectInvalidAndCleared(refreshWithCookie(first, OWN_ORIGIN));
        expectInvalidAndCleared(refreshWithCookie(second, OWN_ORIGIN));
    }

    @Test
    void refreshWithoutBodyNorCookieIsInvalid() throws Exception {
        // Act
        var result = mvc.perform(withClient(post(REFRESH)).header(HttpHeaders.ORIGIN, OWN_ORIGIN));

        // Assert
        expectProblem(result, 401, "INVALID_REFRESH_TOKEN")
                .andExpect(header().doesNotExist(HttpHeaders.SET_COOKIE));
    }

    @Test
    void anUnknownCookieIsInvalidAndCleared() throws Exception {
        expectInvalidAndCleared(refreshWithCookie("unknown-" + UUID.randomUUID(), OWN_ORIGIN));
    }

    @Test
    void aCookieAndABodyTogetherAreInvalidAndRotateNothing() throws Exception {
        // Arrange
        var fromCookie = cookieOf(signIn("COOKIE").andReturn());
        var fromBody = read(signIn("BODY"), "$.refreshToken");

        // Act
        var result =
                mvc.perform(
                        json(post(REFRESH), "{\"refreshToken\":\"%s\"}".formatted(fromBody))
                                .header(HttpHeaders.ORIGIN, OWN_ORIGIN)
                                .cookie(new Cookie(COOKIE, fromCookie)));

        // Assert
        expectInvalidAndCleared(result);
        assertThat(activeSessions()).isEqualTo(2);
    }

    @ParameterizedTest
    @ValueSource(strings = {"https://evil.example", "http://localhost:5173", "null", ""})
    void aRefreshWithTheCookieFromAnotherOriginIsRefusedAndRotatesNothing(String origin)
            throws Exception {
        // Arrange
        var token = cookieOf(signIn("COOKIE").andReturn());

        // Act
        var result = refreshWithCookie(token, origin.isEmpty() ? null : origin);

        // Assert
        expectProblem(result, 403, "FOREIGN_ORIGIN")
                .andExpect(header().doesNotExist(HttpHeaders.SET_COOKIE));
        refreshWithCookie(token, OWN_ORIGIN).andExpect(status().isOk());
    }

    @Test
    void theMobileRefreshWithTheBodyNeedsNoOrigin() throws Exception {
        // Arrange
        var token = read(signIn("BODY"), "$.refreshToken");

        // Act
        var result = mvc.perform(json(post(REFRESH), "{\"refreshToken\":\"%s\"}".formatted(token)));

        // Assert
        result.andExpect(status().isOk())
                .andExpect(jsonPath("$.refreshToken").isNotEmpty())
                .andExpect(header().doesNotExist(HttpHeaders.SET_COOKIE));
    }

    @Test
    void signOutWithTheCookieRevokesTheSessionAndClearsIt() throws Exception {
        // Arrange
        var session = signIn("COOKIE").andReturn();
        var token = cookieOf(session);
        var accessToken = read(session, "$.accessToken");

        // Act
        var result =
                mvc.perform(
                        withClient(delete(CURRENT_SESSION))
                                .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken)
                                .header(HttpHeaders.ORIGIN, OWN_ORIGIN)
                                .cookie(new Cookie(COOKIE, token)));

        // Assert
        result.andExpect(status().isNoContent()).andExpect(cookie().maxAge(COOKIE, 0));
        assertThat(activeSessions()).isZero();
        expectInvalidAndCleared(refreshWithCookie(token, OWN_ORIGIN));
    }

    @Test
    void aSignOutWithTheCookieFromAnotherOriginRevokesNothing() throws Exception {
        // Arrange
        var session = signIn("COOKIE").andReturn();

        // Act
        var result =
                mvc.perform(
                        withClient(delete(CURRENT_SESSION))
                                .header(
                                        HttpHeaders.AUTHORIZATION,
                                        "Bearer " + read(session, "$.accessToken"))
                                .header(HttpHeaders.ORIGIN, "https://evil.example")
                                .cookie(new Cookie(COOKIE, cookieOf(session))));

        // Assert
        expectProblem(result, 403, "FOREIGN_ORIGIN");
        assertThat(activeSessions()).isEqualTo(1);
    }

    @Test
    void signInIgnoresTheCookieTheBrowserSendsWithIt() throws Exception {
        // Arrange
        var token = cookieOf(signIn("COOKIE").andReturn());

        // Act
        var result =
                mvc.perform(
                        json(
                                        post(SESSIONS),
                                        "{\"email\":\"%s\",\"password\":\"%s\"}"
                                                .formatted(email, PASSWORD))
                                .header(HttpHeaders.ORIGIN, "https://evil.example")
                                .cookie(new Cookie(COOKIE, token)));

        // Assert
        result.andExpect(status().isCreated()).andExpect(jsonPath("$.refreshToken").isNotEmpty());
        refreshWithCookie(token, OWN_ORIGIN).andExpect(status().isOk());
    }

    private ResultActions signIn(String transport) throws Exception {
        var field =
                transport.isEmpty() ? "" : ",\"refreshTokenTransport\":\"%s\"".formatted(transport);
        return mvc.perform(
                json(
                        post(SESSIONS),
                        "{\"email\":\"%s\",\"password\":\"%s\"%s}"
                                .formatted(email, PASSWORD, field)));
    }

    private ResultActions refreshWithCookie(String token, String origin) throws Exception {
        var request = withClient(post(REFRESH)).cookie(new Cookie(COOKIE, token));
        if (origin != null) {
            request.header(HttpHeaders.ORIGIN, origin);
        }
        return mvc.perform(request);
    }

    private static void expectInvalidAndCleared(ResultActions result) throws Exception {
        expectProblem(result, 401, "INVALID_REFRESH_TOKEN")
                .andExpect(cookie().maxAge(COOKIE, 0))
                .andExpect(cookie().path(COOKIE, "/api/v1/sessions"));
    }

    private static ResultActions expectProblem(ResultActions result, int status, String code)
            throws Exception {
        return result.andExpect(status().is(status))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.code").value(code));
    }

    private int activeSessions() {
        Integer count =
                jdbc.queryForObject(
                        "SELECT count(*) FROM refresh_token t JOIN users u ON u.id = t.user_id"
                                + " WHERE u.email = ? AND t.revoked_at IS NULL",
                        Integer.class,
                        email);
        return count == null ? 0 : count;
    }

    private static String cookieOf(MvcResult result) {
        var cookie = result.getResponse().getCookie(COOKIE);
        assertThat(cookie).as("the refresh token cookie").isNotNull();
        return cookie.getValue();
    }

    private static String read(ResultActions result, String path) throws Exception {
        return read(result.andReturn(), path);
    }

    private static String read(MvcResult result, String path) throws Exception {
        return JsonPath.read(result.getResponse().getContentAsString(), path);
    }

    private MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder request, String body) {
        return withClient(request).contentType(MediaType.APPLICATION_JSON).content(body);
    }

    private MockHttpServletRequestBuilder withClient(MockHttpServletRequestBuilder request) {
        return request.with(
                mockRequest -> {
                    mockRequest.setRemoteAddr(clientAddress);
                    return mockRequest;
                });
    }
}
