package es.uma.urbanpulse.incidents.controller;

import es.uma.urbanpulse.incidents.service.ThumbnailBackfill;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

/**
 * The one-off admin process that generates the thumbnails of the photos that have none (#423,
 * 12-factor XII), run with the same image, configuration and evidence volume as the backend
 * (docs/deployment.md):
 *
 * <pre>docker compose --profile admin run --rm generate-thumbnails</pre>
 *
 * <p>The bean only exists with the {@value #PROFILE} profile, so a normal start never runs it. With
 * that profile no web server starts ({@code application-generate-thumbnails.yaml}) and {@code
 * UrbanpulseApplication} ends the process when this runner returns. A photo that failed stops the
 * process with an error once every other photo was processed, so running it again retries it.
 */
@Component
@Profile(ThumbnailBackfillCommand.PROFILE)
class ThumbnailBackfillCommand implements ApplicationRunner {

    static final String PROFILE = "generate-thumbnails";

    private static final Logger log = LoggerFactory.getLogger(ThumbnailBackfillCommand.class);

    private final ThumbnailBackfill backfill;

    ThumbnailBackfillCommand(ThumbnailBackfill backfill) {
        this.backfill = backfill;
    }

    @Override
    public void run(ApplicationArguments args) {
        var result = backfill.run();
        log.info(
                "Thumbnails: {} generated, {} skipped (they cannot have one or already had one),"
                        + " {} failed.",
                result.generated(),
                result.skipped(),
                result.failed());
        if (result.failed() > 0) {
            throw new IllegalStateException(
                    result.failed()
                            + " photos got no thumbnail because of an error: see the warnings"
                            + " above, and run the process again.");
        }
    }
}
