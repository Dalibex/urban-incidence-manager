package es.uma.urbanpulse.incidents.dto;

import es.uma.urbanpulse.shared.text.Text;
import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotNull;
import java.util.UUID;

public record CreateIncidentRequest(
        @NotNull @Text(max = 120) String title,
        @NotNull @Text(max = 2000) String description,
        UUID categoryId,
        @NotNull @Valid ReportedLocation location) {

    public record ReportedLocation(
            @NotNull @DecimalMin("-90") @DecimalMax("90") Double latitude,
            @NotNull @DecimalMin("-180") @DecimalMax("180") Double longitude,
            // Double.MAX_VALUE: JSON reads 1e400 as Infinity, which is no distance (#490).
            @DecimalMin("0") @DecimalMax("1.7976931348623157E308") Double accuracy) {}
}
