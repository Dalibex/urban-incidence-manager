package es.uma.urbanpulse.incidents.repository;

import es.uma.urbanpulse.incidents.entity.Attachment;
import es.uma.urbanpulse.incidents.entity.Incident;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Limit;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

public interface AttachmentRepository extends JpaRepository<Attachment, Long> {

    /**
     * The photo with this public id, with its incident and its uploader, which the download checks
     * before answering, in one query.
     */
    @EntityGraph(attributePaths = {"incident", "uploader"})
    Optional<Attachment> findByPublicId(UUID publicId);

    /** The photos of an incident, oldest first; the id breaks ties, so the order is stable. */
    List<Attachment> findByIncidentIdOrderByUploadedAtAscIdAsc(Long incidentId);

    /**
     * The photos this user uploaded to the report that opened an incident, in the same order
     * (#284). They follow the report when a merge moves it to another incident (ADR-0029), so the
     * incident the report opened still finds them.
     */
    List<Attachment> findByReportOriginIncidentIdAndUploaderPublicIdOrderByUploadedAtAscIdAsc(
            Long originIncidentId, UUID uploaderPublicId);

    /**
     * The photos this user uploaded to the reports that opened any of these incidents, as {@code
     * (incident id, attachment public id)} pairs: per incident, the oldest first with the id
     * breaking ties, as in {@link
     * #findByReportOriginIncidentIdAndUploaderPublicIdOrderByUploadedAtAscIdAsc}. One query for a
     * whole page (#279).
     */
    @Query(
            """
            select new es.uma.urbanpulse.incidents.repository.AttachmentRepository$OwnPhoto(
                a.report.originIncident.id, a.publicId)
            from Attachment a
            where a.report.originIncident.id in :incidentIds and a.uploader.publicId = :uploaderId
            order by a.uploadedAt asc, a.id asc
            """)
    List<OwnPhoto> findPhotosOfIncidentsUploadedBy(
            @Param("incidentIds") Collection<Long> incidentIds,
            @Param("uploaderId") UUID uploaderId);

    record OwnPhoto(Long incidentId, UUID attachmentId) {}

    /** The photo of an incident with this content, to recognise a retry (T13 of #67). */
    Optional<Attachment> findByIncidentIdAndContentHash(Long incidentId, String contentHash);

    long countByIncidentId(Long incidentId);

    /** The photos of a report, oldest first, with the id breaking ties (ADR-0029). */
    List<Attachment> findByReportIdOrderByUploadedAtAscIdAsc(Long reportId);

    /**
     * The photos of these reports, as {@code (report id, attachment public id)} pairs: per report,
     * the oldest first with the id breaking ties, as in {@link
     * #findByReportIdOrderByUploadedAtAscIdAsc}. One query for a whole page of reports, for their
     * thumbnails (#339).
     */
    @Query(
            """
            select new es.uma.urbanpulse.incidents.repository.AttachmentRepository$ReportPhoto(
                a.report.id, a.publicId)
            from Attachment a
            where a.report.id in :reportIds
            order by a.uploadedAt asc, a.id asc
            """)
    List<ReportPhoto> findPhotosOfReports(@Param("reportIds") Collection<Long> reportIds);

    record ReportPhoto(Long reportId, UUID attachmentId) {}

    /**
     * Moves the citizens' photos of the reports of an incident to another one, with the reports, in
     * a merge (ADR-0029, "The merge", step 4). Staff photos stay with their incident.
     *
     * @return how many moved
     */
    @Modifying(flushAutomatically = true)
    @Query(
            """
            update Attachment a set a.incident = :to
            where a.report.id in (select r.id from Report r where r.incident = :from)
            """)
    int movePhotosOfReports(@Param("from") Incident from, @Param("to") Incident to);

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
            @Param("after") Long after,
            Limit limit);

    record PhotoWithoutThumbnail(Long attachmentId, String storageKey) {}

    /**
     * The files of the photos whose id comes after {@code after}, by id, for the one-off processes
     * that copy the files to another storage and clean the files no row references (ADR-0027).
     */
    @Query(
            """
            select new es.uma.urbanpulse.incidents.repository.AttachmentRepository$StoredPhoto(
                a.id, a.storageKey, a.thumbnailStorageKey, a.contentHash)
            from Attachment a
            where a.id > :after
            order by a.id asc
            """)
    List<StoredPhoto> findStoredPhotos(@Param("after") Long after, Limit limit);

    /**
     * The files of a photo.
     *
     * @param thumbnailStorageKey {@code null} when it has no thumbnail
     * @param contentHash the SHA-256 of the photo, not of its thumbnail
     */
    record StoredPhoto(
            Long attachmentId, String storageKey, String thumbnailStorageKey, String contentHash) {}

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
            @Param("attachmentId") Long attachmentId, @Param("thumbnailKey") String thumbnailKey);
}
