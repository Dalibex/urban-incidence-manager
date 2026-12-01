package es.uma.urbanpulse.geospatial.controller;

import es.uma.urbanpulse.geospatial.dto.DistrictResponse;
import es.uma.urbanpulse.geospatial.service.DistrictLookup;
import es.uma.urbanpulse.shared.web.QueryParameters;
import java.util.List;
import java.util.Set;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * {@code listDistricts}: the districts of the {@code district} filter of the staff lists (#59).
 * Only staff may call it ({@code ApiAuthorizationRules}).
 */
@RestController
@RequestMapping("/api/v1/districts")
class DistrictController {

    private final DistrictLookup districts;

    DistrictController(DistrictLookup districts) {
        this.districts = districts;
    }

    @GetMapping
    List<DistrictResponse> listDistricts(@RequestParam MultiValueMap<String, String> parameters) {
        QueryParameters.requireKnownAndFilled(parameters, Set.of());
        return districts.names().stream().map(DistrictResponse::new).toList();
    }
}
