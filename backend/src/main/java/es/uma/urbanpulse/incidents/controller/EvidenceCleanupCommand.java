package es.uma.urbanpulse.incidents.controller;

import es.uma.urbanpulse.incidents.service.EvidenceCleanup;
import es.uma.urbanpulse.shared.storage.StorageProviders;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

/**
 * The one-off admin process that lists, or deletes with {@code --delete}, the files of a storage
 * that no row references and are older than an hour (ADR-0027, 12-factor XII), run with the same
 * image and configuration as the backend (docs/deployment.md):
 *
 * <pre>docker compose --profile admin run --rm clean-evidence --storage=cloudinary</pre>
 *
 * <p>Without {@code --delete} it only lists them. With it, it deletes them unless there are more
 * than {@code --max-deletions} ({@value #DEFAULT_MAX_DELETIONS} by default): then it deletes none
 * and stops with an error. The bean only exists with the {@value #PROFILE} profile.
 */
@Component
@Profile(EvidenceCleanupCommand.PROFILE)
class EvidenceCleanupCommand implements ApplicationRunner {

    static final String PROFILE = "clean-evidence";
    static final int DEFAULT_MAX_DELETIONS = 100;

    private static final Logger log = LoggerFactory.getLogger(EvidenceCleanupCommand.class);

    private final EvidenceCleanup cleanup;
    private final StorageProviders providers;

    EvidenceCleanupCommand(EvidenceCleanup cleanup, StorageProviders providers) {
        this.cleanup = cleanup;
        this.providers = providers;
    }

    @Override
    public void run(ApplicationArguments args) {
        var storageName = EvidenceCopyCommand.CommandOptions.required(args, "storage");
        var delete = args.containsOption("delete");
        var result = cleanup.run(providers.create(storageName), delete, maxDeletions(args));
        result.unreferenced()
                .forEach(
                        file ->
                                log.info(
                                        "Without a row: {} (stored at {})",
                                        file.key(),
                                        file.storedAt()));
        if (!delete) {
            log.info(
                    "{} files of {} have no row and are older than {}. Nothing was deleted: run"
                            + " again with --delete to delete them.",
                    result.unreferenced().size(),
                    storageName,
                    EvidenceCleanup.MIN_AGE);
            return;
        }
        log.info(
                "{} files of {} without a row deleted, {} failed.",
                result.deleted(),
                storageName,
                result.failed().size());
        if (!result.failed().isEmpty()) {
            throw new IllegalStateException(
                    result.failed().size()
                            + " files could not be deleted: see the warnings above, and run the"
                            + " process again.");
        }
    }

    private static int maxDeletions(ApplicationArguments args) {
        List<String> values = args.getOptionValues("max-deletions");
        if (values == null) {
            return DEFAULT_MAX_DELETIONS;
        }
        try {
            return Integer.parseInt(values.getFirst());
        } catch (NumberFormatException e) {
            throw new IllegalArgumentException("--max-deletions must be a whole number", e);
        }
    }
}
