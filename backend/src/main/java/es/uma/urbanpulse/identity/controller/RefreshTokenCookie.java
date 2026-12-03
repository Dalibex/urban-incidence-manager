package es.uma.urbanpulse.identity.controller;

import es.uma.urbanpulse.identity.dto.RefreshTokenTransport;
import es.uma.urbanpulse.identity.dto.SessionResponse;
import es.uma.urbanpulse.identity.service.AccountSecurityProperties;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.time.Duration;
import java.util.Arrays;
import java.util.Optional;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import org.springframework.stereotype.Component;

/**
 * The cookie that carries the refresh token of the web app (ADR-0033): {@code HttpOnly; Secure;
 * SameSite=Strict; Path=/api/v1/sessions}, with {@code Max-Age} equal to {@code REFRESH_TOKEN_TTL}.
 * Only {@code createSession} and {@code createMfaVerification} set it, and only {@code
 * refreshSession} and {@code deleteCurrentSession} read it and set or clear it again.
 *
 * <p>Never without {@code Secure}: on plain HTTP outside {@code localhost} the browser does not
 * store it, and the web app asks for the body there instead.
 */
@Component
class RefreshTokenCookie {

    static final String NAME = "urbanpulse_refresh_token";
    static final String PATH = "/api/v1/sessions";

    private final Duration maxAge;

    RefreshTokenCookie(AccountSecurityProperties properties) {
        this.maxAge = properties.refreshTokenTtl();
    }

    /**
     * The answer of a new session as the client asked for it: unchanged for {@code BODY}; for
     * {@code COOKIE}, the refresh token goes into the cookie and leaves the body.
     */
    SessionResponse deliver(
            SessionResponse session,
            RefreshTokenTransport transport,
            HttpServletResponse response) {
        if (RefreshTokenTransport.orDefault(transport) == RefreshTokenTransport.BODY) {
            return session;
        }
        set(session, response);
        return session.withoutRefreshToken();
    }

    /** Sets the cookie with the refresh token of the session and leaves it out of the body. */
    SessionResponse rotate(SessionResponse session, HttpServletResponse response) {
        set(session, response);
        return session.withoutRefreshToken();
    }

    /** Tells the browser to drop the cookie ({@code Max-Age=0}). */
    void clear(HttpServletResponse response) {
        response.addHeader(HttpHeaders.SET_COOKIE, cookie("", Duration.ZERO).toString());
    }

    /** The refresh token of the cookie, if the request carries one, even an empty one. */
    Optional<String> read(HttpServletRequest request) {
        Cookie[] cookies = request.getCookies();
        if (cookies == null) {
            return Optional.empty();
        }
        return Arrays.stream(cookies)
                .filter(cookie -> NAME.equals(cookie.getName()))
                .map(cookie -> cookie.getValue() == null ? "" : cookie.getValue())
                .findFirst();
    }

    private void set(SessionResponse session, HttpServletResponse response) {
        response.addHeader(
                HttpHeaders.SET_COOKIE, cookie(session.refreshToken(), maxAge).toString());
    }

    private static ResponseCookie cookie(String value, Duration age) {
        return ResponseCookie.from(NAME, value)
                .httpOnly(true)
                .secure(true)
                .sameSite("Strict")
                .path(PATH)
                .maxAge(age)
                .build();
    }
}
