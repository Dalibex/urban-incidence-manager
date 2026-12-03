package es.uma.urbanpulse.identity.controller;

import es.uma.urbanpulse.shared.web.ApiProblemException;
import org.springframework.http.HttpStatus;

/**
 * A refresh or a sign-out that carries the refresh token cookie from another origin, or with no
 * {@code Origin} (ADR-0033): {@code 403 FOREIGN_ORIGIN}, and nothing is rotated or revoked.
 */
class ForeignOriginException extends ApiProblemException {

    ForeignOriginException() {
        super(
                HttpStatus.FORBIDDEN,
                "FOREIGN_ORIGIN",
                "This request does not come from the UrbanPulse web app.");
    }
}
