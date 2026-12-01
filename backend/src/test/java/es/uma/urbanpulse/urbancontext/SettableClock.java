package es.uma.urbanpulse.urbancontext;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;

/**
 * A clock that shows the instant the test sets and never moves by itself, so the window of a run of
 * the weather grid job (#451) is the same on every machine. {@link MutableClock} follows the real
 * time and cannot do that.
 */
final class SettableClock extends Clock {

    private volatile Clock current = Clock.fixed(Instant.EPOCH, ZoneOffset.UTC);

    void set(Instant instant) {
        current = Clock.fixed(instant, ZoneOffset.UTC);
    }

    void advance(Duration duration) {
        set(current.instant().plus(duration));
    }

    @Override
    public Instant instant() {
        return current.instant();
    }

    @Override
    public ZoneId getZone() {
        return current.getZone();
    }

    @Override
    public Clock withZone(ZoneId zone) {
        throw new UnsupportedOperationException("The tests only need UTC");
    }
}
