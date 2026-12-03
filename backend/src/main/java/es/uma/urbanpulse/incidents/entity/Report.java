package es.uma.urbanpulse.incidents.entity;

import es.uma.urbanpulse.identity.entity.User;
import jakarta.persistence.Column;
import jakarta.persistence.Embedded;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import java.time.OffsetDateTime;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.UuidGenerator;
import org.locationtech.jts.geom.Point;

/**
 * What a citizen sent (ADR-0029): their text, position, category and time, kept apart from the
 * incident that staff manage. Every report opens its own incident ({@link #getOriginIncident()},
 * never changed) and belongs to it until an operator merges that incident into another one: then it
 * belongs to the incident that remains ({@link #getIncident()}). Only the merge moves it, with
 * {@code ReportRepository.moveReports} in the transaction of {@link Incident#mergeInto}.
 */
@Entity
@Table(name = "report")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class Report {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @UuidGenerator(style = UuidGenerator.Style.VERSION_7)
    @Column(name = "public_id", nullable = false, updatable = false, unique = true)
    private UUID publicId;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "reporter_id", nullable = false, updatable = false)
    private User reporter;

    /** The incident it belongs to now. */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "incident_id", nullable = false)
    private Incident incident;

    /** The incident it opened. */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "origin_incident_id", nullable = false, updatable = false)
    private Incident originIncident;

    /** The category the citizen chose; {@code null} when they chose none. */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "category_id", updatable = false)
    private Category category;

    @Column(nullable = false, updatable = false)
    private String title;

    @Column(nullable = false, updatable = false, columnDefinition = "text")
    private String description;

    @Column(nullable = false, updatable = false, columnDefinition = "geography(Point,4326)")
    private Point coordinates;

    @Column(updatable = false)
    private Double accuracy;

    @Column(name = "reported_at", nullable = false, updatable = false)
    private OffsetDateTime reportedAt;

    // Empty when the report came without an Idempotency-Key (#289).
    @Getter(AccessLevel.NONE)
    @Embedded
    private IdempotencyKey idempotencyKey;

    /**
     * The report that opens {@code incident}, with what the citizen sent: its reporter, text,
     * category and time, and the position of its location.
     *
     * @param idempotencyKey {@code null} for a report sent without an {@code Idempotency-Key}
     */
    public static Report opening(Incident incident, IdempotencyKey idempotencyKey) {
        Objects.requireNonNull(incident, "incident");
        var location = Objects.requireNonNull(incident.getLocation(), "location");
        var report = new Report();
        report.reporter = incident.getReporter();
        report.incident = incident;
        report.originIncident = incident;
        report.category = incident.getCategory();
        report.title = incident.getTitle();
        report.description = incident.getDescription();
        report.coordinates = location.getCoordinates();
        report.accuracy = location.getAccuracy();
        report.reportedAt = incident.getReportedAt();
        report.idempotencyKey = idempotencyKey;
        return report;
    }

    /** The key the report was sent with; empty when it came without one. */
    public Optional<IdempotencyKey> idempotencyKey() {
        return Optional.ofNullable(idempotencyKey);
    }

    /** Whether this citizen sent it. */
    public boolean isSentBy(UUID citizenId) {
        return reporter.getPublicId().equals(citizenId);
    }
}
