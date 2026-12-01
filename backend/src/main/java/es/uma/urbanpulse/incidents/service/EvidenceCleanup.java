package es.uma.urbanpulse.incidents.service;

import es.uma.urbanpulse.incidents.repository.AttachmentRepository;
import es.uma.urbanpulse.shared.storage.StorageException;
import es.uma.urbanpulse.shared.storage.StorageService;
import es.uma.urbanpulse.shared.storage.StoredFile;
import java.time.Clock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.domain.Limit;
import org.springframework.stereotype.Service;

/**
 * Finds, and deletes when told to, the files of a storage that no row references, neither as a
 * photo ({@code storage_key}) nor as a thumbnail ({@code thumbnail_storage_key}): the file of an
 * upload whose process died before its row was written (ADR-0027, *Order of writes*). Run by the
 * one-off process {@code incidents.controller.EvidenceCleanupCommand}.
 *
 * <p>Its safeguards: a file younger than {@link #MIN_AGE} is never a candidate, since its upload
 * may still be writing its row; it lists the files unless it is told to delete them; and it deletes
 * nothing when there are more than the maximum of a run, or when the database references none of
 * the files of the storage. Both mean the database is not the storage's own: a development database
 * pointed at the account of the demo, for instance, references none of its photos.
 */
@Service
public class EvidenceCleanup {

    /** How old a file must be before the cleanup may take it as left without a row. */
    public static final Duration MIN_AGE = Duration.ofHours(1);

    static final int BATCH_SIZE = 500;

    private static final Logger log = LoggerFactory.getLogger(EvidenceCleanup.class);

    /** Below every id the database generates: the walk starts after it. */
    private static final long BEFORE_EVERY_ID = 0;

    private final AttachmentRepository attachments;
    private final Clock clock;

    public EvidenceCleanup(AttachmentRepository attachments, Clock clock) {
        this.attachments = attachments;
        this.clock = clock;
    }

    /**
     * What a run found and did.
     *
     * @param unreferenced the files no row references, older than {@link #MIN_AGE}, oldest first
     * @param deleted how many of them were deleted
     * @param failed the keys that could not be deleted
     */
    public record Result(List<StoredFile> unreferenced, int deleted, List<String> failed) {

        public Result {
            unreferenced = List.copyOf(unreferenced);
            failed = List.copyOf(failed);
        }
    }

    /**
     * @param delete whether to delete the files found, or only list them
     * @param maxDeletions the most files a run deletes; above it, it deletes none
     * @throws TooManyUnreferencedFilesException if told to delete more than {@code maxDeletions}
     */
    public Result run(StorageService storage, boolean delete, int maxDeletions) {
        if (maxDeletions < 1) {
            throw new IllegalArgumentException("The maximum of deletions must be 1 or more");
        }
        // The storage first: a file stored after this list is not a candidate, and every row of a
        // listed file is written by the time the database is read, or the file is under MIN_AGE.
        var stored = storage.list();
        var referenced = referencedKeys();
        var cutoff = clock.instant().minus(MIN_AGE);
        var unreferenced =
                stored.stream()
                        .filter(file -> !referenced.contains(file.key()))
                        .filter(file -> file.storedAt().isBefore(cutoff))
                        .sorted(Comparator.comparing(StoredFile::storedAt))
                        .toList();
        if (!delete || unreferenced.isEmpty()) {
            return new Result(unreferenced, 0, List.of());
        }
        if (unreferenced.size() > maxDeletions) {
            throw new TooManyUnreferencedFilesException(unreferenced.size(), maxDeletions);
        }
        if (stored.stream().map(StoredFile::key).noneMatch(referenced::contains)) {
            throw new NotTheDatabaseOfTheStorageException(stored.size());
        }
        int deleted = 0;
        var failed = new ArrayList<String>();
        for (var file : unreferenced) {
            try {
                storage.delete(file.key());
                deleted++;
            } catch (StorageException e) {
                log.warn("Could not delete the unreferenced file {}", file.key(), e);
                failed.add(file.key());
            }
        }
        return new Result(unreferenced, deleted, failed);
    }

    private Set<String> referencedKeys() {
        var keys = new HashSet<String>();
        var after = BEFORE_EVERY_ID;
        while (true) {
            var batch = attachments.findStoredPhotos(after, Limit.of(BATCH_SIZE));
            for (var photo : batch) {
                keys.add(photo.storageKey());
                if (photo.thumbnailStorageKey() != null) {
                    keys.add(photo.thumbnailStorageKey());
                }
            }
            if (batch.size() < BATCH_SIZE) {
                return keys;
            }
            after = batch.getLast().attachmentId();
        }
    }

    /** The database references no file of the storage, so it is not its own: none was deleted. */
    public static class NotTheDatabaseOfTheStorageException extends IllegalStateException {

        public NotTheDatabaseOfTheStorageException(int stored) {
            super(
                    "The database references none of the "
                            + stored
                            + " files of the storage, so it is not the database of this storage and"
                            + " none was deleted. Run the cleanup with the database whose rows wrote"
                            + " them.");
        }
    }

    /** More files without a row than a run may delete: none was deleted. */
    public static class TooManyUnreferencedFilesException extends IllegalStateException {

        public TooManyUnreferencedFilesException(int found, int maxDeletions) {
            super(
                    found
                            + " files have no row, more than the "
                            + maxDeletions
                            + " a run may delete, so none was deleted. Check that the database is"
                            + " the one of this storage, then raise --max-deletions.");
        }
    }
}
