import { useCallback } from 'react';

/**
 * Shows a downloaded file through an object URL that lives as long as the image: React runs the
 * cleanup of the ref when the image goes away or the file changes, and the URL is released.
 */
export function BlobImage({
  blob,
  alt,
  className,
}: {
  blob: Blob;
  alt: string;
  className?: string;
}) {
  const showBlob = useCallback(
    (image: HTMLImageElement | null) => {
      if (!image) {
        return;
      }
      const url = URL.createObjectURL(blob);
      image.src = url;
      return () => URL.revokeObjectURL(url);
    },
    [blob],
  );
  return <img ref={showBlob} className={className} alt={alt} />;
}
