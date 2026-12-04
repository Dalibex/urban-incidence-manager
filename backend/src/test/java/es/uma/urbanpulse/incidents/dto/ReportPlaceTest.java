package es.uma.urbanpulse.incidents.dto;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import es.uma.urbanpulse.incidents.dto.ReportResponse.ReportPlace;
import es.uma.urbanpulse.incidents.entity.AddressStatus;
import es.uma.urbanpulse.incidents.entity.DistrictStatus;
import es.uma.urbanpulse.incidents.entity.Incident;
import org.junit.jupiter.api.Test;

/** {@link ReportPlace} of an incident with no location, which the API tests cannot create. */
class ReportPlaceTest {

    // The contract: while either status is PENDING a client may read the report again, so with no
    // location both are final and nothing is left to wait for.
    @Test
    void withoutALocationBothStatusesAreFinal() {
        var place = ReportPlace.of(mock(Incident.class));

        assertThat(place.addressStatus()).isEqualTo(AddressStatus.UNAVAILABLE);
        assertThat(place.districtStatus()).isEqualTo(DistrictStatus.OUTSIDE_AREA);
        assertThat(place.address()).isNull();
        assertThat(place.district()).isNull();
        assertThat(place.neighborhood()).isNull();
    }
}
