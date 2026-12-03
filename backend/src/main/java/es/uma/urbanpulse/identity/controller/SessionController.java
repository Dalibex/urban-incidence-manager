package es.uma.urbanpulse.identity.controller;

import es.uma.urbanpulse.identity.dto.CreateSessionRequest;
import es.uma.urbanpulse.identity.dto.RefreshSessionRequest;
import es.uma.urbanpulse.identity.dto.SessionResponse;
import es.uma.urbanpulse.identity.dto.SignInResponse;
import es.uma.urbanpulse.identity.service.InvalidRefreshTokenException;
import es.uma.urbanpulse.identity.service.SessionService;
import es.uma.urbanpulse.shared.security.AuthenticatedUser;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * {@code createSession}, {@code refreshSession} and {@code deleteCurrentSession}. The web app keeps
 * its refresh token in a cookie and the mobile app in the body (ADR-0033, {@link
 * RefreshTokenCookie}); the refresh and the sign-out only read the cookie from the app's own origin
 * ({@link SameOrigin}).
 */
@RestController
@RequestMapping("/api/v1/sessions")
class SessionController {

    private final SessionService sessions;
    private final RefreshTokenCookie cookie;

    SessionController(SessionService sessions, RefreshTokenCookie cookie) {
        this.sessions = sessions;
        this.cookie = cookie;
    }

    /**
     * {@code 202} with a challenge when the account needs its second factor (#57). The cookie that
     * the browser sends here, because of its path, is ignored.
     */
    @PostMapping
    ResponseEntity<SignInResponse> signIn(
            @Valid @RequestBody CreateSessionRequest body,
            HttpServletRequest request,
            HttpServletResponse response) {
        var answer = sessions.signIn(body, ClientAddress.of(request));
        if (answer instanceof SessionResponse session) {
            return ResponseEntity.status(HttpStatus.CREATED)
                    .body(cookie.deliver(session, body.refreshTokenTransport(), response));
        }
        return ResponseEntity.status(HttpStatus.ACCEPTED).body(answer);
    }

    /**
     * The refresh token comes from the body or from the cookie, never both. With the cookie the
     * answer rotates it, and a refused one is cleared. With neither, the answer is the same {@code
     * 401}: that is how the web app learns at start that there is no session.
     */
    @PostMapping("/refresh")
    SessionResponse refresh(
            @Valid @RequestBody(required = false) RefreshSessionRequest body,
            HttpServletRequest request,
            HttpServletResponse response) {
        var fromCookie = cookie.read(request);
        if (fromCookie.isEmpty()) {
            if (body == null) {
                throw new InvalidRefreshTokenException();
            }
            return sessions.refresh(body.refreshToken());
        }
        if (!SameOrigin.of(request)) {
            throw new ForeignOriginException();
        }
        try {
            if (body != null || fromCookie.get().isEmpty()) {
                throw new InvalidRefreshTokenException();
            }
            return cookie.rotate(sessions.refresh(fromCookie.get()), response);
        } catch (InvalidRefreshTokenException e) {
            cookie.clear(response);
            throw e;
        }
    }

    /** Revokes the session of the access token, and clears the cookie if the request has one. */
    @DeleteMapping("/current")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void signOut(
            @AuthenticationPrincipal AuthenticatedUser user,
            HttpServletRequest request,
            HttpServletResponse response) {
        var withCookie = cookie.read(request).isPresent();
        if (withCookie && !SameOrigin.of(request)) {
            throw new ForeignOriginException();
        }
        sessions.signOut(user.sessionId());
        if (withCookie) {
            cookie.clear(response);
        }
    }
}
