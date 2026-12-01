package es.uma.urbanpulse.incidents.entity;

import es.uma.urbanpulse.shared.error.FieldError;
import es.uma.urbanpulse.shared.error.InvalidDataException;
import java.util.List;

/**
 * The change is allowed, but its data is missing or not valid: a reason (ADR-0020, "Required
 * data"), an active department and technician for an assignment, the category and priority of an
 * incident being validated, or the justification of a priority. One {@link FieldError} per field.
 */
public class InvalidIncidentDataException extends InvalidDataException {

    public static InvalidIncidentDataException invalidCategory() {
        return new InvalidIncidentDataException(
                List.of(
                        new FieldError(
                                "categoryId", "The category does not exist or is not active.")));
    }

    /**
     * Ids in the request that point to nothing, such as an unknown department: found by the service
     * that looks them up, before the entity can check the data.
     */
    public static InvalidIncidentDataException unknownReferences(List<FieldError> fieldErrors) {
        return new InvalidIncidentDataException(fieldErrors);
    }

    /** The {@code version} of a status change or a classification is missing or negative. */
    public static InvalidIncidentDataException invalidVersion() {
        return new InvalidIncidentDataException(
                List.of(new FieldError("version", "Send the version of the incident you read.")));
    }

    /**
     * The incident already has as many photos as {@code EVIDENCE_MAX_FILES_PER_INCIDENT} allows.
     */
    public static InvalidIncidentDataException tooManyFiles(int maxFilesPerIncident) {
        return new InvalidIncidentDataException(
                List.of(
                        new FieldError(
                                "file",
                                "An incident can have at most "
                                        + maxFilesPerIncident
                                        + " photos.")));
    }

    /**
     * The image declares more than {@link ImageDimensions#MAX_PIXELS} pixels, the limit of the
     * evidence policy (ADR-0027).
     */
    public static InvalidIncidentDataException tooManyPixels() {
        return new InvalidIncidentDataException(
                List.of(
                        new FieldError(
                                "file",
                                "The image can have at most "
                                        + ImageDimensions.MAX_PIXELS / 1_000_000
                                        + " megapixels.")));
    }

    /**
     * The storage provider refused the image itself, such as one whose header cannot be read: the
     * same file would be refused again (ADR-0027).
     */
    public static InvalidIncidentDataException imageRefused() {
        return new InvalidIncidentDataException(
                List.of(
                        new FieldError(
                                "file", "The image cannot be processed. Send another one.")));
    }

    /** The name of the uploaded file holds U+0000, which PostgreSQL cannot store. */
    public static InvalidIncidentDataException invalidFileName() {
        return new InvalidIncidentDataException(
                List.of(
                        new FieldError(
                                "file",
                                "The name of the file cannot contain the null character.")));
    }

    InvalidIncidentDataException(List<FieldError> fieldErrors) {
        super(fieldErrors);
    }

    /**
     * Every invalid field of a classification: the category the service looks up, and the priority
     * and its justification ({@link Incident#priorityErrors}), reported at once.
     */
    public static InvalidIncidentDataException of(List<FieldError> fieldErrors) {
        return new InvalidIncidentDataException(fieldErrors);
    }
}
