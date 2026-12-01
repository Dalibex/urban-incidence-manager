import type { components } from '@urbanpulse/api-client';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';

import { Button } from '../components/Button';
import { BlobImage } from './BlobImage';
import { useAttachmentContent } from './incident-queries';
import styles from './PhotoViewer.module.css';

type Attachment = components['schemas']['AttachmentResponse'];

/** The text of the image of a photo, shared by its thumbnail and the enlarged view. */
export function photoAlt(position: number, total: number): string {
  return `Photo ${position} of ${total} from the report`;
}

interface PhotoViewerProps {
  attachments: readonly Attachment[];
  /** The photo on show; `null` while the viewer is closed. */
  index: number | null;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}

/**
 * The photos of the report enlarged, in a native `<dialog>` opened with `showModal()`: the browser
 * keeps the focus inside, makes the rest of the page inert and gives the focus back to the photo
 * that opened it. The parent owns `index`, so Escape and a click outside ask to close and the
 * parent closes it. The arrows go to the previous and the next photo, as the buttons do. The photo
 * is the one the gallery already downloaded, read from the same cache.
 */
export function PhotoViewer({ attachments, index, onIndexChange, onClose }: PhotoViewerProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const photoArea = useRef<HTMLDivElement>(null);
  const pressedOnBackdrop = useRef(false);
  const open = index !== null;
  // The last photo on show stays in the dialog while it fades out, instead of an empty box.
  const [shown, setShown] = useState(index);
  if (index !== null && index !== shown) {
    setShown(index);
  }
  const attachment = shown === null ? undefined : attachments[shown];

  // Unmounting while open closes it first, so the browser gives the focus back before React
  // detaches the node.
  useLayoutEffect(() => {
    const element = dialog.current;
    return () => {
      if (element?.open) {
        element.close();
      }
    };
  }, []);

  useEffect(() => {
    const element = dialog.current;
    if (!element) {
      return;
    }
    if (open && !element.open) {
      element.showModal();
      // The first control is *Previous*, which may be unavailable: start on *Close*.
      const buttons = actions.current?.querySelectorAll('button');
      buttons?.item(buttons.length - 1)?.focus();
    } else if (!open && element.open) {
      element.close();
    }
  }, [open]);

  function go(step: -1 | 1) {
    if (index !== null && index + step >= 0 && index + step < attachments.length) {
      // A button of the photo that goes away (*Try again*) would leave the focus on the page, and
      // the arrows would stop working: keep it in the dialog, on the title.
      if (photoArea.current?.contains(document.activeElement)) {
        title.current?.focus();
      }
      onIndexChange(index + step);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key === 'ArrowLeft') {
      go(-1);
    } else if (event.key === 'ArrowRight') {
      go(1);
    }
  }

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-label="Photos of the report"
      onKeyDown={handleKeyDown}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      // A modal `<dialog>` does not close on a click on its backdrop. The panel fills its box, so
      // a click whose target is the dialog itself is outside. The press has to start there too.
      onMouseDown={(event) => {
        // The second press of a double click on the button that opened it lands on the backdrop
        // of the new dialog: it is not a dismissal.
        pressedOnBackdrop.current = event.target === event.currentTarget && event.detail < 2;
      }}
      onClick={(event) => {
        if (pressedOnBackdrop.current && event.target === event.currentTarget) {
          onClose();
        }
        pressedOnBackdrop.current = false;
      }}
    >
      {shown !== null && attachment && (
        <div className={styles.panel}>
          {/* The position and the name are read again when the photo changes. */}
          <div aria-live="polite">
            <h2 ref={title} tabIndex={-1} className={styles.title}>
              Photo {shown + 1} of {attachments.length}
            </h2>
            <p className={styles.fileName}>{attachment.fileName}</p>
          </div>
          <div ref={photoArea}>
            <ViewerPhoto
              key={attachment.id}
              attachment={attachment}
              position={shown + 1}
              total={attachments.length}
              // *Try again* disappears when the photo arrives: stay in the dialog, on its title, so
              // the arrows keep working.
              onRecovered={() => title.current?.focus()}
            />
          </div>
          <div ref={actions} className={styles.actions}>
            {attachments.length > 1 && (
              <>
                <Button
                  variant="secondary"
                  label="Previous"
                  disabled={shown === 0}
                  onPress={() => go(-1)}
                />
                <Button
                  variant="secondary"
                  label="Next"
                  disabled={shown === attachments.length - 1}
                  onPress={() => go(1)}
                />
              </>
            )}
            <Button variant="primary" label="Close" onPress={onClose} />
          </div>
        </div>
      )}
    </dialog>
  );
}

function ViewerPhoto({
  attachment,
  position,
  total,
  onRecovered,
}: {
  attachment: Attachment;
  position: number;
  total: number;
  onRecovered: () => void;
}) {
  const content = useAttachmentContent(attachment.id);
  const retriedByUser = useRef(false);

  useEffect(() => {
    if (!retriedByUser.current || content.isFetching || content.isError) {
      return;
    }
    retriedByUser.current = false;
    onRecovered();
  }, [content.isFetching, content.isError, onRecovered]);

  if (content.isPending) {
    return (
      <div className={styles.state} role="status">
        <p>Loading the photo…</p>
      </div>
    );
  }
  if (content.isError) {
    return (
      <div className={styles.state} role="alert">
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
    );
  }
  return <BlobImage blob={content.data} alt={photoAlt(position, total)} className={styles.image} />;
}
