package es.uma.urbanpulse.incidents.service;

import es.uma.urbanpulse.shared.web.ApiProblemException;
import java.util.UUID;
import org.springframework.http.HttpStatus;

/**
 * The report does not exist or another citizen sent it ({@code 404}): both get the same answer, so
 * the API does not reveal which ids exist (docs/security.md).
 */
public class ReportNotFoundException extends ApiProblemException {

    public ReportNotFoundException(UUID reportId) {
        super(HttpStatus.NOT_FOUND, "Report " + reportId + " does not exist.");
    }
}
