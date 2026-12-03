package es.uma.urbanpulse.incidents.entity;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import es.uma.urbanpulse.shared.error.FieldError;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

/**
 * The merge of ADR-0029 on the entity: what each incident looks like after it, and the rules that
 * refuse it without changing either incident. Who may merge, and from which statuses, is in {@link
 * IncidentTransitionTest} with the rest of the table.
 */
class IncidentMergeTest {

    private static final String REASON = "The same pothole, reported twice.";

    private final IncidentFixture fixture = new IncidentFixture();

    @Test
    void theMergedIncidentPointsToTheOneThatRemainsAndBothHistoriesSayIt() {
        var remains = fixture.in(IncidentStatus.VALIDATED);
        var merged = fixture.reported();
        var reports = List.of(UUID.randomUUID(), UUID.randomUUID());
        var remainsHistory = remains.getStatusChanges().size();

        var change =
                merged.mergeInto(remains, fixture.operator, REASON, reports, IncidentFixture.LATER);

        assertThat(merged.getStatus()).isEqualTo(IncidentStatus.MERGED);
        assertThat(merged.mergedInto()).containsSame(remains);
        assertThat(merged.getUpdatedAt().toInstant()).isEqualTo(IncidentFixture.LATER);
        assertThat(change.getPreviousStatus()).isEqualTo(IncidentStatus.REPORTED);
        assertThat(change.getNewStatus()).isEqualTo(IncidentStatus.MERGED);
        assertThat(change.getReason()).isEqualTo(REASON);
        assertThat(change.isVisibleToCitizen()).isTrue();
        assertThat(change.citizenSeesReason()).isFalse();
        assertThat(change.getAssociatedData())
                .contains("\"action\": \"MERGED\"")
                .contains(remains.getPublicId().toString())
                .contains(reports.get(0).toString(), reports.get(1).toString());

        assertThat(remains.getStatus()).isEqualTo(IncidentStatus.VALIDATED);
        assertThat(remains.mergedInto()).isEmpty();
        assertThat(remains.getUpdatedAt().toInstant()).isEqualTo(IncidentFixture.LATER);
        assertThat(remains.getStatusChanges()).hasSize(remainsHistory + 1);
        var joined = remains.getStatusChanges().getLast();
        assertThat(joined.getPreviousStatus()).isEqualTo(IncidentStatus.VALIDATED);
        assertThat(joined.getNewStatus()).isEqualTo(IncidentStatus.VALIDATED);
        assertThat(joined.isVisibleToCitizen()).isFalse();
        assertThat(joined.citizenSeesReason()).isFalse();
        assertThat(joined.getActor()).isSameAs(fixture.operator);
        assertThat(joined.getInstant()).isEqualTo(change.getInstant());
        assertThat(joined.getAssociatedData())
                .contains("\"action\": \"REPORTS_MERGED\"")
                .contains(merged.getPublicId().toString());
    }

    @ParameterizedTest
    @EnumSource(
            value = IncidentStatus.class,
            names = {"RESOLVED", "REJECTED", "CLOSED", "MERGED"})
    void anIncidentIsNotMergedIntoOneThatNoLongerTakesReports(IncidentStatus status) {
        var remains = fixture.in(status);
        var merged = fixture.reported();

        assertThatThrownBy(
                        () ->
                                merged.mergeInto(
                                        remains,
                                        fixture.operator,
                                        REASON,
                                        List.of(),
                                        IncidentFixture.LATER))
                .isInstanceOf(InvalidTransitionException.class);
        assertUnchanged(merged, remains, status);
    }

    @Test
    void anIncidentCannotJoinItself() {
        var incident = fixture.reported();

        assertThatThrownBy(
                        () ->
                                incident.mergeInto(
                                        incident,
                                        fixture.operator,
                                        REASON,
                                        List.of(),
                                        IncidentFixture.LATER))
                .isInstanceOfSatisfying(
                        InvalidIncidentDataException.class,
                        ex ->
                                assertThat(ex.fieldErrors())
                                        .extracting(FieldError::field)
                                        .containsExactly("targetIncidentId"));
        assertThat(incident.getStatus()).isEqualTo(IncidentStatus.REPORTED);
        assertThat(incident.getStatusChanges()).hasSize(1);
    }

    @Test
    void aMergeNeedsAReason() {
        var remains = fixture.reported();
        var merged = fixture.reported();

        for (String reason : new String[] {null, "", "  ", "a".repeat(2001)}) {
            assertThat(merged.mergeErrors(remains, reason))
                    .extracting(FieldError::field)
                    .containsExactly("reason");
            assertThatThrownBy(
                            () ->
                                    merged.mergeInto(
                                            remains,
                                            fixture.operator,
                                            reason,
                                            List.of(),
                                            IncidentFixture.LATER))
                    .isInstanceOf(InvalidIncidentDataException.class);
        }
        assertUnchanged(merged, remains, IncidentStatus.REPORTED);
        assertThat(merged.mergeErrors(remains, REASON)).isEmpty();
    }

    @Test
    void theStatusChangeOfTheOtherActionsNeverMerges() {
        var incident = fixture.reported();

        assertThatThrownBy(
                        () ->
                                incident.changeStatus(
                                        IncidentTransition.MERGE,
                                        fixture.operator,
                                        TransitionDetails.withReason(REASON),
                                        IncidentFixture.LATER))
                .isInstanceOf(IllegalArgumentException.class);
    }

    // ADR-0029: like REJECTED and CLOSED, a merged incident keeps its category and priority.
    @Test
    void aMergedIncidentCannotBeClassified() {
        var merged = fixture.in(IncidentStatus.MERGED);

        assertThatThrownBy(merged::checkClassifiable)
                .isInstanceOf(ClassificationNotAllowedException.class);
    }

    private static void assertUnchanged(
            Incident merged, Incident remains, IncidentStatus remainsStatus) {
        assertThat(merged.getStatus()).isEqualTo(IncidentStatus.REPORTED);
        assertThat(merged.mergedInto()).isEmpty();
        assertThat(merged.getStatusChanges()).hasSize(1);
        assertThat(remains.getStatus()).isEqualTo(remainsStatus);
        assertThat(remains.getStatusChanges().getLast().getNewStatus()).isEqualTo(remainsStatus);
        assertThat(remains.getStatusChanges().getLast().isVisibleToCitizen()).isTrue();
    }
}
