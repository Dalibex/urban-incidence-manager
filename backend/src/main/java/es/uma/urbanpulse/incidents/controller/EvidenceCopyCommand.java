package es.uma.urbanpulse.incidents.controller;

import es.uma.urbanpulse.incidents.service.EvidenceCopy;
import es.uma.urbanpulse.shared.storage.StorageProviders;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

/**
 * The one-off admin process that copies every photo and thumbnail from one storage to another under
 * the same key (ADR-0027, 12-factor XII), run with the same image and configuration as the backend
 * (docs/deployment.md):
 *
 * <pre>docker compose --profile admin run --rm copy-evidence --from=local --to=cloudinary</pre>
 *
 * <p>The bean only exists with the {@value #PROFILE} profile, so a normal start never runs it. With
 * that profile no web server starts ({@code application-copy-evidence.yaml}) and {@code
 * UrbanpulseApplication} ends the process when this runner returns. A file that could not be copied
 * stops the process with an error once every other file was copied, so running it again retries it;
 * the switch of {@code STORAGE_PROVIDER} waits until a run names none.
 */
@Component
@Profile(EvidenceCopyCommand.PROFILE)
class EvidenceCopyCommand implements ApplicationRunner {

    static final String PROFILE = "copy-evidence";

    private static final Logger log = LoggerFactory.getLogger(EvidenceCopyCommand.class);

    private final EvidenceCopy copy;
    private final StorageProviders providers;

    EvidenceCopyCommand(EvidenceCopy copy, StorageProviders providers) {
        this.copy = copy;
        this.providers = providers;
    }

    @Override
    public void run(ApplicationArguments args) {
        var from = CommandOptions.required(args, "from");
        var to = CommandOptions.required(args, "to");
        if (from.equalsIgnoreCase(to)) {
            throw new IllegalArgumentException("--from and --to must be different storages");
        }
        var result = copy.run(providers.create(from), providers.create(to));
        log.info(
                "Copy from {} to {}: {} copied, {} already there, {} missing in the source, {}"
                        + " failed.",
                from,
                to,
                result.copied(),
                result.alreadyThere(),
                result.missing().size(),
                result.failed().size());
        result.missing().forEach(problem -> log.warn("Missing in the source: {}", problem));
        result.failed().forEach(problem -> log.warn("Not copied: {}", problem));
        if (!result.isComplete()) {
            throw new IllegalStateException(
                    (result.missing().size() + result.failed().size())
                            + " files were not copied: see the warnings above. Run the process"
                            + " again, or decide what to do with each one, before switching"
                            + " STORAGE_PROVIDER.");
        }
    }

    /** The values of the options of a one-off process. */
    static final class CommandOptions {

        private CommandOptions() {}

        static String required(ApplicationArguments args, String name) {
            List<String> values = args.getOptionValues(name);
            if (values == null || values.size() != 1 || values.getFirst().isBlank()) {
                throw new IllegalArgumentException("Give --" + name + "=<storage> once");
            }
            return values.getFirst();
        }
    }
}
