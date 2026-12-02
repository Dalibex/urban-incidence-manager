package es.uma.urbanpulse.shared;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;

/**
 * Runs the {@code @Scheduled} jobs inside the backend, such as the clean-up of old refresh tokens.
 * Valid while there is a single replica (ADR-0011): with more, each one would run every job.
 *
 * <p>A one-off admin process ({@code urbanpulse.one-off-process}, 12-factor XII) runs none of them:
 * it runs next to the backend, and its jobs would be a second replica of the backend's while it
 * lasts, such as the address worker calling Nominatim again for the same incidents, or the weather
 * grid job calling Open-Meteo a second time (#423). It is turned off here, not by each job's
 * setting, because the deployment sets those settings in the environment of every backend service.
 */
@Configuration
@ConditionalOnProperty(
        name = "urbanpulse.one-off-process",
        havingValue = "false",
        matchIfMissing = true)
@EnableScheduling
class SchedulingConfig {}
