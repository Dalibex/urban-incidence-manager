package es.uma.urbanpulse.incidents.controller;

import es.uma.urbanpulse.incidents.dto.IncidentPositionResponse;
import es.uma.urbanpulse.incidents.entity.IncidentStatus;
import es.uma.urbanpulse.incidents.entity.Priority;
import es.uma.urbanpulse.incidents.service.BoundingBox;
import es.uma.urbanpulse.incidents.service.IncidentQueryService;
import es.uma.urbanpulse.shared.security.AuthenticatedUser;
import es.uma.urbanpulse.shared.web.PageRequests;
import es.uma.urbanpulse.shared.web.PageResponse;
import es.uma.urbanpulse.shared.web.QueryParameters;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.springframework.data.domain.Sort;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * {@code listIncidentLocations}, the positions for the map. Only staff with a map may call it; the
 * service scopes a technician to their active assignments (docs/security.md).
 */
@RestController
@RequestMapping("/api/v1/incident-locations")
class IncidentLocationController {

    // The page and the limits of the bounding box, each taken once. There is no sort: the pages
    // are ordered by id descending only (IncidentQueryService.locations).
    private static final Set<String> PAGE_AND_BOX_PARAMETERS =
            Set.of("page", "size", "minLatitude", "minLongitude", "maxLatitude", "maxLongitude");

    // Every query parameter of listIncidentLocations in the contract; any other one is a 400. Only
    // the filters the contract declares as arrays may repeat.
    private static final Set<String> PARAMETERS =
            Stream.concat(PAGE_AND_BOX_PARAMETERS.stream(), IncidentFilterParameters.NAMES.stream())
                    .collect(Collectors.toUnmodifiableSet());
    private static final Set<String> SINGLE_PARAMETERS =
            Stream.concat(
                            PAGE_AND_BOX_PARAMETERS.stream(),
                            IncidentFilterParameters.SINGLE_NAMES.stream())
                    .collect(Collectors.toUnmodifiableSet());

    private final IncidentQueryService incidents;

    IncidentLocationController(IncidentQueryService incidents) {
        this.incidents = incidents;
    }

    @GetMapping
    PageResponse<IncidentPositionResponse> list(
            @AuthenticationPrincipal AuthenticatedUser user,
            @RequestParam MultiValueMap<String, String> parameters,
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size,
            @RequestParam(required = false) List<IncidentStatus> status,
            @RequestParam(required = false) List<UUID> categoryId,
            @RequestParam(required = false) List<Priority> priority,
            // Only with an offset, like listIncidents: a local date-time is a 400.
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME)
                    OffsetDateTime reportedFrom,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME)
                    OffsetDateTime reportedTo,
            @RequestParam(required = false) List<UUID> departmentId,
            @RequestParam(required = false) String q,
            @RequestParam(required = false) Double minLatitude,
            @RequestParam(required = false) Double minLongitude,
            @RequestParam(required = false) Double maxLatitude,
            @RequestParam(required = false) Double maxLongitude) {
        QueryParameters.requireKnownAndFilled(parameters, PARAMETERS);
        QueryParameters.requireSingle(parameters, SINGLE_PARAMETERS);
        var filter =
                IncidentFilterParameters.toFilter(
                        status,
                        categoryId,
                        priority,
                        reportedFrom,
                        reportedTo,
                        departmentId,
                        parameters.get("district"),
                        q);
        var box = BoundingBox.fromLimits(minLatitude, minLongitude, maxLatitude, maxLongitude);
        return incidents.locations(
                user.id(), user.role(), filter, box, PageRequests.of(page, size, Sort.unsorted()));
    }
}
