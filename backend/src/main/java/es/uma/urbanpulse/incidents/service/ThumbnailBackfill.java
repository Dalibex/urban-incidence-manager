package es.uma.urbanpulse.incidents.service;

import es.uma.urbanpulse.incidents.entity.EvidenceContent;
import es.uma.urbanpulse.incidents.repository.AttachmentRepository;
import es.uma.urbanpulse.incidents.repository.AttachmentRepository.PhotoWithoutThumbnail;
import es.uma.urbanpulse.shared.storage.StorageService;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.domain.Limit;
import org.springframework.stereotype.Service;

/**
 * Generates the thumbnails of the photos uploaded before #423, or whose thumbnail could not be
 * stored when they were uploaded. Run by the one-off process {@code
 * incidents.controller.ThumbnailBackfillCommand}.
 *
 * <p>It walks the photos without a thumbnail by id, a batch at a time, so a photo that cannot have
 * one is visited once per run, not forever. Running it again is safe: a photo that already has a
 * thumbnail is never visited. Each thumbnail is set only if the photo still has none, so two runs
 * at the same time keep one per photo, and the run that lost removes the file it stored.
 */
@Service
public class ThumbnailBackfill {

    static final int BATCH_SIZE = 100;

    private static final Logger log = LoggerFactory.getLogger(ThumbnailBackfill.class);

    /** Below every id the database generates: the walk starts after it. */
    private static final UUID BEFORE_EVERY_ID = new UUID(0, 0);

    private final AttachmentRepository attachments;
    private final StorageService storage;

    public ThumbnailBackfill(AttachmentRepository attachments, StorageService storage) {
        this.attachments = attachments;
        this.storage = storage;
    }

    /**
     * What a run did.
     *
     * @param generated photos that got a thumbnail
     * @param skipped photos that cannot have one (damaged, unsupported or over the pixel limit), or
     *     that another run gave one first
     * @param failed photos that could not be read or whose thumbnail could not be stored or set
     */
    public record Result(int generated, int skipped, int failed) {}

    public Result run() {
        int generated = 0;
        int skipped = 0;
        int failed = 0;
        var after = BEFORE_EVERY_ID;
        while (true) {
            var batch =
                    attachments.findPhotosWithoutThumbnail(
                            PhotoThumbnail.SOURCE_TYPES, after, Limit.of(BATCH_SIZE));
            for (var photo : batch) {
                switch (process(photo)) {
                    case GENERATED -> generated++;
                    case SKIPPED -> skipped++;
                    case FAILED -> failed++;
                }
            }
            if (batch.size() < BATCH_SIZE) {
                return new Result(generated, skipped, failed);
            }
            after = batch.getLast().attachmentId();
        }
    }

    private enum Outcome {
        GENERATED,
        SKIPPED,
        FAILED
    }

    private Outcome process(PhotoWithoutThumbnail photo) {
        String thumbnailKey;
        try {
            var thumbnail = PhotoThumbnail.of(EvidenceContent.of(storage.get(photo.storageKey())));
            if (thumbnail.isEmpty()) {
                return Outcome.SKIPPED;
            }
            thumbnailKey = storage.put(thumbnail.get().bytes());
        } catch (RuntimeException e) {
            log.warn("Could not generate the thumbnail of the photo {}", photo.attachmentId(), e);
            return Outcome.FAILED;
        }
        try {
            if (attachments.setThumbnailIfAbsent(photo.attachmentId(), thumbnailKey) == 1) {
                return Outcome.GENERATED;
            }
        } catch (RuntimeException e) {
            log.warn("Could not set the thumbnail of the photo {}", photo.attachmentId(), e);
            removeQuietly(thumbnailKey);
            return Outcome.FAILED;
        }
        // Another run set one first, or the photo is gone: the photo needs nothing more, so a file
        // that cannot be removed is only logged.
        removeQuietly(thumbnailKey);
        return Outcome.SKIPPED;
    }

    private void removeQuietly(String key) {
        try {
            storage.delete(key);
        } catch (RuntimeException e) {
            log.warn("Could not remove the unused thumbnail file {}", key, e);
        }
    }
}
