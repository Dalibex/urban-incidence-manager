package es.uma.urbanpulse.identity.dto;

import es.uma.urbanpulse.shared.text.Text;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;

/**
 * Body of {@code createMfaVerification}. {@code refreshTokenTransport} is optional: without it the
 * refresh token comes in the body (ADR-0033).
 */
public record CreateMfaVerificationRequest(
        @NotNull @Text(max = 200, visible = false) String challengeToken,
        @NotNull @Pattern(regexp = "^[0-9]{6}$") String code,
        RefreshTokenTransport refreshTokenTransport) {

    @Override
    public String toString() {
        return "CreateMfaVerificationRequest[challengeToken=***, code=***, refreshTokenTransport="
                + refreshTokenTransport
                + "]";
    }
}
