package es.uma.urbanpulse.incidents.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import es.uma.urbanpulse.shared.storage.EvidenceProperties.DownloadLimit;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.util.unit.DataSize;

/**
 * {@link DownloadBudget}: the bytes each user, and every user together, may download in a window
 * (#344), so the monthly credits of the storage provider last the month.
 */
class DownloadBudgetTest {

    private static final Duration WINDOW = Duration.ofHours(24);

    private final MutableClock clock = new MutableClock(Instant.parse("2026-12-01T10:00:00Z"));
    private final DownloadBudget budget =
            new DownloadBudget(
                    new DownloadLimit(DataSize.ofBytes(1000), WINDOW),
                    new DownloadLimit(DataSize.ofBytes(2500), WINDOW),
                    clock);
    private final UUID user = UUID.randomUUID();

    @Test
    void underTheLimitEveryDownloadIsServed() {
        budget.charge(user, 400);
        budget.charge(user, 599);

        assertThatCode(() -> budget.requireRoomFor(user)).doesNotThrowAnyException();
    }

    @Test
    void theDownloadThatReachesTheLimitIsTheLastOneUntilTheWindowEnds() {
        budget.requireRoomFor(user);
        budget.charge(user, 1000);
        clock.advance(Duration.ofHours(1));

        assertThatThrownBy(() -> budget.requireRoomFor(user))
                .isInstanceOfSatisfying(
                        DownloadLimitReachedException.class,
                        e -> assertThat(e.retryAfter()).contains(Duration.ofHours(23)));
    }

    @Test
    void aNewWindowStartsWhenTheLastOneEnds() {
        budget.charge(user, 5000);
        clock.advance(WINDOW);

        assertThatCode(() -> budget.requireRoomFor(user)).doesNotThrowAnyException();
        budget.charge(user, 10);
        assertThatCode(() -> budget.requireRoomFor(user)).doesNotThrowAnyException();
    }

    @Test
    void eachUserHasTheirOwnBudget() {
        // Over the limit of the user, under the one of everyone.
        budget.charge(user, 1500);
        assertThatThrownBy(() -> budget.requireRoomFor(user))
                .isInstanceOf(DownloadLimitReachedException.class);

        assertThatCode(() -> budget.requireRoomFor(UUID.randomUUID())).doesNotThrowAnyException();
    }

    @Test
    void everyUserTogetherHasALimitWhateverTheNumberOfAccounts() {
        budget.charge(UUID.randomUUID(), 900);
        budget.charge(UUID.randomUUID(), 900);
        budget.charge(UUID.randomUUID(), 900);
        clock.advance(Duration.ofHours(2));

        assertThatThrownBy(() -> budget.requireRoomFor(UUID.randomUUID()))
                .isInstanceOfSatisfying(
                        DownloadLimitReachedException.class,
                        e -> {
                            assertThat(e.retryAfter()).contains(Duration.ofHours(22));
                            assertThat(e.getMessage())
                                    .isEqualTo("Too many downloads. Try again later.");
                        });

        clock.advance(Duration.ofHours(22));
        assertThatCode(() -> budget.requireRoomFor(UUID.randomUUID())).doesNotThrowAnyException();
    }

    private static final class MutableClock extends Clock {

        private volatile Instant now;

        MutableClock(Instant now) {
            this.now = now;
        }

        void advance(Duration duration) {
            now = now.plus(duration);
        }

        @Override
        public Instant instant() {
            return now;
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }
    }
}
