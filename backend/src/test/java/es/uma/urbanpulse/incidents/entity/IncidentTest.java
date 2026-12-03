package es.uma.urbanpulse.incidents.entity;

import static es.uma.urbanpulse.incidents.entity.IncidentFixture.LATER;
import static es.uma.urbanpulse.incidents.entity.IncidentFixture.REPORTED_AT;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;

import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.shared.error.FieldError;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.function.Supplier;
import org.junit.jupiter.api.Test;

/** What each transition records, and the data it needs (ADR-0020). */
class IncidentTest {

    private static final OffsetDateTime LATER_UTC = OffsetDateTime.ofInstant(LATER, ZoneOffset.UTC);

    private final IncidentFixture fixture = new IncidentFixture();

    @Test
    void aReportStartsInReportedWithItsFirstHistoryEntry() {
        var incident =
                Incident.report(
                        fixture.citizen,
                        "Pothole",
                        "Deep pothole.",
                        null,
                        IncidentFixture.locationAt(36.7213, -4.4214),
                        REPORTED_AT);

        assertThat(incident.getStatus()).isEqualTo(IncidentStatus.REPORTED);
        assertThat(incident.getCategory()).isNull();
        assertThat(incident.getReportedAt()).isEqualTo(REPORTED_AT.atOffset(ZoneOffset.UTC));
        assertThat(incident.getUpdatedAt()).isEqualTo(incident.getReportedAt());
        assertThat(incident.getStatusChanges())
                .singleElement()
                .satisfies(
                        first -> {
                            assertThat(first.getIncident()).isSameAs(incident);
                            assertThat(first.getActor()).isSameAs(fixture.citizen);
                            assertThat(first.getInstant()).isEqualTo(incident.getReportedAt());
                            assertThat(first.getPreviousStatus()).isNull();
                            assertThat(first.getNewStatus()).isEqualTo(IncidentStatus.REPORTED);
                            assertThat(first.getReason()).isNull();
                            assertThat(first.getVisibleToCitizen()).isTrue();
                        });
    }

    @Test
    void onlyCitizensReport() {
        assertThatThrownBy(
                        () ->
                                Incident.report(
                                        fixture.operator,
                                        "Pothole",
                                        "Deep pothole.",
                                        null,
                                        IncidentFixture.locationAt(36.7213, -4.4214),
                                        REPORTED_AT))
                .isInstanceOf(InvalidTransitionException.class);
    }

    @Test
    void aTransitionRecordsActorInstantStatusesAndReason() {
        var incident = fixture.reported();

        var change =
                incident.changeStatus(
                        IncidentTransition.REJECTION,
                        fixture.administrator,
                        TransitionDetails.withReason("Duplicate of another report"),
                        LATER);

        assertThat(change.getIncident()).isSameAs(incident);
        assertThat(change.getActor()).isSameAs(fixture.administrator);
        assertThat(change.getInstant()).isEqualTo(LATER_UTC);
        assertThat(change.getInstant().getOffset()).isEqualTo(ZoneOffset.UTC);
        assertThat(change.getPreviousStatus()).isEqualTo(IncidentStatus.REPORTED);
        assertThat(change.getNewStatus()).isEqualTo(IncidentStatus.REJECTED);
        assertThat(change.getReason()).isEqualTo("Duplicate of another report");
        assertThat(change.getAssociatedData()).isNull();
        assertThat(change.getVisibleToCitizen()).isTrue();
        assertThat(incident.getUpdatedAt()).isEqualTo(LATER_UTC);
    }

    @Test
    void theCitizenSeesTheReasonOfAnInformationRequestAndARejectionOnly() {
        var reopened = fixture.in(IncidentStatus.REOPENED);
        var requested = fixture.reported();
        var request =
                requested.changeStatus(
                        IncidentTransition.INFORMATION_REQUEST,
                        fixture.operator,
                        TransitionDetails.withReason("Which street number?"),
                        LATER);
        var rejection =
                requested.changeStatus(
                        IncidentTransition.REJECTION,
                        fixture.operator,
                        TransitionDetails.withReason("Duplicate"),
                        LATER);

        // Report, validation, assignment, acceptance, resolution and reopening.
        assertThat(reopened.getStatusChanges())
                .hasSize(6)
                .allSatisfy(change -> assertThat(change.citizenSeesReason()).isFalse());
        assertThat(request.citizenSeesReason()).isTrue();
        assertThat(rejection.citizenSeesReason()).isTrue();
    }

    @Test
    void anInformationRequestKeepsTheStatusAndIsMarkedInTheHistory() {
        var incident = fixture.reported();

        var change =
                incident.changeStatus(
                        IncidentTransition.INFORMATION_REQUEST,
                        fixture.operator,
                        TransitionDetails.withReason("Which street number?"),
                        LATER);

        assertThat(incident.getStatus()).isEqualTo(IncidentStatus.REPORTED);
        assertThat(change.getPreviousStatus()).isEqualTo(IncidentStatus.REPORTED);
        assertThat(change.getReason()).isEqualTo("Which street number?");
        assertThat(change.getAssociatedData()).isEqualTo("{\"action\": \"INFORMATION_REQUESTED\"}");
        assertThat(change.getVisibleToCitizen()).isTrue();
    }

    @Test
    void anAssignmentKeepsDepartmentAndTechnicianInTheInternalData() {
        var incident = fixture.in(IncidentStatus.VALIDATED);

        var change =
                incident.changeStatus(
                        IncidentTransition.ASSIGNMENT,
                        fixture.operator,
                        TransitionDetails.assignment(fixture.department, fixture.technician),
                        LATER);

        assertThat(change.getAssociatedData())
                .isEqualTo(
                        "{\"departmentId\": \"%s\", \"technicianId\": \"%s\"}"
                                .formatted(
                                        fixture.department.getPublicId(),
                                        fixture.technician.getPublicId()));
        assertThat(incident.getAssignments())
                .singleElement()
                .satisfies(
                        assignment -> {
                            assertThat(assignment.getIncident()).isSameAs(incident);
                            assertThat(assignment.getDepartment()).isSameAs(fixture.department);
                            assertThat(assignment.getTechnician()).isSameAs(fixture.technician);
                            assertThat(assignment.getAssignedAt()).isEqualTo(LATER_UTC);
                            assertThat(assignment.isActive()).isTrue();
                        });
        assertThat(incident.isAssignedTo(fixture.technician)).isTrue();
    }

    @Test
    void aReassignmentDeactivatesThePreviousAssignment() {
        var incident = fixture.in(IncidentStatus.ASSIGNED);

        incident.changeStatus(
                IncidentTransition.ASSIGNMENT,
                fixture.operator,
                TransitionDetails.assignment(fixture.department, fixture.otherTechnician),
                LATER);

        assertThat(incident.getStatus()).isEqualTo(IncidentStatus.ASSIGNED);
        assertThat(incident.getAssignments()).hasSize(2);
        assertThat(incident.getAssignments())
                .filteredOn(Assignment::isActive)
                .singleElement()
                .extracting(Assignment::getTechnician)
                .isSameAs(fixture.otherTechnician);
        assertThat(incident.isAssignedTo(fixture.technician)).isFalse();
        assertThat(incident.isAssignedTo(fixture.otherTechnician)).isTrue();
    }

    @Test
    void anAssignmentToTheDepartmentOnlyCannotBeAccepted() {
        var incident = fixture.in(IncidentStatus.VALIDATED);
        incident.changeStatus(
                IncidentTransition.ASSIGNMENT,
                fixture.operator,
                TransitionDetails.assignment(fixture.department, null),
                LATER);

        assertThat(incident.getStatusChanges().getLast().getAssociatedData())
                .isEqualTo(
                        "{\"departmentId\": \"%s\"}".formatted(fixture.department.getPublicId()));
        assertThatThrownBy(
                        () ->
                                incident.changeStatus(
                                        IncidentTransition.ACCEPTANCE,
                                        fixture.technician,
                                        TransitionDetails.none(),
                                        LATER))
                .isInstanceOf(InvalidTransitionException.class);
        assertThat(incident.getStatus()).isEqualTo(IncidentStatus.ASSIGNED);
    }

    @Test
    void checkingATransitionChangesNothing() {
        var incident = fixture.in(IncidentStatus.ASSIGNED);
        var history = incident.getStatusChanges().size();

        incident.checkAllowed(IncidentTransition.ACCEPTANCE, fixture.technician);
        assertThatThrownBy(
                        () ->
                                incident.checkAllowed(
                                        IncidentTransition.RESOLUTION, fixture.technician))
                .isInstanceOf(InvalidTransitionException.class);
        assertThatThrownBy(
                        () ->
                                incident.checkAllowed(
                                        IncidentTransition.ACCEPTANCE, fixture.otherTechnician))
                .isInstanceOf(InvalidTransitionException.class);

        assertThat(incident.getStatus()).isEqualTo(IncidentStatus.ASSIGNED);
        assertThat(incident.getStatusChanges()).hasSize(history);
    }

    // #274: a disabled technician keeps a valid access token for some minutes. An acceptance then
    // would leave the incident IN_PROGRESS with nobody to resolve it.
    @Test
    void aDisabledTechnicianCannotAcceptNorResolveTheirAssignment() {
        var assigned = fixture.in(IncidentStatus.ASSIGNED);
        var inProgress = fixture.in(IncidentStatus.IN_PROGRESS);
        fixture.technician.setEnabled(false);

        assertThatThrownBy(
                        () ->
                                assigned.changeStatus(
                                        IncidentTransition.ACCEPTANCE,
                                        fixture.technician,
                                        TransitionDetails.none(),
                                        LATER))
                .isInstanceOf(InvalidTransitionException.class);
        assertThatThrownBy(
                        () ->
                                inProgress.checkAllowed(
                                        IncidentTransition.RESOLUTION, fixture.technician))
                .isInstanceOf(InvalidTransitionException.class);
        assertThat(assigned.getStatus()).isEqualTo(IncidentStatus.ASSIGNED);
        // The operator can still reassign the incident the technician did not accept.
        assigned.checkAllowed(IncidentTransition.ASSIGNMENT, fixture.operator);
    }

    @Test
    void theClosureSetsTheClosingInstant() {
        var incident = fixture.in(IncidentStatus.RESOLVED);
        assertThat(incident.getClosedAt()).isNull();

        incident.changeStatus(
                IncidentTransition.CLOSURE, fixture.operator, TransitionDetails.none(), LATER);

        assertThat(incident.getClosedAt()).isEqualTo(LATER_UTC);
    }

    @Test
    void aTransitionWithoutItsReasonIsRejectedWithoutChanges() {
        var incident = fixture.reported();

        assertThatThrownBy(
                        () ->
                                incident.changeStatus(
                                        IncidentTransition.REJECTION,
                                        fixture.operator,
                                        TransitionDetails.withReason("  "),
                                        LATER))
                .isInstanceOfSatisfying(
                        InvalidIncidentDataException.class,
                        ex -> {
                            assertThat(ex.code()).isEqualTo("VALIDATION_FAILED");
                            assertThat(ex.fieldErrors())
                                    .extracting(FieldError::field)
                                    .containsExactly("reason");
                        });
        assertThat(incident.getStatus()).isEqualTo(IncidentStatus.REPORTED);
        assertThat(incident.getStatusChanges()).hasSize(1);
    }

    @Test
    void anOptionalReasonThatIsGivenCannotBeBlank() {
        assertReasonRejected(
                fixture.in(IncidentStatus.ASSIGNED), IncidentTransition.ACCEPTANCE, "  ");
    }

    @Test
    void aReasonOfNoBreakSpacesIsBlankLikeInTheContract() {
        // The \\S of the contract (ECMA-262) treats these as white space; String.isBlank does not.
        for (String blank : List.of("\u00A0", "\u00A0 \u202F", "\uFEFF", "\u3000\u2028")) {
            var incident = fixture.reported();
            for (var transition :
                    List.of(IncidentTransition.REJECTION, IncidentTransition.VALIDATION)) {
                assertThatThrownBy(
                                () ->
                                        incident.changeStatus(
                                                transition,
                                                fixture.operator,
                                                TransitionDetails.withReason(blank),
                                                LATER))
                        .isInstanceOfSatisfying(
                                InvalidIncidentDataException.class,
                                ex ->
                                        assertThat(ex.fieldErrors())
                                                .extracting(FieldError::field)
                                                .containsExactly("reason"));
            }
            assertThat(incident.getStatus()).isEqualTo(IncidentStatus.REPORTED);
            assertThat(incident.getStatusChanges()).hasSize(1);
        }
        var rejected = fixture.reported();
        rejected.changeStatus(
                IncidentTransition.REJECTION,
                fixture.operator,
                TransitionDetails.withReason("\u00A0Duplicate\u00A0"),
                LATER);
        assertThat(rejected.getStatus()).isEqualTo(IncidentStatus.REJECTED);
    }

    // #285: PostgreSQL cannot store U+0000, and saving it failed with a 500.
    @Test
    void aReasonWithTheNullCharacterIsRefused() {
        assertReasonRejected(
                fixture.in(IncidentStatus.IN_PROGRESS),
                IncidentTransition.RESOLUTION,
                "Fixed\u0000");
        assertReasonRejected(
                fixture.in(IncidentStatus.ASSIGNED), IncidentTransition.ACCEPTANCE, "\u0000");
    }

    @Test
    void aReasonHasAtMostTheLengthOfTheContract() {
        var tooLong = "a".repeat(Incident.MAX_REASON_LENGTH + 1);

        assertReasonRejected(
                fixture.in(IncidentStatus.IN_PROGRESS), IncidentTransition.RESOLUTION, tooLong);
        assertReasonRejected(
                fixture.in(IncidentStatus.ASSIGNED), IncidentTransition.ACCEPTANCE, tooLong);
    }

    @Test
    void theReasonLengthCountsCharactersNotCodeUnits() {
        var incident = fixture.in(IncidentStatus.IN_PROGRESS);
        // Each emoji is one character but two UTF-16 code units.
        var atTheLimit = "💡".repeat(Incident.MAX_REASON_LENGTH);

        var change =
                incident.changeStatus(
                        IncidentTransition.RESOLUTION,
                        fixture.technician,
                        TransitionDetails.withReason(atTheLimit),
                        LATER);

        assertThat(change.getReason()).isEqualTo(atTheLimit);
        assertThat(incident.getStatus()).isEqualTo(IncidentStatus.RESOLVED);
    }

    @Test
    void validationNeedsCategoryAndPriority() {
        var incident =
                Incident.report(
                        fixture.citizen,
                        "Pothole",
                        "Deep pothole.",
                        null,
                        IncidentFixture.locationAt(36.7213, -4.4214),
                        REPORTED_AT);

        assertThatThrownBy(
                        () ->
                                incident.changeStatus(
                                        IncidentTransition.VALIDATION,
                                        fixture.operator,
                                        TransitionDetails.none(),
                                        LATER))
                .isInstanceOfSatisfying(
                        InvalidIncidentDataException.class,
                        ex ->
                                assertThat(ex.fieldErrors())
                                        .extracting(FieldError::field)
                                        .containsExactly("category", "priority"));
        assertThat(incident.getStatus()).isEqualTo(IncidentStatus.REPORTED);
    }

    @Test
    void anAssignmentNeedsADepartment() {
        var incident = fixture.in(IncidentStatus.VALIDATED);

        assertThatThrownBy(
                        () ->
                                incident.changeStatus(
                                        IncidentTransition.ASSIGNMENT,
                                        fixture.operator,
                                        TransitionDetails.assignment(null, fixture.technician),
                                        LATER))
                .isInstanceOfSatisfying(
                        InvalidIncidentDataException.class,
                        ex ->
                                assertThat(ex.fieldErrors())
                                        .extracting(FieldError::field)
                                        .containsExactly("departmentId"));
        assertThat(incident.getAssignments()).isEmpty();
    }

    @Test
    void anAssignmentNeedsAnActiveDepartment() {
        var closedDepartment = IncidentFixture.department();
        closedDepartment.setIsActive(false);

        assertAssignmentRejectedOn(
                TransitionDetails.assignment(closedDepartment, fixture.technician), "departmentId");
    }

    @Test
    void onlyATechnicianCanBeAssigned() {
        assertAssignmentRejectedOn(
                TransitionDetails.assignment(fixture.department, fixture.operator), "technicianId");
        assertAssignmentRejectedOn(
                TransitionDetails.assignment(fixture.department, fixture.citizen), "technicianId");
    }

    @Test
    void aDisabledTechnicianCannotBeAssigned() {
        var disabledTechnician = IncidentFixture.user(Role.TECHNICIAN);
        disabledTechnician.setEnabled(false);

        assertAssignmentRejectedOn(
                TransitionDetails.assignment(fixture.department, disabledTechnician),
                "technicianId");
    }

    @Test
    void anAssignmentKeepsItsTeam() {
        var incident = fixture.in(IncidentStatus.VALIDATED);

        incident.changeStatus(
                IncidentTransition.ASSIGNMENT,
                fixture.operator,
                TransitionDetails.assignment(fixture.department, fixture.technician, "Night shift"),
                LATER);

        assertThat(incident.getAssignments())
                .singleElement()
                .extracting(Assignment::getTeam)
                .isEqualTo("Night shift");
    }

    @Test
    void aTeamCannotBeBlankOrTooLong() {
        assertAssignmentRejectedOn(
                TransitionDetails.assignment(fixture.department, fixture.technician, " "), "team");
        assertAssignmentRejectedOn(
                TransitionDetails.assignment(
                        fixture.department,
                        fixture.technician,
                        "x".repeat(Assignment.TEAM_MAX_LENGTH + 1)),
                "team");
    }

    @Test
    void aTeamOfNoBreakSpacesIsBlankLikeInTheContract() {
        // The \S of the contract (ECMA-262) treats these as white space; String.isBlank does not.
        for (String blank : List.of("\u00A0", "\u00A0 \u202F", "\uFEFF", "\u3000\u2028")) {
            assertAssignmentRejectedOn(
                    TransitionDetails.assignment(fixture.department, fixture.technician, blank),
                    "team");
        }
        var incident = fixture.in(IncidentStatus.VALIDATED);
        incident.changeStatus(
                IncidentTransition.ASSIGNMENT,
                fixture.operator,
                TransitionDetails.assignment(
                        fixture.department, fixture.technician, "\u00A0A\u00A0"),
                LATER);
        assertThat(incident.activeAssignment().orElseThrow().getTeam()).isEqualTo("\u00A0A\u00A0");
    }

    // #285: PostgreSQL cannot store U+0000.
    @Test
    void aTeamWithTheNullCharacterIsRefused() {
        assertAssignmentRejectedOn(
                TransitionDetails.assignment(fixture.department, fixture.technician, "Crew\u0000"),
                "team");
    }

    @Test
    void aTransitionThatIsNotAllowedDoesNotLookUpItsData() {
        Supplier<TransitionDetails> notLookedUp =
                () -> {
                    throw new AssertionError("The data was looked up");
                };

        assertThatThrownBy(
                        () ->
                                fixture.reported()
                                        .changeStatus(
                                                IncidentTransition.ASSIGNMENT,
                                                fixture.operator,
                                                notLookedUp,
                                                LATER))
                .isInstanceOfSatisfying(
                        InvalidTransitionException.class,
                        ex -> assertThat(ex.code()).isEqualTo("INVALID_TRANSITION"));
        assertThatThrownBy(
                        () ->
                                fixture.in(IncidentStatus.VALIDATED)
                                        .changeStatus(
                                                IncidentTransition.ASSIGNMENT,
                                                fixture.technician,
                                                notLookedUp,
                                                LATER))
                .isInstanceOf(InvalidTransitionException.class);
    }

    @Test
    void theTeamIsCountedInCharactersLikeTheContract() {
        // One emoji is one character but two UTF-16 units.
        var incident = fixture.in(IncidentStatus.VALIDATED);
        incident.changeStatus(
                IncidentTransition.ASSIGNMENT,
                fixture.operator,
                TransitionDetails.assignment(
                        fixture.department,
                        fixture.technician,
                        "\uD83D\uDE92".repeat(Assignment.TEAM_MAX_LENGTH)),
                LATER);
        assertThat(incident.activeAssignment()).isPresent();

        assertAssignmentRejectedOn(
                TransitionDetails.assignment(
                        fixture.department,
                        fixture.technician,
                        "\uD83D\uDE92".repeat(Assignment.TEAM_MAX_LENGTH + 1)),
                "team");
    }

    @Test
    void theHistoryOfAnAssignmentKeepsTheTeamEscaped() {
        var incident = fixture.in(IncidentStatus.VALIDATED);

        var change =
                incident.changeStatus(
                        IncidentTransition.ASSIGNMENT,
                        fixture.operator,
                        TransitionDetails.assignment(fixture.department, null, "A \"B\" \\ C\n"),
                        LATER);

        assertThat(change.getAssociatedData())
                .isEqualTo(
                        "{\"departmentId\": \""
                                + fixture.department.getPublicId()
                                + "\", \"team\": \"A \\\"B\\\" \\\\ C\\u000a\"}");
    }

    @Test
    void aPriorityNeedsItsJustification() {
        var incident = fixture.reported();

        assertThatThrownBy(
                        () ->
                                incident.prioritize(
                                        Priority.HIGH,
                                        " ",
                                        PrioritySource.MANUAL,
                                        fixture.operator,
                                        LATER))
                .isInstanceOfSatisfying(
                        InvalidIncidentDataException.class,
                        ex -> {
                            assertThat(ex.fieldErrors())
                                    .extracting(FieldError::field)
                                    .containsExactly("priorityReason");
                        });
        assertThat(incident.getPriority()).isEqualTo(Priority.MEDIUM);
        assertThat(incident.getPriorityReason()).isEqualTo("Dark street");
    }

    @Test
    void aPriorityKeepsWhoSetItAndWhy() {
        var incident = fixture.reported();

        incident.prioritize(
                Priority.HIGH,
                "School nearby",
                PrioritySource.MANUAL,
                fixture.administrator,
                LATER);

        assertThat(incident.getPriority()).isEqualTo(Priority.HIGH);
        assertThat(incident.getPriorityReason()).isEqualTo("School nearby");
        assertThat(incident.getPrioritySource()).isEqualTo(PrioritySource.MANUAL);
        assertThat(incident.getPrioritySetter()).isSameAs(fixture.administrator);
        assertThat(incident.getUpdatedAt()).isEqualTo(LATER_UTC);
    }

    /** The assignment is refused on that field and the validated incident is left as it was. */
    private void assertAssignmentRejectedOn(TransitionDetails details, String field) {
        var incident = fixture.in(IncidentStatus.VALIDATED);
        var historyBefore = incident.getStatusChanges().size();

        assertThatThrownBy(
                        () ->
                                incident.changeStatus(
                                        IncidentTransition.ASSIGNMENT,
                                        fixture.operator,
                                        details,
                                        LATER))
                .isInstanceOfSatisfying(
                        InvalidIncidentDataException.class,
                        ex ->
                                assertThat(ex.fieldErrors())
                                        .extracting(FieldError::field)
                                        .containsExactly(field));
        assertThat(incident.getStatus()).isEqualTo(IncidentStatus.VALIDATED);
        assertThat(incident.getStatusChanges()).hasSize(historyBefore);
        assertThat(incident.getAssignments()).isEmpty();
    }

    @Test
    void onlyARejectedClosedOrMergedIncidentCannotBeClassified() {
        for (var status : IncidentStatus.values()) {
            var incident = fixture.in(status);
            if (status == IncidentStatus.REJECTED
                    || status == IncidentStatus.CLOSED
                    || status == IncidentStatus.MERGED) {
                assertThatThrownBy(incident::checkClassifiable)
                        .isInstanceOfSatisfying(
                                ClassificationNotAllowedException.class,
                                ex ->
                                        assertThat(ex.code())
                                                .isEqualTo("CLASSIFICATION_NOT_ALLOWED"));
            } else {
                incident.checkClassifiable();
            }
        }
    }

    @Test
    void aPriorityNeedsAJustificationWithAVisibleCharacter() {
        // The \\S of the contract (ECMA-262) treats these as white space; String.isBlank does not.
        for (String blank :
                List.of("", "  ", "\u00A0", "\u00A0 \u202F", "\uFEFF", "\u3000\u2028")) {
            assertThat(Incident.priorityErrors(Priority.HIGH, blank))
                    .extracting(FieldError::field, FieldError::message)
                    .containsExactly(
                            tuple("priorityReason", "A priority needs its justification."));
        }
        assertThat(Incident.priorityErrors(Priority.HIGH, null))
                .extracting(FieldError::field)
                .containsExactly("priorityReason");
        assertThat(Incident.priorityErrors(Priority.HIGH, "\u00A0A\u00A0")).isEmpty();
    }

    // #285: PostgreSQL cannot store U+0000.
    @Test
    void aJustificationWithTheNullCharacterIsRefused() {
        assertThat(Incident.priorityErrors(Priority.HIGH, "Urgent\u0000"))
                .extracting(FieldError::field, FieldError::message)
                .containsExactly(
                        tuple(
                                "priorityReason",
                                "The justification cannot contain the null character."));
    }

    @Test
    void aJustificationTravelsOnlyWithAPriority() {
        assertThat(Incident.priorityErrors(null, null)).isEmpty();
        assertThat(Incident.priorityErrors(null, "Near a school."))
                .extracting(FieldError::message)
                .containsExactly("Send the justification together with a priority.");
    }

    @Test
    void aJustificationIsCountedInCharacters() {
        // An emoji is two UTF-16 units but one character, as maxLength counts it.
        String longest = "\uD83D\uDCA1".repeat(Incident.MAX_PRIORITY_REASON_LENGTH);
        assertThat(Incident.priorityErrors(Priority.LOW, longest)).isEmpty();
        assertThat(Incident.priorityErrors(Priority.LOW, longest + "a"))
                .extracting(FieldError::field)
                .containsExactly("priorityReason");
    }

    @Test
    void aPriorityIsNotSetWithAnInvalidJustification() {
        var incident = fixture.reported();

        assertThatThrownBy(
                        () ->
                                incident.prioritize(
                                        Priority.HIGH,
                                        "\u00A0",
                                        PrioritySource.MANUAL,
                                        fixture.operator,
                                        LATER))
                .isInstanceOfSatisfying(
                        InvalidIncidentDataException.class,
                        ex ->
                                assertThat(ex.fieldErrors())
                                        .extracting(FieldError::field)
                                        .containsExactly("priorityReason"));
        assertThat(incident.getPriority()).isEqualTo(Priority.MEDIUM);
        assertThat(incident.getPriorityReason()).isEqualTo("Dark street");
    }

    /** The technician's transition is refused on its reason and adds nothing to the history. */
    private void assertReasonRejected(
            Incident incident, IncidentTransition transition, String reason) {
        var statusBefore = incident.getStatus();
        var historyBefore = incident.getStatusChanges().size();

        assertThatThrownBy(
                        () ->
                                incident.changeStatus(
                                        transition,
                                        fixture.technician,
                                        TransitionDetails.withReason(reason),
                                        LATER))
                .isInstanceOfSatisfying(
                        InvalidIncidentDataException.class,
                        ex ->
                                assertThat(ex.fieldErrors())
                                        .extracting(FieldError::field)
                                        .containsExactly("reason"));
        assertThat(incident.getStatus()).isEqualTo(statusBefore);
        assertThat(incident.getStatusChanges()).hasSize(historyBefore);
    }
}
