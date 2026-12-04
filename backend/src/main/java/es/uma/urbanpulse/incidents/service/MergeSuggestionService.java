package es.uma.urbanpulse.incidents.service;

import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.incidents.dto.MergeSuggestionResponse;
import es.uma.urbanpulse.incidents.entity.Incident;
import es.uma.urbanpulse.incidents.entity.IncidentTransition;
import es.uma.urbanpulse.incidents.repository.IncidentRepository;
import es.uma.urbanpulse.incidents.repository.IncidentRepository.MergeCandidate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * The merge suggestions of ADR-0029 ({@code listIncidentMergeSuggestions}, #337): the incidents an
 * incident may be merged into, closest first, by the distance, the window and the limit of {@link
 * MergeSuggestionProperties}.
 *
 * <p>It only reads, and only when an operator asks: reporting never calls it, so it cannot block,
 * delay or change a report, and it never merges. The role is checked by the security filters
 * ({@code ApiAuthorizationRules}); an incident the caller may not see answers {@code 404}, as every
 * read of an incident does.
 */
@Service
@Transactional(readOnly = true)
public class MergeSuggestionService {

    private static final List<String> TARGETS =
            Incident.mergeTargets().stream().map(Enum::name).sorted().toList();

    private final IncidentRepository incidents;
    private final MergeSuggestionProperties properties;

    public MergeSuggestionService(
            IncidentRepository incidents, MergeSuggestionProperties properties) {
        this.incidents = incidents;
        this.properties = properties;
    }

    /**
     * The incidents {@code incidentId} may be merged into, closest first.
     *
     * @return an empty list when the incident cannot be merged, or when no incident is near
     * @throws IncidentNotFoundException if the incident does not exist or the caller may not see it
     */
    public List<MergeSuggestionResponse> suggestionsFor(UUID incidentId, UUID userId, Role role) {
        var incident =
                incidents
                        .findOne(
                                IncidentReadAccess.visibleTo(userId, role)
                                        .and(IncidentReadAccess.withId(incidentId)))
                        .orElseThrow(() -> new IncidentNotFoundException(incidentId));
        // Nothing can be merged from any other status, so nothing is suggested.
        if (!IncidentTransition.MERGE.startsFrom(incident.getStatus())) {
            return List.of();
        }
        var candidates =
                incidents.findMergeCandidates(
                        incident.getId(),
                        TARGETS,
                        properties.distanceMeters(),
                        properties.window().toSeconds(),
                        properties.limit());
        if (candidates.isEmpty()) {
            return List.of();
        }
        Map<Long, Incident> byId =
                incidents
                        .findByIdIn(candidates.stream().map(MergeCandidate::getId).toList())
                        .stream()
                        .collect(Collectors.toMap(Incident::getId, Function.identity()));
        // The order of the query, closest first. The candidates are loaded in a second query (read
        // committed), so one merged, resolved or closed in between is left out: the response never
        // lists an incident that is no longer a target of a merge.
        return candidates.stream()
                .filter(candidate -> isTarget(byId.get(candidate.getId())))
                .map(
                        candidate ->
                                MergeSuggestionResponse.of(
                                        byId.get(candidate.getId()), candidate.getDistanceMeters()))
                .toList();
    }

    private static boolean isTarget(Incident candidate) {
        return candidate != null && Incident.mergeTargets().contains(candidate.getStatus());
    }
}
