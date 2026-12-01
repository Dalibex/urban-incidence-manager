package es.uma.urbanpulse.identity.controller;

import es.uma.urbanpulse.identity.dto.TechnicianSummary;
import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.identity.repository.UserRepository;
import es.uma.urbanpulse.shared.web.PageRequests;
import es.uma.urbanpulse.shared.web.PageResponse;
import es.uma.urbanpulse.shared.web.QueryParameters;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import java.util.Set;
import org.springframework.data.domain.Sort;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * {@code listTechnicians}: the technicians an incident can be assigned to (#190). It is the same
 * rule the assignment checks, an enabled {@code TECHNICIAN}, so every technician listed here is
 * accepted by {@code createIncidentAssignment}.
 */
@RestController
@RequestMapping("/api/v1/technicians")
class TechnicianController {

    // The one order of listTechnicians in the contract; PageRequests adds the id after it.
    private static final Sort BY_NAME = Sort.by("name");

    // Every query parameter of listTechnicians in the contract; any other one is a 400. None may
    // repeat.
    private static final Set<String> PARAMETERS = Set.of("page", "size");

    private final UserRepository users;

    TechnicianController(UserRepository users) {
        this.users = users;
    }

    @GetMapping
    PageResponse<TechnicianSummary> list(
            @RequestParam MultiValueMap<String, String> parameters,
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size) {
        QueryParameters.requireKnownAndFilled(parameters, PARAMETERS);
        QueryParameters.requireSingle(parameters, PARAMETERS);
        return PageResponse.of(
                users.findByRoleAndEnabledTrue(
                        Role.TECHNICIAN, PageRequests.of(page, size, BY_NAME)),
                TechnicianSummary::from);
    }
}
