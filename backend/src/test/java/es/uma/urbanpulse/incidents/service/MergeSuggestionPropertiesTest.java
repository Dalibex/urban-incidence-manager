package es.uma.urbanpulse.incidents.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;

import java.time.Duration;
import org.junit.jupiter.api.Test;

/** The checks of the rule of the merge suggestions (ADR-0029, #337) when the application starts. */
class MergeSuggestionPropertiesTest {

    private static final Duration MONTH = Duration.ofDays(30);

    @Test
    void theDefaultsOfTheAdrAreValid() {
        var properties = new MergeSuggestionProperties(50, MONTH, 5);

        assertThat(properties.distanceMeters()).isEqualTo(50);
        assertThat(properties.window()).isEqualTo(MONTH);
        assertThat(properties.limit()).isEqualTo(5);
    }

    @Test
    void aDistanceOfZeroOrOverAKilometreStopsTheStart() {
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new MergeSuggestionProperties(0, MONTH, 5));
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new MergeSuggestionProperties(1001, MONTH, 5));
    }

    @Test
    void anEmptyOrNegativeWindowStopsTheStart() {
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new MergeSuggestionProperties(50, Duration.ZERO, 5));
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new MergeSuggestionProperties(50, Duration.ofDays(-1), 5));
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new MergeSuggestionProperties(50, null, 5));
    }

    @Test
    void aLimitOutsideTheContractStopsTheStart() {
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new MergeSuggestionProperties(50, MONTH, 0));
        assertThatIllegalArgumentException()
                .isThrownBy(
                        () ->
                                new MergeSuggestionProperties(
                                        50, MONTH, MergeSuggestionProperties.MAX_LIMIT + 1));
    }
}
