package es.uma.urbanpulse.incidents.repository;

/**
 * A citizen with a report in an incident, their channel settings, and their oldest report there:
 * its id and its title (#373).
 */
public record ReportRecipient(
        Long citizenId, boolean notifyByEmail, boolean notifyByPush, Long reportId, String title) {}
