package es.uma.urbanpulse.urbancontext.service;

/**
 * A check of a file of polygons found nothing it can use: the portal did not answer in time, it
 * answered an error, or the file did not pass the checks of ADR-0028. The copy in use stays, and
 * the message, which says why, goes to the log.
 */
public class BoundaryDownloadException extends RuntimeException {

    public BoundaryDownloadException(String message) {
        super(message);
    }

    public BoundaryDownloadException(String message, Throwable cause) {
        super(message, cause);
    }
}
