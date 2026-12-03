package es.uma.urbanpulse.incidents.service;

import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.identity.repository.UserRepository;
import es.uma.urbanpulse.incidents.dto.AttachmentResponse;
import es.uma.urbanpulse.incidents.entity.Attachment;
import es.uma.urbanpulse.incidents.entity.EvidenceContent;
import es.uma.urbanpulse.incidents.entity.ImageDimensions;
import es.uma.urbanpulse.incidents.entity.Incident;
import es.uma.urbanpulse.incidents.entity.IncidentStatus;
import es.uma.urbanpulse.incidents.entity.InvalidIncidentDataException;
import es.uma.urbanpulse.incidents.entity.Report;
import es.uma.urbanpulse.incidents.repository.AttachmentRepository;
import es.uma.urbanpulse.incidents.repository.IncidentRepository;
import es.uma.urbanpulse.incidents.repository.ReportRepository;
import es.uma.urbanpulse.shared.storage.EvidenceProperties;
import es.uma.urbanpulse.shared.storage.StorageRefusedContentException;
import es.uma.urbanpulse.shared.storage.StorageService;
import es.uma.urbanpulse.shared.text.Texts;
import es.uma.urbanpulse.shared.web.FileTooLargeException;
import jakarta.persistence.EntityManager;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
import org.springframework.security.authentication.InsufficientAuthenticationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * The photos of an incident (ADR-0027). Who may read or add them is who may see the incident
 * ({@link IncidentReadAccess}), so an incident the caller may not see, or a photo of one, is a
 * {@code 404}; a citizen may only add them while the incident is {@code REPORTED}, and only sees
 * the photos they uploaded themselves (#284). Each JPEG or PNG photo gets a small version for the
 * thumbnails ({@link PhotoThumbnail}, #423), which follows the same rules as its photo.
 */
@Service
public class EvidenceService {

    private static final Logger log = LoggerFactory.getLogger(EvidenceService.class);

    private final IncidentRepository incidents;
    private final AttachmentRepository attachments;
    private final ReportRepository reports;
    private final UserRepository users;
    private final StorageService storage;
    private final EvidenceProperties limits;
    private final DownloadBudget downloads;
    private final TransactionTemplate transactions;
    private final TransactionTemplate readOnlyTransactions;
    private final Clock clock;
    private final EntityManager entityManager;

    public EvidenceService(
            IncidentRepository incidents,
            AttachmentRepository attachments,
            ReportRepository reports,
            UserRepository users,
            StorageService storage,
            EvidenceProperties limits,
            PlatformTransactionManager transactionManager,
            Clock clock,
            EntityManager entityManager) {
        this.incidents = incidents;
        this.attachments = attachments;
        this.reports = reports;
        this.users = users;
        this.storage = storage;
        this.limits = limits;
        this.downloads =
                new DownloadBudget(limits.downloadsPerUser(), limits.downloadsOfEveryone(), clock);
        this.transactions = new TransactionTemplate(transactionManager);
        this.readOnlyTransactions = new TransactionTemplate(transactionManager);
        this.readOnlyTransactions.setReadOnly(true);
        this.clock = clock;
        this.entityManager = entityManager;
    }

    /** The result of an upload: a new photo, or the one a retry with the same content found. */
    public record Upload(AttachmentResponse attachment, boolean created) {}

    /** A photo to send to the client, with the type detected when it was uploaded. */
    public record Photo(String contentType, Resource content) {}

    /**
     * @throws IncidentNotFoundException if it does not exist or the caller may not see it
     */
    @Transactional(readOnly = true)
    public List<AttachmentResponse> list(UUID incidentId, UUID userId, Role role) {
        var incident = visibleIncident(incidentId, userId, role);
        var photos =
                role == Role.CITIZEN
                        // By the report that opened it, whose photos a merge moves (ADR-0029).
                        ? attachments
                                .findByReportOriginIncidentIdAndUploaderPublicIdOrderByUploadedAtAscIdAsc(
                                        incident.getId(), userId)
                        : attachments.findByIncidentIdOrderByUploadedAtAscIdAsc(incident.getId());
        return photos.stream().map(AttachmentResponse::of).toList();
    }

    /**
     * The photos of a citizen's own report (ADR-0029), oldest first. They follow the report when an
     * operator merges its incident into another one.
     *
     * @throws ReportNotFoundException if it does not exist or another citizen sent it
     */
    @Transactional(readOnly = true)
    public List<AttachmentResponse> listOfReport(UUID reportId, UUID citizenId) {
        var report = ownReport(reportId, citizenId);
        return attachments.findByReportIdOrderByUploadedAtAscIdAsc(report.getId()).stream()
                .map(AttachmentResponse::of)
                .toList();
    }

    /**
     * Adds a photo to a citizen's own report (ADR-0029), with the rules of {@link #upload}: the
     * citizen adds it only while the incident the report belongs to now is {@code REPORTED}, and it
     * counts against the limit of that incident.
     *
     * @throws ReportNotFoundException if it does not exist or another citizen sent it
     * @throws AttachmentNotAllowedException if the incident of the report is not {@code REPORTED}
     * @throws FileTooLargeException as {@link #upload}
     * @throws InvalidIncidentDataException as {@link #upload}
     */
    public Upload uploadToReport(UUID reportId, UUID citizenId, String fileName, byte[] bytes) {
        return upload(new ToReport(reportId, citizenId), citizenId, Role.CITIZEN, fileName, bytes);
    }

    /**
     * Checks the caller, the limits and the content, and looks for a retry with the same content,
     * which is answered without touching the storage. Then stores the file, outside any transaction
     * (AGENTS.md, section 6), and writes its row in a second one: if the storage fails, no row is
     * written.
     *
     * <p>Another upload or a status change may commit while the file is being stored, so the second
     * transaction locks the incident and repeats the checks before writing the row (#275). Of two
     * uploads at once, the second one waits for the first and then finds the same content, which it
     * answers as a retry, or no room left; if the incident left {@code REPORTED}, a citizen's
     * upload is refused. In every case the files it stored are removed.
     *
     * <p>The thumbnail is generated and stored with the photo, before the second transaction. A
     * thumbnail that cannot be generated or stored leaves the photo without one; it never fails the
     * upload (#423).
     *
     * @throws IncidentNotFoundException if it does not exist or the caller may not see it
     * @throws AttachmentNotAllowedException if a citizen adds it after {@code REPORTED}
     * @throws FileTooLargeException if it is over {@code EVIDENCE_MAX_FILE_SIZE}
     * @throws InvalidIncidentDataException if the file name holds U+0000, the content is not an
     *     accepted image or has more than 25 megapixels, the incident already has {@code
     *     EVIDENCE_MAX_FILES_PER_INCIDENT} photos, or the storage refuses the content itself
     */
    public Upload upload(UUID incidentId, UUID userId, Role role, String fileName, byte[] bytes) {
        return upload(new ToIncident(incidentId, userId, role), userId, role, fileName, bytes);
    }

    /**
     * Where a photo is added: an incident ({@code /incidents/{incidentId}/attachments}) or a
     * citizen's report ({@code /reports/{reportId}/attachments}, ADR-0029). Each one finds the
     * incident the photo goes to, as the caller may reach it, and the report it belongs to.
     */
    private interface Destination {
        /**
         * @throws IncidentNotFoundException if the caller may not see the incident
         * @throws ReportNotFoundException if the report is not the caller's
         */
        Incident incident();

        /** The same, with the incident row locked until the transaction ends (#275). */
        Incident lockedIncident();

        /** The citizen's report the photo belongs to; {@code null} for a photo of the staff. */
        Report report(Incident incident);
    }

    private final class ToIncident implements Destination {
        private final UUID incidentId;
        private final UUID userId;
        private final Role role;

        ToIncident(UUID incidentId, UUID userId, Role role) {
            this.incidentId = incidentId;
            this.userId = userId;
            this.role = role;
        }

        @Override
        public Incident incident() {
            return visibleIncident(incidentId, userId, role);
        }

        @Override
        public Incident lockedIncident() {
            return incidents
                    .findLockedByPublicId(incidentId)
                    .filter(locked -> isVisible(incidentId, userId, role))
                    .orElseThrow(() -> new IncidentNotFoundException(incidentId));
        }

        // A citizen sees only the incidents their reports opened (IncidentReadAccess).
        @Override
        public Report report(Incident incident) {
            return role == Role.CITIZEN
                    ? reports.findByOriginIncidentId(incident.getId()).orElse(null)
                    : null;
        }
    }

    private final class ToReport implements Destination {
        private final UUID reportId;
        private final UUID citizenId;

        ToReport(UUID reportId, UUID citizenId) {
            this.reportId = reportId;
            this.citizenId = citizenId;
        }

        @Override
        public Incident incident() {
            return ownReport(reportId, citizenId).getIncident();
        }

        @Override
        public Incident lockedIncident() {
            var report = ownReport(reportId, citizenId);
            var incidentId = report.getIncident().getId();
            while (true) {
                var locked =
                        incidents
                                .findLockedById(incidentId)
                                .orElseThrow(() -> new ReportNotFoundException(reportId));
                // Read again under the lock: a merge committed before it moved the report to
                // another incident, which is the one to lock and check (ADR-0029).
                var now =
                        reports.findIncidentIdById(report.getId())
                                .orElseThrow(() -> new ReportNotFoundException(reportId));
                if (now.equals(incidentId)) {
                    // The report already loaded this incident, so the lock may hand back that
                    // same instance with the status it read before the lock: read it again.
                    entityManager.refresh(locked);
                    return locked;
                }
                incidentId = now;
            }
        }

        @Override
        public Report report(Incident incident) {
            return ownReport(reportId, citizenId);
        }
    }

    private Report ownReport(UUID reportId, UUID citizenId) {
        return reports.findOwn(reportId, citizenId)
                .orElseThrow(() -> new ReportNotFoundException(reportId));
    }

    private Upload upload(
            Destination destination, UUID userId, Role role, String fileName, byte[] bytes) {
        var checked = inTransaction(() -> check(destination, userId, role, fileName, bytes));
        if (checked.existing() != null) {
            return new Upload(checked.existing(), false);
        }

        var content = checked.content();
        // Generated before any file is stored, so a failure while decoding leaves none behind.
        var thumbnail = PhotoThumbnail.of(content);
        var keys = new StoredKeys(storePhoto(content), store(thumbnail, content));
        Upload upload;
        try {
            upload =
                    inTransaction(() -> insert(destination, userId, role, fileName, content, keys));
        } catch (RuntimeException e) {
            discard(keys.photo(), e);
            discard(keys.thumbnail(), e);
            throw e;
        }
        if (!upload.created()) {
            removeUnusedFile(keys.photo());
            removeUnusedFile(keys.thumbnail());
        }
        return upload;
    }

    /** The keys of a stored photo and of its thumbnail, {@code null} when it has none. */
    private record StoredKeys(String photo, String thumbnail) {}

    /**
     * Stores the photo and returns its key. Content the provider refuses, such as an image whose
     * header could not be read here, is invalid data: the same photo would be refused again.
     */
    private String storePhoto(EvidenceContent content) {
        try {
            return storage.put(content.bytes());
        } catch (StorageRefusedContentException e) {
            log.warn("The storage refused the photo {}", content.sha256(), e);
            throw InvalidIncidentDataException.imageRefused();
        }
    }

    /**
     * Stores the thumbnail of a photo and returns its key, or {@code null} when the photo cannot
     * have one or the storage fails: the photo is then kept without it (#423).
     */
    private String store(Optional<PhotoThumbnail> thumbnail, EvidenceContent content) {
        if (thumbnail.isEmpty()) {
            return null;
        }
        try {
            return storage.put(thumbnail.get().bytes());
        } catch (RuntimeException e) {
            log.warn("Could not store the thumbnail of the photo {}", content.sha256(), e);
            return null;
        }
    }

    /**
     * Removes a file of an upload answered with the photo another upload stored. The answer is
     * already right, so a failure only leaves a file no row points to, which is logged.
     */
    private void removeUnusedFile(String key) {
        if (key == null) {
            return;
        }
        try {
            storage.delete(key);
        } catch (RuntimeException e) {
            log.warn("Could not remove the unused evidence file {}", key, e);
        }
    }

    /** What the checks found: the content to store, or the photo a retry already stored. */
    private record Checked(EvidenceContent content, AttachmentResponse existing) {}

    private Checked check(
            Destination destination, UUID userId, Role role, String fileName, byte[] bytes) {
        var incident = destination.incident();
        requireOpenTo(role, incident);
        if (bytes.length > limits.maxFileSize().toBytes()) {
            throw new FileTooLargeException();
        }
        if (Texts.hasNullCharacter(fileName)) {
            throw InvalidIncidentDataException.invalidFileName();
        }
        var content = EvidenceContent.of(bytes);
        // Before anything is stored, so no provider refuses it (ADR-0027). A header that cannot be
        // read is not refused here: the thumbnail and the provider deal with a damaged file, and a
        // provider that refuses it answers 422 too (storePhoto).
        if (ImageDimensions.of(content.contentType(), bytes)
                .filter(ImageDimensions::isOverPixelLimit)
                .isPresent()) {
            throw InvalidIncidentDataException.tooManyPixels();
        }
        var existing = existing(incident.getId(), content.sha256());
        if (existing != null) {
            return new Checked(content, existing);
        }
        requireRoomIn(incident.getId());
        if (!users.existsByPublicId(userId)) {
            throw new InsufficientAuthenticationException("The user does not exist");
        }
        return new Checked(content, null);
    }

    /** Writes the row of a stored file, after locking the incident and repeating the checks. */
    private Upload insert(
            Destination destination,
            UUID userId,
            Role role,
            String fileName,
            EvidenceContent content,
            StoredKeys keys) {
        var incident = destination.lockedIncident();
        requireOpenTo(role, incident);
        var existing = existing(incident.getId(), content.sha256());
        if (existing != null) {
            return new Upload(existing, false);
        }
        requireRoomIn(incident.getId());

        var attachment = new Attachment();
        attachment.setIncident(incident);
        attachment.setReport(destination.report(incident));
        attachment.setUploader(
                users.findByPublicId(userId)
                        .orElseThrow(
                                () ->
                                        new InsufficientAuthenticationException(
                                                "The user does not exist")));
        attachment.setFileName(fileName);
        attachment.setFileType(content.contentType());
        attachment.setFileSize(content.size());
        attachment.setContentHash(content.sha256());
        attachment.setStorageKey(keys.photo());
        attachment.setThumbnailStorageKey(keys.thumbnail());
        attachment.setUploadedAt(OffsetDateTime.now(clock));
        return new Upload(AttachmentResponse.of(attachments.saveAndFlush(attachment)), true);
    }

    /** A citizen may only add photos while the incident is {@code REPORTED}. */
    private static void requireOpenTo(Role role, Incident incident) {
        if (role == Role.CITIZEN && incident.getStatus() != IncidentStatus.REPORTED) {
            throw new AttachmentNotAllowedException();
        }
    }

    private void requireRoomIn(Long incidentId) {
        if (attachments.countByIncidentId(incidentId) >= limits.maxFilesPerIncident()) {
            throw InvalidIncidentDataException.tooManyFiles(limits.maxFilesPerIncident());
        }
    }

    /** The photo of the incident with this content, or {@code null}. */
    private AttachmentResponse existing(Long incidentId, String contentHash) {
        return attachments
                .findByIncidentIdAndContentHash(incidentId, contentHash)
                .map(AttachmentResponse::of)
                .orElse(null);
    }

    /** Removes a stored file whose row was not written; a failure to do so is kept in {@code e}. */
    private void discard(String key, RuntimeException e) {
        if (key == null) {
            return;
        }
        try {
            storage.delete(key);
        } catch (RuntimeException deleteFailure) {
            e.addSuppressed(deleteFailure);
        }
    }

    private <T> T inTransaction(Supplier<T> work) {
        return transactions.execute(status -> work.get());
    }

    /**
     * The permission is checked in a short read-only transaction; the file is read from the storage
     * after it, so no connection is held while the provider answers (ADR-0027, *Access*). Its bytes
     * count against the download limits ({@code downloads-per-user}, {@code
     * downloads-of-everyone}).
     *
     * @throws AttachmentNotFoundException if it does not exist, the caller may not see its
     *     incident, or the caller is a citizen who did not upload it
     * @throws DownloadLimitReachedException if the user, or every user together, downloaded the
     *     bytes of their limit
     */
    public Photo content(UUID attachmentId, UUID userId, Role role) {
        var file =
                inReadOnlyTransaction(
                        () -> {
                            var attachment = readable(attachmentId, userId, role);
                            return new StoredPhoto(
                                    attachment.getFileType(), attachment.getStorageKey());
                        });
        return read(file, userId);
    }

    /**
     * The small version of a photo (#423), with the same rules as {@link #content}. A photo without
     * one (a WebP, one over the pixel limit, one not processed yet) answers the photo itself, so
     * the client always gets an image.
     *
     * @throws AttachmentNotFoundException as {@link #content}
     * @throws DownloadLimitReachedException as {@link #content}
     */
    public Photo thumbnail(UUID attachmentId, UUID userId, Role role) {
        var file =
                inReadOnlyTransaction(
                        () -> {
                            var attachment = readable(attachmentId, userId, role);
                            return attachment.getThumbnailStorageKey() == null
                                    ? new StoredPhoto(
                                            attachment.getFileType(), attachment.getStorageKey())
                                    : new StoredPhoto(
                                            PhotoThumbnail.CONTENT_TYPE,
                                            attachment.getThumbnailStorageKey());
                        });
        return read(file, userId);
    }

    /** What the permission check found: the file to read and its type. */
    private record StoredPhoto(String contentType, String storageKey) {}

    /** Reads the file outside any transaction, within the download limit of the user. */
    private Photo read(StoredPhoto file, UUID userId) {
        downloads.requireRoomFor(userId);
        var bytes = storage.get(file.storageKey());
        downloads.charge(userId, bytes.length);
        return new Photo(file.contentType(), new ByteArrayResource(bytes));
    }

    private <T> T inReadOnlyTransaction(Supplier<T> work) {
        return readOnlyTransactions.execute(status -> work.get());
    }

    /**
     * @throws AttachmentNotFoundException if it does not exist, the caller may not see its
     *     incident, or the caller is a citizen who did not upload it
     */
    private Attachment readable(UUID attachmentId, UUID userId, Role role) {
        // A citizen reads the photos they uploaded, also once a merge moved them with their report
        // to an incident they do not see (ADR-0029); staff, those of the incidents they see.
        return attachments
                .findByPublicId(attachmentId)
                .filter(
                        found ->
                                role == Role.CITIZEN
                                        ? isUploadedBy(found, userId)
                                        : isVisible(
                                                found.getIncident().getPublicId(), userId, role))
                .orElseThrow(() -> new AttachmentNotFoundException(attachmentId));
    }

    private Incident visibleIncident(UUID incidentId, UUID userId, Role role) {
        return incidents
                .findOne(
                        IncidentReadAccess.visibleTo(userId, role)
                                .and(IncidentReadAccess.withId(incidentId)))
                .orElseThrow(() -> new IncidentNotFoundException(incidentId));
    }

    private static boolean isUploadedBy(Attachment attachment, UUID userId) {
        return attachment.getUploader().getPublicId().equals(userId);
    }

    private boolean isVisible(UUID incidentId, UUID userId, Role role) {
        return incidents.exists(
                IncidentReadAccess.visibleTo(userId, role)
                        .and(IncidentReadAccess.withId(incidentId)));
    }
}
