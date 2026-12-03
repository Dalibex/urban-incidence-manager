package es.uma.urbanpulse.incidents.entity;

import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.identity.entity.User;
import es.uma.urbanpulse.shared.error.FieldError;
import es.uma.urbanpulse.shared.text.Texts;
import jakarta.persistence.CascadeType;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.OneToMany;
import jakarta.persistence.OneToOne;
import jakarta.persistence.OrderBy;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.EnumSet;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.UuidGenerator;

/**
 * An incident and its lifecycle (ADR-0020). The status only changes through {@link #report} and
 * {@link #changeStatus}, which check the transition table and write the history entry; there are no
 * setters, so no code can change the status or the history without that check.
 *
 * <p>The history ({@link StatusChange}) and the assignments ({@link Assignment}) are created only
 * here and saved with the incident (cascade), so they are written in the same transaction as the
 * status.
 */
@Entity
@Table(name = "incident")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class Incident {

    // associated_data of an information request (ADR-0020), so the inbox can tell it apart.
    private static final String INFORMATION_REQUESTED = "{\"action\": \"INFORMATION_REQUESTED\"}";

    // The statuses an incident may be merged into (ADR-0029, "The merge", step 3).
    private static final Set<IncidentStatus> MERGE_TARGETS =
            EnumSet.of(
                    IncidentStatus.REPORTED,
                    IncidentStatus.VALIDATED,
                    IncidentStatus.ASSIGNED,
                    IncidentStatus.IN_PROGRESS,
                    IncidentStatus.REOPENED);

    // maxLength of the reason in the contract (IncidentActionRequest, IncidentReasonRequest).
    static final int MAX_REASON_LENGTH = 2000;

    /** maxLength of {@code priorityReason} in the contract ({@code UpdateIncidentRequest}). */
    public static final int MAX_PRIORITY_REASON_LENGTH = 2000;

    /** PostgreSQL cannot store U+0000 in a text column. */
    private static final String NULL_CHARACTER = "The %s cannot contain the null character.";

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @UuidGenerator(style = UuidGenerator.Style.VERSION_7)
    @Column(name = "public_id", nullable = false, updatable = false, unique = true)
    private UUID publicId;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "reporter_id", nullable = false)
    private User reporter;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "priority_setter_id")
    private User prioritySetter;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "category_id")
    private Category category;

    @Column(nullable = false)
    private String title;

    @Column(nullable = false, columnDefinition = "text")
    private String description;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private IncidentStatus status;

    @Enumerated(EnumType.STRING)
    private Priority priority;

    @Column(name = "priority_reason")
    private String priorityReason;

    @Enumerated(EnumType.STRING)
    @Column(name = "priority_source")
    private PrioritySource prioritySource;

    @Version
    @Column(nullable = false)
    private Integer version;

    @Column(name = "reported_at", nullable = false)
    private OffsetDateTime reportedAt;

    @Column(name = "updated_at", nullable = false)
    private OffsetDateTime updatedAt;

    @Column(name = "closed_at")
    private OffsetDateTime closedAt;

    @Getter(AccessLevel.NONE)
    @OneToMany(mappedBy = "incident", cascade = CascadeType.PERSIST)
    // The order of the timeline (IncidentQueryService.HISTORY_ORDER): the id breaks ties between
    // entries of the same instant, so the order does not depend on how the database reads them.
    @OrderBy("instant ASC, id ASC")
    private List<StatusChange> statusChanges = new ArrayList<>();

    @Getter(AccessLevel.NONE)
    @OneToMany(mappedBy = "incident", cascade = CascadeType.PERSIST)
    private List<Assignment> assignments = new ArrayList<>();

    @OneToOne(mappedBy = "incident", cascade = CascadeType.PERSIST, fetch = FetchType.LAZY)
    private Location location;

    /** The incident it was merged into; set only while the status is {@code MERGED} (ADR-0029). */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "merged_into_id")
    private Incident mergedInto;

    /**
     * A citizen reports an incident: it starts in {@code REPORTED} with its first history entry,
     * which has no previous status (ADR-0020, row "— → REPORTED"). The location is a separate
     * entity, saved by the caller in the same transaction.
     *
     * @param category optional: {@code null} when the citizen does not choose one
     * @throws InvalidTransitionException if the reporter is not a citizen
     */
    public static Incident report(
            User reporter,
            String title,
            String description,
            Category category,
            Location location,
            Instant now) {
        Objects.requireNonNull(reporter, "reporter");
        Objects.requireNonNull(title, "title");
        Objects.requireNonNull(description, "description");
        Objects.requireNonNull(location, "location");
        if (reporter.getRole() != Role.CITIZEN) {
            throw InvalidTransitionException.reportOnlyByCitizens();
        }
        var incident = new Incident();
        incident.reporter = reporter;
        incident.title = title;
        incident.description = description;
        incident.category = category;
        incident.status = IncidentStatus.REPORTED;
        incident.reportedAt = utc(now);
        incident.updatedAt = incident.reportedAt;
        incident.location = location;
        location.setIncident(incident);
        incident.statusChanges.add(
                new StatusChange(
                        incident, reporter, incident.reportedAt, null, IncidentStatus.REPORTED));
        return incident;
    }

    /**
     * Applies a transition of the table: checks the current status, the actor and the required
     * data, then changes the status and adds exactly one history entry. Nothing changes if a check
     * fails.
     *
     * @return the new history entry
     * @throws InvalidTransitionException if the table does not allow it from the current status or
     *     for this actor
     * @throws InvalidIncidentDataException if data the transition needs is missing or not valid
     */
    public StatusChange changeStatus(
            IncidentTransition transition, User actor, TransitionDetails details, Instant now) {
        Objects.requireNonNull(details, "details");
        return changeStatus(transition, actor, () -> details, now);
    }

    /**
     * The same, for a transition whose data the caller has to look up first, such as the department
     * and the technician of an assignment. {@code details} runs only after the status and the actor
     * have been checked, so a transition that is not allowed is refused before its data, in the
     * order of ADR-0020.
     *
     * @param details looks up the data; it may throw {@link InvalidIncidentDataException}
     */
    public StatusChange changeStatus(
            IncidentTransition transition,
            User actor,
            Supplier<TransitionDetails> details,
            Instant now) {
        Objects.requireNonNull(transition, "transition");
        Objects.requireNonNull(actor, "actor");
        Objects.requireNonNull(details, "details");
        if (transition == IncidentTransition.MERGE) {
            throw new IllegalArgumentException(
                    "A merge needs the incident that remains: mergeInto");
        }
        checkAllowed(transition, actor);
        return apply(transition, actor, Objects.requireNonNull(details.get(), "details"), now);
    }

    private StatusChange apply(
            IncidentTransition transition, User actor, TransitionDetails details, Instant now) {
        requireData(transition, details);

        var instant = utc(now);
        var change =
                new StatusChange(this, actor, instant, status, transition.target())
                        .withReason(details.reason())
                        .withAssociatedData(associatedData(transition, details));
        if (transition == IncidentTransition.ASSIGNMENT) {
            assignments.stream().filter(Assignment::isActive).forEach(Assignment::deactivate);
            assignments.add(
                    new Assignment(
                            this,
                            details.department(),
                            details.technician(),
                            details.team(),
                            instant));
        }
        if (transition == IncidentTransition.CLOSURE) {
            closedAt = instant;
        }
        status = transition.target();
        updatedAt = instant;
        statusChanges.add(change);
        return change;
    }

    /**
     * Checks that the table allows the transition from the current status and for this actor,
     * without changing anything. {@link #changeStatus} runs it first; a caller that refuses the
     * request for another reason uses it to keep the order of the errors of ADR-0020, where a
     * transition that is not allowed comes before invalid data.
     *
     * @throws InvalidTransitionException if the table does not allow it from the current status or
     *     for this actor
     */
    public void checkAllowed(IncidentTransition transition, User actor) {
        Objects.requireNonNull(transition, "transition");
        Objects.requireNonNull(actor, "actor");
        if (!transition.startsFrom(status)) {
            throw InvalidTransitionException.fromStatus(status, transition.target());
        }
        if (!mayPerform(transition, actor)) {
            throw InvalidTransitionException.notAllowedFor(transition);
        }
    }

    /**
     * Checks the status rules of a merge of this incident into {@code target} (ADR-0029, "The
     * merge", step 3), without changing anything: this one is {@code REPORTED} or {@code
     * VALIDATED}, so no assignment or work is lost, and {@code target} is one an incident may be
     * merged into. The merge service runs it before the data, in the order of ADR-0020.
     *
     * @param target {@code null} when the request names none: then only this incident is checked
     * @throws InvalidTransitionException if a status rule forbids it, or the actor may not merge
     */
    /**
     * The statuses an incident may be merged into (ADR-0029): the open ones, never {@code RESOLVED}
     * or a final one.
     */
    public static Set<IncidentStatus> mergeTargets() {
        return Collections.unmodifiableSet(MERGE_TARGETS);
    }

    public void checkMergeable(Incident target, User actor) {
        checkAllowed(IncidentTransition.MERGE, actor);
        if (target != null && !MERGE_TARGETS.contains(target.status)) {
            throw InvalidTransitionException.notAMergeTarget(target.status);
        }
    }

    /**
     * An operator merges this incident into {@code target} (ADR-0029): this one ends {@code
     * MERGED}, pointing to {@code target}, with one history entry {@code MERGE}; {@code target}
     * keeps its status and gets one internal entry, which the citizen does not see, so its history
     * says which incident joined it and why. The caller moves the reports and their photos in the
     * same transaction. Nothing changes if a check fails.
     *
     * @param reportIds the public ids of the reports that move, for the history of both
     * @return the entry of this incident
     * @throws InvalidTransitionException if a status rule forbids it, or the actor may not merge
     * @throws InvalidIncidentDataException if the reason is missing or not valid, or {@code target}
     *     is this incident
     */
    public StatusChange mergeInto(
            Incident target, User actor, String reason, Collection<UUID> reportIds, Instant now) {
        Objects.requireNonNull(target, "target");
        Objects.requireNonNull(reportIds, "reportIds");
        checkMergeable(target, actor);
        var invalid = mergeErrors(target, reason);
        if (!invalid.isEmpty()) {
            throw new InvalidIncidentDataException(invalid);
        }

        var instant = utc(now);
        var reports = jsonUuids(reportIds);
        var change =
                new StatusChange(this, actor, instant, status, IncidentStatus.MERGED)
                        .withReason(reason)
                        .withAssociatedData(
                                "{\"action\": \"MERGED\", \"targetIncidentId\": \""
                                        + target.publicId
                                        + "\", \"reportIds\": "
                                        + reports
                                        + "}");
        status = IncidentStatus.MERGED;
        mergedInto = target;
        updatedAt = instant;
        statusChanges.add(change);

        target.statusChanges.add(
                StatusChange.internal(target, actor, instant, target.status, target.status)
                        .withReason(reason)
                        .withAssociatedData(
                                "{\"action\": \"REPORTS_MERGED\", \"mergedIncidentId\": \""
                                        + publicId
                                        + "\", \"reportIds\": "
                                        + reports
                                        + "}"));
        target.updatedAt = instant;
        return change;
    }

    /**
     * What is wrong with the data of a merge of this incident; empty when it is valid. A service
     * that checks the rest of the request uses it to report every invalid field at once.
     *
     * @param target {@code null} when the request names none: then only the reason is checked
     */
    public List<FieldError> mergeErrors(Incident target, String reason) {
        var invalid =
                new ArrayList<>(
                        dataErrors(IncidentTransition.MERGE, TransitionDetails.withReason(reason)));
        if (target == this
                || (target != null && publicId != null && publicId.equals(target.publicId))) {
            invalid.add(
                    new FieldError(
                            "targetIncidentId",
                            "Choose another incident: an incident cannot join itself."));
        }
        return invalid;
    }

    /** The incident it was merged into; empty unless the status is {@code MERGED}. */
    public Optional<Incident> mergedInto() {
        return Optional.ofNullable(mergedInto);
    }

    /**
     * Whether the category and the priority may still change: not on a {@code REJECTED}, {@code
     * CLOSED} or {@code MERGED} incident (ADR-0020, "Classification is not a transition";
     * ADR-0029).
     *
     * @throws ClassificationNotAllowedException if they may not
     */
    public void checkClassifiable() {
        if (status == IncidentStatus.REJECTED
                || status == IncidentStatus.CLOSED
                || status == IncidentStatus.MERGED) {
            throw new ClassificationNotAllowedException(status);
        }
    }

    /** Sets or changes the category. Validation needs it (ADR-0020). */
    public void classify(Category category, Instant now) {
        this.category = Objects.requireNonNull(category, "category");
        updatedAt = utc(now);
    }

    /**
     * Sets the priority with its justification and the origin of the decision, which are always
     * kept together (AGENTS.md, section 3). Validation needs it (ADR-0020).
     *
     * @throws InvalidIncidentDataException if the justification is blank or too long
     */
    public void prioritize(
            Priority priority, String reason, PrioritySource source, User setter, Instant now) {
        Objects.requireNonNull(priority, "priority");
        Objects.requireNonNull(source, "source");
        Objects.requireNonNull(setter, "setter");
        var invalid = priorityErrors(priority, reason);
        if (!invalid.isEmpty()) {
            throw new InvalidIncidentDataException(invalid);
        }
        this.priority = priority;
        this.priorityReason = reason;
        this.prioritySource = source;
        this.prioritySetter = setter;
        updatedAt = utc(now);
    }

    /** The history, oldest first. Read-only: entries are only added by the transitions. */
    public List<StatusChange> getStatusChanges() {
        return Collections.unmodifiableList(statusChanges);
    }

    /** Every assignment, the active one included. Read-only: the transitions manage them. */
    public List<Assignment> getAssignments() {
        return Collections.unmodifiableList(assignments);
    }

    /** The active assignment; empty while the incident has none. There is never more than one. */
    public Optional<Assignment> activeAssignment() {
        return assignments.stream().filter(Assignment::isActive).findFirst();
    }

    /** Whether the user is the technician of the active assignment (ADR-0020). */
    public boolean isAssignedTo(User technician) {
        return assignments.stream()
                .filter(Assignment::isActive)
                .map(Assignment::getTechnician)
                .anyMatch(assigned -> sameUser(assigned, technician));
    }

    private boolean mayPerform(IncidentTransition transition, User actor) {
        if (!transition.performer().hasRole(actor.getRole())) {
            return false;
        }
        // A disabled technician keeps a valid access token for some minutes, but no longer acts on
        // the assignment: an incident accepted after the account was disabled would stay
        // IN_PROGRESS with nobody to resolve it (#274).
        return transition.performer() != IncidentTransition.Performer.ASSIGNED_TECHNICIAN
                || (Boolean.TRUE.equals(actor.getEnabled()) && isAssignedTo(actor));
    }

    private void requireData(IncidentTransition transition, TransitionDetails details) {
        var invalid = dataErrors(transition, details);
        if (!invalid.isEmpty()) {
            throw new InvalidIncidentDataException(invalid);
        }
    }

    /** What is wrong with the data of a transition; empty when it is valid. */
    private List<FieldError> dataErrors(IncidentTransition transition, TransitionDetails details) {
        var invalid = new ArrayList<FieldError>();
        var reason = details.reason();
        if (Texts.isBlank(reason)) {
            if (transition.requiresReason()) {
                invalid.add(new FieldError("reason", "This change needs a reason."));
            } else if (reason != null) {
                invalid.add(new FieldError("reason", "Write the reason, or leave it out."));
            }
        } else if (Texts.hasNullCharacter(reason)) {
            invalid.add(new FieldError("reason", NULL_CHARACTER.formatted("reason")));
        } else if (Texts.length(reason) > MAX_REASON_LENGTH) {
            // Code points, as JSON Schema counts maxLength: an emoji is one character.
            invalid.add(
                    new FieldError(
                            "reason",
                            "The reason can have at most " + MAX_REASON_LENGTH + " characters."));
        }
        if (transition == IncidentTransition.ASSIGNMENT) {
            invalid.addAll(assignmentErrors(details));
        }
        if (transition == IncidentTransition.VALIDATION) {
            if (category == null) {
                invalid.add(
                        new FieldError("category", "Classify the incident before validating it."));
            }
            if (priority == null) {
                invalid.add(
                        new FieldError(
                                "priority", "Set a priority before validating the incident."));
            }
        }
        return invalid;
    }

    /**
     * What is wrong with the data of an assignment, in the order of the fields of {@code
     * CreateAssignmentRequest}; empty when it is valid. A service that finds an id pointing to
     * nothing uses it to report that error together with the rest.
     *
     * @param details the department is {@code null} when it is missing, the technician when the
     *     incident is assigned to the department only
     */
    public static List<FieldError> assignmentErrors(TransitionDetails details) {
        var invalid = new ArrayList<FieldError>();
        if (details.department() == null) {
            invalid.add(new FieldError("departmentId", "An assignment needs a department."));
        } else if (!Boolean.TRUE.equals(details.department().getIsActive())) {
            invalid.add(new FieldError("departmentId", "The department is not active."));
        }
        // Only an active technician can accept the incident later (ADR-0020).
        var technician = details.technician();
        if (technician != null
                && (technician.getRole() != Role.TECHNICIAN
                        || !Boolean.TRUE.equals(technician.getEnabled()))) {
            invalid.add(new FieldError("technicianId", "Choose an active technician."));
        }
        // Counted in characters (code points), like maxLength in the contract, not in UTF-16 units.
        var team = details.team();
        if (team != null && Texts.hasNullCharacter(team)) {
            invalid.add(new FieldError("team", NULL_CHARACTER.formatted("team")));
        } else if (team != null
                && (Texts.onlyWhiteSpace(team)
                        || Texts.length(team) > Assignment.TEAM_MAX_LENGTH)) {
            invalid.add(
                    new FieldError(
                            "team",
                            "The team needs between 1 and "
                                    + Assignment.TEAM_MAX_LENGTH
                                    + " characters."));
        }
        return invalid;
    }

    /**
     * What is wrong with a priority and its justification, as {@code UpdateIncidentRequest} sends
     * them; empty when they are valid. The justification travels only with a priority, and a
     * priority needs one with a visible character ({@code pattern: "\\S"}, with the white space of
     * the contract) and at most {@link #MAX_PRIORITY_REASON_LENGTH} characters. A service that
     * checks the rest of the request uses it to report every invalid field at once.
     *
     * @param priority {@code null} when the request keeps the current one
     * @param reason {@code null} when the request does not send it
     */
    public static List<FieldError> priorityErrors(Priority priority, String reason) {
        if (priority == null) {
            return reason == null
                    ? List.of()
                    : List.of(
                            new FieldError(
                                    "priorityReason",
                                    "Send the justification together with a priority."));
        }
        if (Texts.isBlank(reason)) {
            return List.of(new FieldError("priorityReason", "A priority needs its justification."));
        }
        if (Texts.hasNullCharacter(reason)) {
            return List.of(
                    new FieldError("priorityReason", NULL_CHARACTER.formatted("justification")));
        }
        // Code points, as JSON Schema counts maxLength: an emoji is one character.
        if (Texts.length(reason) > MAX_PRIORITY_REASON_LENGTH) {
            return List.of(
                    new FieldError(
                            "priorityReason",
                            "The justification can have up to "
                                    + MAX_PRIORITY_REASON_LENGTH
                                    + " characters."));
        }
        return List.of();
    }

    /**
     * Internal data of the transition, never shown to citizens (ADR-0020). Built by hand: it holds
     * a fixed action name, UUIDs and the team, the only free text, which is escaped.
     */
    private static String associatedData(IncidentTransition transition, TransitionDetails details) {
        return switch (transition) {
            case INFORMATION_REQUEST -> INFORMATION_REQUESTED;
            case ASSIGNMENT -> {
                var data =
                        new StringBuilder("{\"departmentId\": \"")
                                .append(details.department().getPublicId())
                                .append('"');
                if (details.technician() != null) {
                    data.append(", \"technicianId\": \"")
                            .append(details.technician().getPublicId())
                            .append('"');
                }
                if (details.team() != null) {
                    data.append(", \"team\": ").append(jsonString(details.team()));
                }
                yield data.append('}').toString();
            }
            default -> null;
        };
    }

    /** UUIDs as a JSON array of strings. */
    private static String jsonUuids(Collection<UUID> ids) {
        var json = new StringBuilder("[");
        for (var id : ids) {
            if (json.length() > 1) {
                json.append(", ");
            }
            json.append('"').append(id).append('"');
        }
        return json.append(']').toString();
    }

    /** The text as a JSON string: quotes, backslashes and control characters escaped. */
    private static String jsonString(String text) {
        var json = new StringBuilder("\"");
        for (char c : text.toCharArray()) {
            if (c == '"' || c == '\\') {
                json.append('\\').append(c);
            } else if (c < 0x20) {
                json.append("\\u%04x".formatted((int) c));
            } else {
                json.append(c);
            }
        }
        return json.append('"').toString();
    }

    private static boolean sameUser(User one, User other) {
        return one != null && one.getId() != null && one.getId().equals(other.getId());
    }

    private static OffsetDateTime utc(Instant instant) {
        return OffsetDateTime.ofInstant(Objects.requireNonNull(instant, "now"), ZoneOffset.UTC);
    }
}
