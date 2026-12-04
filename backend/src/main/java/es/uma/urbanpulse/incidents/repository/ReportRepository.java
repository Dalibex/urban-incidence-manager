package es.uma.urbanpulse.incidents.repository;

import es.uma.urbanpulse.incidents.entity.Incident;
import es.uma.urbanpulse.incidents.entity.IncidentStatus;
import es.uma.urbanpulse.incidents.entity.Report;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/** The citizens' reports (ADR-0029). */
public interface ReportRepository extends JpaRepository<Report, Long> {

    /**
     * The report a citizen sent with an {@code Idempotency-Key} (#289), with the incidents a retry
     * answers with, which the answer needs after the transaction ends.
     */
    @EntityGraph(
            attributePaths = {
                "category",
                "incident",
                "incident.category",
                "incident.location",
                "originIncident",
                "originIncident.category",
                "originIncident.location",
                "originIncident.mergedInto"
            })
    @Query(
            "select r from Report r"
                    + " where r.reporter.id = :reporterId and r.idempotencyKey.value = :key")
    Optional<Report> findByIdempotencyKey(
            @Param("reporterId") Long reporterId, @Param("key") UUID key);

    /** A citizen's report with the incident it belongs to now; empty if it is another's. */
    @EntityGraph(
            attributePaths = {
                "category",
                "incident",
                "incident.category",
                "originIncident",
                "originIncident.location"
            })
    @Query(
            "select r from Report r"
                    + " where r.publicId = :reportId and r.reporter.publicId = :citizenId")
    Optional<Report> findOwn(@Param("reportId") UUID reportId, @Param("citizenId") UUID citizenId);

    /** One page of a citizen's reports, newest first ({@code ix_report_reporter_reported_at}). */
    @EntityGraph(
            attributePaths = {
                "category",
                "incident",
                "incident.category",
                "originIncident",
                "originIncident.location"
            })
    @Query(
            value =
                    "select r from Report r where r.reporter.publicId = :citizenId"
                            + " order by r.reportedAt desc, r.id desc",
            countQuery = "select count(r) from Report r where r.reporter.publicId = :citizenId")
    Page<Report> findOwnNewestFirst(@Param("citizenId") UUID citizenId, Pageable page);

    /**
     * One page of a citizen's reports whose incident is now in one of {@code statuses}, newest
     * first, as {@link #findOwnNewestFirst}: the open and the closed reports of #339.
     */
    @EntityGraph(
            attributePaths = {
                "category",
                "incident",
                "incident.category",
                "originIncident",
                "originIncident.location"
            })
    @Query(
            value =
                    "select r from Report r where r.reporter.publicId = :citizenId"
                            + " and r.incident.status in :statuses"
                            + " order by r.reportedAt desc, r.id desc",
            countQuery =
                    "select count(r) from Report r where r.reporter.publicId = :citizenId"
                            + " and r.incident.status in :statuses")
    Page<Report> findOwnInStatusesNewestFirst(
            @Param("citizenId") UUID citizenId,
            @Param("statuses") Collection<IncidentStatus> statuses,
            Pageable page);

    /** One page of the reports of an incident, oldest first ({@code ix_report_incident_id}). */
    @EntityGraph(attributePaths = {"category", "originIncident"})
    @Query(
            value =
                    "select r from Report r where r.incident.id = :incidentId"
                            + " order by r.reportedAt asc, r.id asc",
            countQuery = "select count(r) from Report r where r.incident.id = :incidentId")
    Page<Report> findOfIncident(@Param("incidentId") Long incidentId, Pageable page);

    /** The report that opened an incident. Every incident has one (V32). */
    Optional<Report> findByOriginIncidentId(Long incidentId);

    /**
     * The key of the incident the report belongs to now, read from the database and not from the
     * report already loaded, so it sees a merge committed since.
     */
    @Query("select r.incident.id from Report r where r.id = :id")
    Optional<Long> findIncidentIdById(@Param("id") Long id);

    /** The public ids of the reports of an incident, oldest first. */
    @Query(
            "select r.publicId from Report r where r.incident.id = :incidentId"
                    + " order by r.reportedAt asc, r.id asc")
    List<UUID> findPublicIdsOfIncident(@Param("incidentId") Long incidentId);

    /**
     * One row per enabled citizen with a report in the incident now, with the title of their oldest
     * report there (lowest {@code reported_at}, then lowest id), and its id.
     */
    @Query(
            "select new es.uma.urbanpulse.incidents.repository.ReportRecipient(r.reporter.id,"
                    + " r.reporter.notifyByEmail, r.reporter.notifyByPush, r.id, r.title)"
                    + " from Report r where r.incident.id = :incidentId and r.reporter.enabled = true"
                    + " and not exists (select 1 from Report o where o.reporter = r.reporter"
                    + " and o.incident.id = :incidentId and (o.reportedAt < r.reportedAt"
                    + " or (o.reportedAt = r.reportedAt and o.id < r.id)))"
                    + " order by r.reporter.id")
    List<ReportRecipient> findRecipientsOfIncident(@Param("incidentId") Long incidentId);

    /**
     * Like {@link #findRecipientsOfIncident}, for the reports with these public ids, wherever they
     * are now.
     */
    @Query(
            "select new es.uma.urbanpulse.incidents.repository.ReportRecipient(r.reporter.id,"
                    + " r.reporter.notifyByEmail, r.reporter.notifyByPush, r.id, r.title)"
                    + " from Report r where r.publicId in :reportIds and r.reporter.enabled = true"
                    + " and not exists (select 1 from Report o where o.reporter = r.reporter"
                    + " and o.publicId in :reportIds and (o.reportedAt < r.reportedAt"
                    + " or (o.reportedAt = r.reportedAt and o.id < r.id)))"
                    + " order by r.reporter.id")
    List<ReportRecipient> findRecipientsOfReports(@Param("reportIds") Collection<UUID> reportIds);

    /**
     * Moves every report of an incident to another one, in a merge (ADR-0029, "The merge", step 4).
     *
     * @return how many moved
     */
    @Modifying(flushAutomatically = true)
    @Query("update Report r set r.incident = :to where r.incident = :from")
    int moveReports(@Param("from") Incident from, @Param("to") Incident to);
}
