import type { components } from '@urbanpulse/api-client';
import { useEffect, useRef, useState } from 'react';

import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { BlobImage } from './BlobImage';
import { useAttachmentContent, useIncidentAttachments } from './incident-queries';
import styles from './IncidentDetail.module.css';
import { LoadFailure } from '../components/LoadFailure';
import { photoAlt, PhotoViewer } from './PhotoViewer';
import { LoadingSkeleton, SkeletonLine } from '../components/LoadingSkeleton';

type Attachment = components['schemas']['AttachmentResponse'];

/** Tiles drawn while the list of photos loads: never a count the user reads. */
const SKELETON_TILES = 2;

/**
 * The photos of an incident, for the staff who may see them (#194). Each photo loads on its own, so
 * one that fails leaves the others on screen (#67, T18). A photo that loaded opens enlarged.
 */
export function PhotoGallery({ incidentId }: { incidentId: string }) {
  const attachments = useIncidentAttachments(incidentId);
  const [enlarged, setEnlarged] = useState<number | null>(null);
  return (
    <section className={styles.panel} aria-labelledby="photos-title">
      <h2 id="photos-title" className={styles.panelTitle}>
        Photos
      </h2>
      {attachments.isPending ? (
        <LoadingSkeleton what="the photos">
          <ul className={styles.gallery}>
            {Array.from({ length: SKELETON_TILES }, (_, tile) => (
              <li key={tile}>
                <div className={styles.photoSkeleton}>
                  <SkeletonLine height="100%" />
                </div>
                <SkeletonLine width="60%" />
              </li>
            ))}
          </ul>
        </LoadingSkeleton>
      ) : attachments.isError ? (
        <LoadFailure
          what="The photos"
          error={attachments.error}
          retrying={attachments.isFetching}
          onRetry={() => void attachments.refetch()}
        />
      ) : attachments.data.length === 0 ? (
        <EmptyState
          title="No photos were attached."
          description="The citizen did not add any photo to this report."
        />
      ) : (
        <>
          <ul className={styles.gallery}>
            {attachments.data.map((attachment, index) => (
              <li key={attachment.id}>
                <Photo
                  attachment={attachment}
                  position={index + 1}
                  total={attachments.data.length}
                  onEnlarge={() => setEnlarged(index)}
                />
              </li>
            ))}
          </ul>
          <PhotoViewer
            attachments={attachments.data}
            index={enlarged}
            onIndexChange={setEnlarged}
            onClose={() => setEnlarged(null)}
          />
        </>
      )}
    </section>
  );
}

interface PhotoProps {
  attachment: Attachment;
  /** The place of the photo among the photos of the report, from 1. */
  position: number;
  total: number;
  onEnlarge: () => void;
}

function Photo({ attachment, position, total, onEnlarge }: PhotoProps) {
  const content = useAttachmentContent(attachment.id);
  const enlarge = useRef<HTMLButtonElement>(null);
  const retriedByUser = useRef(false);

  // *Try again* disappears when the photo arrives: keep the keyboard on the photo.
  useEffect(() => {
    if (!retriedByUser.current || content.isFetching || content.isError) {
      return;
    }
    retriedByUser.current = false;
    enlarge.current?.focus();
  }, [content.isFetching, content.isError]);

  return (
    <figure className={styles.photo}>
      {content.isPending ? (
        <div className={styles.photoFrame} role="status">
          Loading the photo…
        </div>
      ) : content.isError ? (
        <div className={`${styles.photoFrame} ${styles.photoFailure}`} role="alert">
          <p>This photo could not be loaded.</p>
          <Button
            variant="secondary"
            label="Try again"
            loading={content.isFetching}
            loadingLabel="Trying again…"
            onPress={() => {
              retriedByUser.current = true;
              void content.refetch();
            }}
          />
        </div>
      ) : (
        <button
          ref={enlarge}
          type="button"
          className={styles.photoButton}
          aria-label={`Enlarge photo ${position} of ${total}`}
          onClick={onEnlarge}
        >
          <BlobImage
            blob={content.data}
            alt={photoAlt(position, total)}
            className={styles.photoFrame}
          />
        </button>
      )}
      <figcaption className={styles.muted}>{attachment.fileName}</figcaption>
    </figure>
  );
}
