package es.uma.urbanpulse.incidents.controller;

import es.uma.urbanpulse.incidents.dto.IncidentActionRequest;
import es.uma.urbanpulse.incidents.dto.IncidentResponse;
import es.uma.urbanpulse.incidents.dto.MergeIncidentRequest;
import es.uma.urbanpulse.incidents.entity.IncidentTransition;
import es.uma.urbanpulse.incidents.entity.TransitionDetails;
import es.uma.urbanpulse.incidents.service.IncidentLifecycleService;
import es.uma.urbanpulse.incidents.service.IncidentMergeService;
import es.uma.urbanpulse.shared.security.AuthenticatedUser;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * The lifecycle actions of an incident (ADR-0020), one sub-resource per transition, and the merge
 * of ADR-0029. The role is checked by the security filters ({@code 403}, {@code
 * ApiAuthorizationRules}); {@link IncidentLifecycleService} answers {@code 404} for an incident the
 * caller cannot see and {@code 409} for a stale version or a transition the table does not allow,
 * and the domain answers {@code 422} for missing data, in that order.
 */
@RestController
@RequestMapping("/api/v1/incidents/{incidentId}")
class IncidentLifecycleController {

    private final IncidentLifecycleService lifecycle;
    private final IncidentMergeService merges;

    IncidentLifecycleController(IncidentLifecycleService lifecycle, IncidentMergeService merges) {
        this.lifecycle = lifecycle;
        this.merges = merges;
    }

    @PostMapping("/validation")
    IncidentResponse validate(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID incidentId,
            @RequestBody IncidentActionRequest request) {
        return change(user, incidentId, request, IncidentTransition.VALIDATION);
    }

    @PostMapping("/rejection")
    IncidentResponse reject(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID incidentId,
            @RequestBody IncidentActionRequest request) {
        return change(user, incidentId, request, IncidentTransition.REJECTION);
    }

    @PostMapping("/information-requests")
    IncidentResponse requestInformation(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID incidentId,
            @RequestBody IncidentActionRequest request) {
        return change(user, incidentId, request, IncidentTransition.INFORMATION_REQUEST);
    }

    @PostMapping("/acceptance")
    IncidentResponse accept(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID incidentId,
            @RequestBody IncidentActionRequest request) {
        return change(user, incidentId, request, IncidentTransition.ACCEPTANCE);
    }

    @PostMapping("/resolution")
    IncidentResponse resolve(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID incidentId,
            @RequestBody IncidentActionRequest request) {
        return change(user, incidentId, request, IncidentTransition.RESOLUTION);
    }

    @PostMapping("/closure")
    IncidentResponse close(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID incidentId,
            @RequestBody IncidentActionRequest request) {
        return change(user, incidentId, request, IncidentTransition.CLOSURE);
    }

    @PostMapping("/reopening")
    IncidentResponse reopen(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID incidentId,
            @RequestBody IncidentActionRequest request) {
        return change(user, incidentId, request, IncidentTransition.REOPENING);
    }

    /** Merges this incident into {@code targetIncidentId} (ADR-0029). */
    @PostMapping("/merge")
    IncidentResponse merge(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID incidentId,
            @RequestBody MergeIncidentRequest request) {
        return merges.merge(incidentId, request, user.id(), user.role());
    }

    private IncidentResponse change(
            AuthenticatedUser user,
            UUID incidentId,
            IncidentActionRequest request,
            IncidentTransition transition) {
        return lifecycle.changeStatus(
                incidentId,
                request.version(),
                transition,
                TransitionDetails.withReason(request.reason()),
                user.id(),
                user.role());
    }
}
