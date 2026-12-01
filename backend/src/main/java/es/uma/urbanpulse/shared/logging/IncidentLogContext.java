package es.uma.urbanpulse.shared.logging;

import java.util.UUID;
import org.slf4j.MDC;

/**
 * The incident a log line is about: while it is open, every line of the thread carries the
 * incident's public id in the MDC key {@code incidentId}, a field of the structured logs
 * (ADR-0030). Only the public UUID is written, never the internal key, the position or any text of
 * the report.
 */
public final class IncidentLogContext {

    public static final String MDC_KEY = "incidentId";

    private IncidentLogContext() {}

    /** Close it when the work on the incident ends, so the thread's next lines do not carry it. */
    public static MDC.MDCCloseable about(UUID incidentId) {
        return MDC.putCloseable(MDC_KEY, incidentId.toString());
    }
}
