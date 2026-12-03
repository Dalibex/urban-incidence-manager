package es.uma.urbanpulse.identity.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;

/**
 * Token pair of a session (ADR-0004), as {@code SessionResponse} in the contract. A client that
 * keeps its refresh token in the cookie of ADR-0033 gets the answer {@link #withoutRefreshToken()}.
 */
public record SessionResponse(
        String tokenType,
        String accessToken,
        Instant accessTokenExpiresAt,
        @JsonInclude(JsonInclude.Include.NON_NULL) String refreshToken,
        Instant refreshTokenExpiresAt)
        implements SignInResponse {

    private static final String BEARER = "Bearer";

    public SessionResponse(
            String accessToken,
            Instant accessTokenExpiresAt,
            String refreshToken,
            Instant refreshTokenExpiresAt) {
        this(BEARER, accessToken, accessTokenExpiresAt, refreshToken, refreshTokenExpiresAt);
    }

    /** The same answer with the refresh token left out, because it travels in the cookie. */
    public SessionResponse withoutRefreshToken() {
        return new SessionResponse(
                tokenType, accessToken, accessTokenExpiresAt, null, refreshTokenExpiresAt);
    }

    /** Keeps both tokens out of logs: whoever reads them can use them. */
    @Override
    public String toString() {
        return "SessionResponse[accessTokenExpiresAt="
                + accessTokenExpiresAt
                + ", refreshTokenExpiresAt="
                + refreshTokenExpiresAt
                + "]";
    }
}
