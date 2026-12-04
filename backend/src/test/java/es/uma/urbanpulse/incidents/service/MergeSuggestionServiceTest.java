package es.uma.urbanpulse.incidents.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyDouble;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.incidents.dto.MergeSuggestionResponse;
import es.uma.urbanpulse.incidents.entity.Incident;
import es.uma.urbanpulse.incidents.entity.IncidentStatus;
import es.uma.urbanpulse.incidents.repository.IncidentRepository;
import es.uma.urbanpulse.incidents.repository.IncidentRepository.MergeCandidate;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.data.jpa.domain.Specification;

/**
 * The step of {@link MergeSuggestionService} that the API tests cannot reach: a candidate that the
 * query found but that stopped being a target of a merge before it was loaded.
 */
class MergeSuggestionServiceTest {

    private final IncidentRepository incidents = mock(IncidentRepository.class);
    private final MergeSuggestionService service =
            new MergeSuggestionService(
                    incidents, new MergeSuggestionProperties(50, Duration.ofDays(30), 5));

    @Test
    @SuppressWarnings("unchecked")
    void aCandidateThatIsNoLongerATargetWhenItIsLoadedIsLeftOut() {
        var asks = incident(1L, IncidentStatus.REPORTED);
        var mergedMeanwhile = incident(2L, IncidentStatus.MERGED);
        var stillOpen = incident(3L, IncidentStatus.VALIDATED);
        var candidates = List.of(candidate(2L, 5), candidate(3L, 9));
        when(incidents.findOne(any(Specification.class))).thenReturn(Optional.of(asks));
        when(incidents.findMergeCandidates(eq(1L), anyList(), anyDouble(), anyLong(), anyInt()))
                .thenReturn(candidates);
        when(incidents.findByIdIn(anyList())).thenReturn(List.of(mergedMeanwhile, stillOpen));

        var suggestions =
                service.suggestionsFor(
                        UUID.randomUUID(), UUID.randomUUID(), Role.MUNICIPAL_OPERATOR);

        assertThat(suggestions)
                .extracting(MergeSuggestionResponse::status)
                .containsExactly(IncidentStatus.VALIDATED);
    }

    private static Incident incident(long id, IncidentStatus status) {
        var incident = mock(Incident.class);
        when(incident.getId()).thenReturn(id);
        when(incident.getPublicId()).thenReturn(UUID.randomUUID());
        when(incident.getStatus()).thenReturn(status);
        when(incident.getReportedAt()).thenReturn(OffsetDateTime.now());
        return incident;
    }

    private static MergeCandidate candidate(long id, double distanceMeters) {
        var candidate = mock(MergeCandidate.class);
        when(candidate.getId()).thenReturn(id);
        when(candidate.getDistanceMeters()).thenReturn(distanceMeters);
        return candidate;
    }
}
