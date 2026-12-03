package es.uma.urbanpulse.incidents.service;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * The rule of the merge suggestions of ADR-0029 (#337), which the ADR owns: an incident is
 * suggested when its position is at most {@code distanceMeters} from the one that asks and it was
 * reported at most {@code window} before or after it; at most {@code limit} are listed.
 *
 * <p>The checks run when the application starts, so a value that would make the query read most of
 * the city, or answer more than the contract allows, stops the start.
 *
 * @param distanceMeters the greatest distance between the two positions, in metres
 * @param window the greatest time between the two reports, before or after
 * @param limit the most candidates listed, at most {@value #MAX_LIMIT} ({@code maxItems} in the
 *     contract)
 */
@ConfigurationProperties("urbanpulse.incidents.merge-suggestions")
public record MergeSuggestionProperties(
        @DefaultValue("50") double distanceMeters,
        @DefaultValue("P30D") Duration window,
        @DefaultValue("5") int limit) {

    /** {@code maxItems} of {@code listIncidentMergeSuggestions} in the contract. */
    static final int MAX_LIMIT = 20;

    /** More than this would read most of the city for every suggestion. */
    static final double MAX_DISTANCE_METERS = 1000;

    public MergeSuggestionProperties {
        if (!(distanceMeters > 0 && distanceMeters <= MAX_DISTANCE_METERS)) {
            throw new IllegalArgumentException(
                    "urbanpulse.incidents.merge-suggestions.distance-meters must be more than 0 and"
                            + " at most "
                            + MAX_DISTANCE_METERS);
        }
        if (window == null || window.isNegative() || window.isZero()) {
            throw new IllegalArgumentException(
                    "urbanpulse.incidents.merge-suggestions.window must be a positive duration");
        }
        if (limit < 1 || limit > MAX_LIMIT) {
            throw new IllegalArgumentException(
                    "urbanpulse.incidents.merge-suggestions.limit must be between 1 and "
                            + MAX_LIMIT);
        }
    }
}
