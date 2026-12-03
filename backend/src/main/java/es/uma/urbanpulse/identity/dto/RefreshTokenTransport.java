package es.uma.urbanpulse.identity.dto;

/**
 * How the client of {@code createSession} and {@code createMfaVerification} gets its refresh token
 * (ADR-0033): in the body ({@link #BODY}, the default, the mobile app) or in an {@code HttpOnly}
 * cookie that only the session endpoints read ({@link #COOKIE}, the web app in a secure context).
 */
public enum RefreshTokenTransport {
    BODY,
    COOKIE;

    /** A request without the field asks for the body, as every client did before ADR-0033. */
    public static RefreshTokenTransport orDefault(RefreshTokenTransport transport) {
        return transport == null ? BODY : transport;
    }
}
