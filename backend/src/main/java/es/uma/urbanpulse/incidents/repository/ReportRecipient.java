package es.uma.urbanpulse.incidents.repository;

/**
 * A citizen with a report in an incident, their channel settings, and the title of their oldest
 * report there (#373).
 */
public record ReportRecipient(
        Long citizenId, boolean notifyByEmail, boolean notifyByPush, String title) {}
