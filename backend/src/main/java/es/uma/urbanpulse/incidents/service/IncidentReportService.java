package es.uma.urbanpulse.incidents.service;

import es.uma.urbanpulse.geospatial.service.DistrictLookup;
import es.uma.urbanpulse.identity.entity.User;
import es.uma.urbanpulse.identity.repository.UserRepository;
import es.uma.urbanpulse.incidents.dto.CreateIncidentRequest;
import es.uma.urbanpulse.incidents.entity.Category;
import es.uma.urbanpulse.incidents.entity.IdempotencyKey;
import es.uma.urbanpulse.incidents.entity.Incident;
import es.uma.urbanpulse.incidents.entity.InvalidIncidentDataException;
import es.uma.urbanpulse.incidents.entity.Location;
import es.uma.urbanpulse.incidents.entity.Report;
import es.uma.urbanpulse.incidents.repository.CategoryRepository;
import es.uma.urbanpulse.incidents.repository.IncidentRepository;
import es.uma.urbanpulse.incidents.repository.ReportRepository;
import es.uma.urbanpulse.urbancontext.service.UrbanContextService;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import java.time.Clock;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;
import org.locationtech.jts.geom.Coordinate;
import org.springframework.security.authentication.InsufficientAuthenticationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

@Service
public class IncidentReportService {

    private final IncidentRepository incidents;
    private final ReportRepository reports;
    private final CategoryRepository categories;
    private final UserRepository users;
    private final UrbanContextService urbanContexts;
    private final DistrictLookup districts;
    private final Clock clock;
    // A business metric next to the technical ones of Micrometer, read by the load tests in
    // Grafana: how many reports the system accepts while it is under load.
    private final Counter incidentsCreated;

    public IncidentReportService(
            IncidentRepository incidents,
            ReportRepository reports,
            CategoryRepository categories,
            UserRepository users,
            UrbanContextService urbanContexts,
            DistrictLookup districts,
            Clock clock,
            MeterRegistry meterRegistry) {
        this.incidents = incidents;
        this.reports = reports;
        this.urbanContexts = urbanContexts;
        this.districts = districts;
        this.categories = categories;
        this.users = users;
        this.clock = clock;
        this.incidentsCreated =
                // Not "...created": Prometheus reserves the _created suffix and would drop it.
                Counter.builder("urbanpulse.incidents.reported")
                        .description("Incidents reported and stored")
                        .register(meterRegistry);
    }

    /**
     * The citizen operation of ADR-0029, {@code createReport}: a report sent without an {@code
     * Idempotency-Key}. Every call creates a report and the incident it opens.
     */
    @Transactional
    public Report createReport(CreateIncidentRequest request, UUID reporterId) {
        User reporter =
                users.findByPublicId(reporterId).orElseThrow(IncidentReportService::unknownUser);
        return report(request, reporter, null);
    }

    /**
     * A report sent with an {@code Idempotency-Key} (#289). A key this citizen already used with
     * the same report returns that report, as it is now, and creates nothing; with a different
     * report it is refused.
     *
     * @throws IdempotencyKeyReusedException if the key was used for a different report
     */
    @Transactional
    public Report createReport(
            CreateIncidentRequest request, UUID reporterId, UUID idempotencyKey) {
        Objects.requireNonNull(idempotencyKey, "idempotencyKey");
        // Locked until the transaction ends: two requests with the same key at once are checked
        // one after the other, so the second finds the report of the first instead of creating
        // another. The unique constraint of V32 is the database rule behind it.
        User reporter =
                users.findLockedByPublicId(reporterId)
                        .orElseThrow(IncidentReportService::unknownUser);
        var key = new IdempotencyKey(idempotencyKey, ReportFingerprint.of(request));
        var previous = reports.findByIdempotencyKey(reporter.getId(), idempotencyKey);
        if (previous.isPresent()) {
            var stored = previous.get();
            // Found by its key, so it has one.
            if (!stored.idempotencyKey().orElseThrow().isSameRequest(key.requestHash())) {
                throw new IdempotencyKeyReusedException();
            }
            return stored;
        }
        return report(request, reporter, key);
    }

    /**
     * {@code createIncident}, the citizen operation of before ADR-0029, kept for one release so the
     * installed mobile app does not break: it creates a report too, and answers with the incident
     * the report opened.
     */
    @Transactional
    public Incident createIncident(CreateIncidentRequest request, UUID reporterId) {
        return createReport(request, reporterId).getOriginIncident();
    }

    /**
     * The same with an {@code Idempotency-Key}. A retry answers with the incident the report
     * opened, as it is now: {@code MERGED} and pointing to the incident it joined, if an operator
     * merged it meanwhile, never that other incident (ADR-0029, "A retry after a merge").
     *
     * @throws IdempotencyKeyReusedException if the key was used for a different report
     */
    @Transactional
    public Incident createIncident(
            CreateIncidentRequest request, UUID reporterId, UUID idempotencyKey) {
        return createReport(request, reporterId, idempotencyKey).getOriginIncident();
    }

    /**
     * @param key {@code null} for a report sent without an {@code Idempotency-Key}
     */
    private Report report(CreateIncidentRequest request, User reporter, IdempotencyKey key) {
        Category category = null;
        if (request.categoryId() != null) {
            category =
                    categories
                            .findByPublicId(request.categoryId())
                            .orElseThrow(InvalidIncidentDataException::invalidCategory);
            if (!Boolean.TRUE.equals(category.getIsActive())) {
                throw InvalidIncidentDataException.invalidCategory();
            }
        }

        var reported = request.location();
        var location = new Location();
        location.setCoordinates(
                Location.WGS84.createPoint(
                        new Coordinate(reported.longitude(), reported.latitude())));
        location.setAccuracy(reported.accuracy());
        // From the boundaries in the database, never from the portal: PENDING while there is no
        // copy of them (RF21, RF26). The address waits for its worker (#375).
        districts.resolve(location);

        Instant now = Instant.now(clock);
        var incident =
                Incident.report(
                        reporter, request.title(), request.description(), category, location, now);
        Incident saved = incidents.saveAndFlush(incident);
        // The report that opens it, in the same transaction (ADR-0029). The incident keeps no key:
        // a retry finds the report.
        var report = reports.saveAndFlush(Report.opening(saved, key));
        // Only a PENDING row in the same transaction: the weather is fetched after the report, so a
        // source that is down never delays or fails it (RF26, ADR-0018).
        urbanContexts.createPending(saved);
        // Counted once the report is committed: a rejected report, or one whose transaction rolls
        // back, is never counted.
        TransactionSynchronizationManager.registerSynchronization(
                new TransactionSynchronization() {
                    @Override
                    public void afterCommit() {
                        incidentsCreated.increment();
                    }
                });
        return report;
    }

    private static InsufficientAuthenticationException unknownUser() {
        return new InsufficientAuthenticationException("The user does not exist");
    }
}
