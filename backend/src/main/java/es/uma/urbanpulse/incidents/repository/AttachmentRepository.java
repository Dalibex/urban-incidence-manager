package es.uma.urbanpulse.incidents.repository;

import es.uma.urbanpulse.incidents.entity.Attachment;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Limit;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

public interface AttachmentRepository extends JpaRepository<Attachment, UUID> {

    /** The photos of an incident, oldest first; the id breaks ties, so the order is stable. */
    List<Attachment> findByIncidentIdOrderByUploadedAtAscIdAsc(UUID incidentId);

    /** The photos of an incident that this user uploaded, in the same order (#284). */
    List<Attachment> findByIncidentIdAndUploaderIdOrderByUploadedAtAscIdAsc(
            UUID incidentId, UUID uploaderId);

    /**
     * The photos this user uploaded to any of these incidents, as {@code (incident id, attachment
     * id)} pairs: per incident, the oldest first with the id breaking ties, as in {@link
     * #findByIncidentIdAndUploaderIdOrderByUploadedAtAscIdAsc}. One query for a whole page (#279).
     */
    @Query(
            """
            select new es.uma.urbanpulse.incidents.repository.AttachmentRepository$OwnPhoto(
                a.incident.id, a.id)
            from Attachment a
            where a.incident.id in :incidentIds and a.uploader.id = :uploaderId
            order by a.uploadedAt asc, a.id asc
            """)
    List<OwnPhoto> findPhotosOfIncidentsUploadedBy(
            @Param("incidentIds") Collection<UUID> incidentIds,
            @Param("uploaderId") UUID uploaderId);

    record OwnPhoto(UUID incidentId, UUID attachmentId) {}

    /** The photo of an incident with this content, to recognise a retry (T13 of #67). */
    Optional<Attachment> findByIncidentIdAndContentHash(UUID incidentId, String contentHash);

    long countByIncidentId(UUID incidentId);

    /**
     * The photos of these types without a thumbnail whose id comes after {@code after}, by id, for
     * the one-off process of #423. Walking by id visits each photo once, even the ones it cannot
     * give a thumbnail to.
     */
    @Query(
            """
            select new es.uma.urbanpulse.incidents.repository.AttachmentRepository$PhotoWithoutThumbnail(
                a.id, a.storageKey)
            from Attachment a
            where a.thumbnailStorageKey is null and a.fileType in :fileTypes and a.id > :after
            order by a.id asc
            """)
    List<PhotoWithoutThumbnail> findPhotosWithoutThumbnail(
            @Param("fileTypes") Collection<String> fileTypes,
            @Param("after") UUID after,
            Limit limit);

    record PhotoWithoutThumbnail(UUID attachmentId, String storageKey) {}

    /**
     * Sets the thumbnail of a photo only if it still has none, so of two processes that generate it
     * at the same time only one key is kept (#423).
     *
     * @return 1 if it was set, 0 if the photo already had one or no longer exists
     */
    @Transactional
    @Modifying
    @Query(
            """
            update Attachment a set a.thumbnailStorageKey = :thumbnailKey
            where a.id = :attachmentId and a.thumbnailStorageKey is null
            """)
    int setThumbnailIfAbsent(
            @Param("attachmentId") UUID attachmentId, @Param("thumbnailKey") String thumbnailKey);
}
