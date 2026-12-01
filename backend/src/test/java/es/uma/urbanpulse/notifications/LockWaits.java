package es.uma.urbanpulse.notifications;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.springframework.jdbc.core.JdbcTemplate;

/** Waits of the concurrency tests, which hold a row lock while another request runs. */
final class LockWaits {

    private LockWaits() {}

    /** Gives up after 5 seconds, so a request that never waits makes the test fail, not hang. */
    static void untilQueriesWaitForALock(JdbcTemplate jdbc, int queries)
            throws InterruptedException {
        var deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (System.nanoTime() < deadline
                && jdbc.queryForObject(
                                "SELECT count(*) FROM pg_stat_activity"
                                        + " WHERE wait_event_type = 'Lock'"
                                        + " AND datname = current_database()",
                                Integer.class)
                        < queries) {
            Thread.sleep(20);
        }
    }

    static void awaitUninterruptibly(CountDownLatch latch) {
        try {
            latch.await(10, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
