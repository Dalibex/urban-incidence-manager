package es.uma.urbanpulse.incidents.service;

import es.uma.urbanpulse.incidents.repository.AttachmentRepository;
import es.uma.urbanpulse.shared.storage.StorageException;
import es.uma.urbanpulse.shared.storage.StorageService;
import es.uma.urbanpulse.shared.storage.StorageUnavailableException;
import es.uma.urbanpulse.shared.storage.StoredFile;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Set;
import java.util.function.Supplier;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.domain.Limit;
import org.springframework.stereotype.Service;

/**
 * Copies every file the database references, each photo and its thumbnail, from one storage to
 * another under the same key, so no row changes (ADR-0027, *One copy process for every move*). Run
 * by the one-off process {@code incidents.controller.EvidenceCopyCommand}: it moves the volume to
 * Cloudinary, and serves as the backup, the rollback and the later move to S3.
 *
 * <p>It lists the target once and skips every key it already has, so a second run, or a run after
 * one cut halfway, copies only what is left. Each copied photo is read back from the target and its
 * SHA-256 compared with its row. A file that cannot be copied (missing in the source, refused by
 * the target, or with another SHA-256) is named in the result and stays where it was; the copy goes
 * on with the rest, and the next run tries it again. A read, and a store the provider was
 * unavailable for, is tried once more, as ADR-0027 allows for this process.
 */
@Service
public class EvidenceCopy {

    static final int BATCH_SIZE = 100;

    private static final Logger log = LoggerFactory.getLogger(EvidenceCopy.class);

    /** Below every id the database generates: the walk starts after it. */
    private static final long BEFORE_EVERY_ID = 0;

    private final AttachmentRepository attachments;

    public EvidenceCopy(AttachmentRepository attachments) {
        this.attachments = attachments;
    }

    /** A file the copy could not move, named by the photo it belongs to and its key. */
    public record Problem(Long attachmentId, String file, String key, String reason) {

        @Override
        public String toString() {
            return file + " " + key + " of the attachment " + attachmentId + ": " + reason;
        }
    }

    /**
     * What a run did.
     *
     * @param copied files copied, and checked for a photo
     * @param alreadyThere files the target already had
     * @param missing files the database references that the source does not have
     * @param failed files the source could not read, the target refused, or whose copy does not
     *     have the SHA-256 of its row
     */
    public record Result(
            int copied, int alreadyThere, List<Problem> missing, List<Problem> failed) {

        public Result {
            missing = List.copyOf(missing);
            failed = List.copyOf(failed);
        }

        public boolean isComplete() {
            return missing.isEmpty() && failed.isEmpty();
        }
    }

    private enum Outcome {
        COPIED,
        ALREADY_THERE,
        MISSING,
        FAILED
    }

    public Result run(StorageService source, StorageService target) {
        var run = new Run(source, target);
        var after = BEFORE_EVERY_ID;
        while (true) {
            var batch = attachments.findStoredPhotos(after, Limit.of(BATCH_SIZE));
            for (var photo : batch) {
                run.copy(photo.attachmentId(), "photo", photo.storageKey(), photo.contentHash());
                if (photo.thumbnailStorageKey() != null) {
                    run.copy(photo.attachmentId(), "thumbnail", photo.thumbnailStorageKey(), null);
                }
            }
            if (batch.size() < BATCH_SIZE) {
                return run.result();
            }
            after = batch.getLast().attachmentId();
        }
    }

    /** One run: the keys the target had when it started, and the counts so far. */
    private static final class Run {

        private final StorageService source;
        private final StorageService target;
        private final Set<String> inTarget;
        private int copied;
        private int alreadyThere;
        private final List<Problem> missing = new ArrayList<>();
        private final List<Problem> failed = new ArrayList<>();

        Run(StorageService source, StorageService target) {
            this.source = source;
            this.target = target;
            this.inTarget =
                    onceMore(target::list).stream()
                            .map(StoredFile::key)
                            .collect(Collectors.toCollection(HashSet::new));
        }

        /**
         * @param expectedHash the SHA-256 of the row for a photo; {@code null} for a thumbnail,
         *     whose row has none
         */
        void copy(Long attachmentId, String file, String key, String expectedHash) {
            if (inTarget.contains(key)) {
                alreadyThere++;
                return;
            }
            byte[] content;
            try {
                content = onceMore(() -> source.get(key));
            } catch (StorageException e) {
                var problem = new Problem(attachmentId, file, key, e.getMessage());
                if (isMissingInSource(key)) {
                    missing.add(problem);
                } else {
                    failed.add(problem);
                }
                log.warn("Could not read the {} {} from the source", file, key, e);
                return;
            }
            if (expectedHash != null && !expectedHash.equals(sha256(content))) {
                failed.add(
                        new Problem(
                                attachmentId,
                                file,
                                key,
                                "the source does not have the SHA-256 of its row"));
                return;
            }
            try {
                store(key, content);
                if (expectedHash != null && !expectedHash.equals(sha256(target.get(key)))) {
                    failed.add(
                            new Problem(
                                    attachmentId,
                                    file,
                                    key,
                                    "the copy does not have the SHA-256 of its row"));
                    return;
                }
            } catch (StorageException e) {
                failed.add(new Problem(attachmentId, file, key, e.getMessage()));
                log.warn("Could not copy the {} {} to the target", file, key, e);
                return;
            }
            inTarget.add(key);
            copied++;
        }

        /**
         * Stores it, and once more if the provider was unavailable. The first try may have stored
         * it before failing, which the second one finds as content already there: that file is then
         * checked like any other copy.
         */
        private void store(String key, byte[] content) {
            try {
                target.put(key, content);
            } catch (StorageUnavailableException firstFailure) {
                if (target.exists(key)) {
                    return;
                }
                target.put(key, content);
            }
        }

        private boolean isMissingInSource(String key) {
            try {
                return !source.exists(key);
            } catch (StorageException e) {
                return false;
            }
        }

        Result result() {
            return new Result(copied, alreadyThere, missing, failed);
        }
    }

    private static <T> T onceMore(Supplier<T> read) {
        try {
            return read.get();
        } catch (StorageUnavailableException firstFailure) {
            return read.get();
        }
    }

    private static String sha256(byte[] content) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(content));
        } catch (NoSuchAlgorithmException e) {
            // Every Java platform must provide SHA-256 (MessageDigest specification).
            throw new IllegalStateException("SHA-256 is not available", e);
        }
    }
}
