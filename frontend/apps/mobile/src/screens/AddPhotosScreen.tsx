import { type NavigationAction, usePreventRemove } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ApiFailure, LocalFile, SessionMark } from '@urbanpulse/api-client';
import { useQueryClient } from '@tanstack/react-query';
import {
  borderWidths,
  colors,
  controlSizes,
  durations,
  easings,
  fontSizes,
  radii,
  scales,
  spacing,
} from '@urbanpulse/ui';
import { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Image,
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { pickPhoto, type PhotoSource } from '../attachments/photo-picker';
import { canRetryByHand, RETRY_DELAYS_MS, withRetries } from '../attachments/upload-retry';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { parseCubicBezier } from '../components/cubic-bezier';
import { FormMessage } from '../components/FormMessage';
import { useReducedMotion } from '../components/useReducedMotion';
import { incidentKeys, useIncidentAttachments } from '../incidents/incident-queries';
import type { MyReportsStackParamList } from '../navigation/MyReportsStack';
import {
  PHOTO_LIMIT_REACHED,
  PHOTOS_NOT_ALLOWED,
  UNEXPECTED_ERROR,
  uploadPhotoMessage,
} from '../session/messages';
import { useSession } from '../session/SessionContext';
import { screenStyles } from './styles';

type Props = NativeStackScreenProps<MyReportsStackParamList, 'AddPhotos'>;

export const ADD_PHOTOS_INTRO =
  'Your report is saved. Photos are optional and help the city council see the problem. Each photo uploads as soon as you choose it.';
export const PREPARE_FAILED = 'The photo could not be prepared. Try again or choose another one.';
export const CAMERA_DENIED =
  'UrbanPulse cannot use the camera. Allow it in the device settings, or choose a photo from the gallery.';
export const PHOTO_WAITING = 'Waiting…';
export const PHOTO_UPLOADED = 'Uploaded';
export const PHOTO_UPLOADED_ANNOUNCEMENT = 'Photo uploaded.';
export const PHOTO_ALREADY_ADDED = 'Already added';
export const PHOTO_ALREADY_ADDED_ANNOUNCEMENT = 'This photo was already added.';
export const LEAVE_TITLE = 'Leave before the photos are uploaded?';
export const LEAVE_MESSAGE = 'The photos not uploaded yet may not be added to the report.';
export const LEAVE_CONFIRM = 'Leave';
export const LEAVE_CANCEL = 'Stay';

/** How many photos the report has, as the API lists them. */
export function photoCountMessage(count: number): string {
  if (count === 0) {
    return 'This report has no photos yet.';
  }
  return count === 1 ? 'This report has 1 photo.' : `This report has ${count} photos.`;
}

/** Why the report takes no more photos; the API never says its limit, so no number is shown. */
type ClosedReason = 'limit' | 'reviewed';

const CLOSED_MESSAGES: Record<ClosedReason, string> = {
  limit: PHOTO_LIMIT_REACHED,
  reviewed: PHOTOS_NOT_ALLOWED,
};

type TileStatus =
  | { kind: 'waiting' }
  | { kind: 'uploading'; fraction: number }
  | { kind: 'uploaded' }
  /** The API already had this photo, which another tile of this screen shows. */
  | { kind: 'duplicate' }
  /** `retryable` when the citizen may send the same file again by hand. */
  | { kind: 'failed'; message: string; retryable: boolean };

/** One chosen photo and how its upload goes, shown from the device's own copy. */
interface PhotoTile {
  key: string;
  photo: LocalFile;
  status: TileStatus;
}

interface QueuedPhoto {
  key: string;
  photo: LocalFile;
  /**
   * The session that held the phone when the citizen chose the photo or tapped *Try again*: if it
   * ends before the photo's turn, nothing is sent with the session of whoever signs in next (#259).
   */
  session: SessionMark;
}

/**
 * Which failures mean the report takes no more photos. Our app always sends a resized JPEG with a
 * generated name (`photo-picker.ts`), so the type and name branches of a `422` cannot come from
 * it: a `422` here is the photo limit of the report.
 */
function closedReasonOf(failure: ApiFailure): ClosedReason | null {
  if (failure.kind !== 'problem') {
    return null;
  }
  if (failure.status === 409 && failure.code === 'ATTACHMENT_NOT_ALLOWED') {
    return 'reviewed';
  }
  return failure.status === 422 ? 'limit' : null;
}

/**
 * Optional photos of a report the citizen already sent (RF05). The incident exists before the
 * first upload starts, so nothing here can lose the report: each photo uploads on its own as soon
 * as it is chosen, one at a time in the order chosen, and a failed one says so on its tile.
 * Leaving the screen while photos wait or upload asks first: the one being sent finishes, and
 * those still waiting are dropped, so no upload runs unseen.
 */
export function AddPhotosScreen({ navigation, route }: Props) {
  const { incidentId } = route.params;
  const { uploadAttachment, markSession } = useSession();
  const queryClient = useQueryClient();
  const attachments = useIncidentAttachments(incidentId);
  // Read here, long before a tile mounts, so a tile knows the answer when it enters.
  const reduceMotion = useReducedMotion();
  const [tiles, setTiles] = useState<readonly PhotoTile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [cameraDenied, setCameraDenied] = useState(false);
  const [closed, setClosed] = useState<ClosedReason | null>(null);
  // The navigation the citizen asked for, held back until they answer the question.
  const [leaveAction, setLeaveAction] = useState<NavigationAction | null>(null);
  // State updates are not immediate: a second tap in the same frame must not open a second picker.
  const pickingRef = useRef(false);
  const queueRef = useRef<QueuedPhoto[]>([]);
  const uploadingRef = useRef(false);
  // The key of the photo being sent, so a second tap on its *Try again* does not queue it again.
  const currentKeyRef = useRef<string | null>(null);
  // The attachments this screen has uploaded; an uploaded tile is never removed.
  const uploadedIdsRef = useRef(new Set<string>());
  // The report's photos as last listed, read by uploads that started in an earlier render.
  const knownAttachmentsRef = useRef(attachments.data);
  useEffect(() => {
    knownAttachmentsRef.current = attachments.data;
  }, [attachments.data]);
  const closedRef = useRef<ClosedReason | null>(null);
  const nextKeyRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  /** Updates the tiles while the screen is shown; an upload that outlives it changes nothing. */
  function updateTiles(change: (current: readonly PhotoTile[]) => readonly PhotoTile[]) {
    if (mountedRef.current) {
      setTiles(change);
    }
  }

  function setStatus(keys: readonly string[], status: TileStatus) {
    updateTiles((current) =>
      current.map((tile) => (keys.includes(tile.key) ? { ...tile, status } : tile)),
    );
  }

  function announce(message: string) {
    if (mountedRef.current) {
      AccessibilityInfo.announceForAccessibility(message);
    }
  }

  function enqueue(item: QueuedPhoto) {
    if (
      currentKeyRef.current === item.key ||
      queueRef.current.some((queued) => queued.key === item.key)
    ) {
      return;
    }
    const reason = closedRef.current;
    if (reason !== null) {
      setStatus([item.key], { kind: 'failed', message: CLOSED_MESSAGES[reason], retryable: false });
      return;
    }
    queueRef.current.push(item);
    setStatus([item.key], { kind: 'waiting' });
    void uploadQueued();
  }

  async function uploadQueued() {
    if (uploadingRef.current) {
      return;
    }
    uploadingRef.current = true;
    try {
      let next = queueRef.current.shift();
      while (next !== undefined) {
        currentKeyRef.current = next.key;
        await upload(next);
        currentKeyRef.current = null;
        next = queueRef.current.shift();
      }
    } finally {
      currentKeyRef.current = null;
      uploadingRef.current = false;
    }
  }

  async function upload({ key, photo, session }: QueuedPhoto) {
    // Every attempt carries the mark taken when the photo was chosen: the API client sends nothing
    // once that session has ended, whether in the queue or between attempts (#259).
    const onProgress = (fraction: number) => setStatus([key], { kind: 'uploading', fraction });
    let result;
    try {
      result = await withRetries(() => {
        // Each attempt sends the whole file again, so its progress starts from zero.
        onProgress(0);
        return uploadAttachment(incidentId, photo, onProgress, session);
      }, RETRY_DELAYS_MS);
    } catch (unexpected) {
      console.error('Photo upload failed', unexpected);
      setStatus([key], { kind: 'failed', message: UNEXPECTED_ERROR, retryable: false });
      announce(UNEXPECTED_ERROR);
      return;
    }

    if (result.ok) {
      const attachmentId = result.data.id;
      // A photo the API already had answers with the same attachment: its tile says so, and the
      // tiles keep their numbers.
      // A photo of an earlier visit is in the report's list, not in this screen's ids.
      const duplicate =
        uploadedIdsRef.current.has(attachmentId) ||
        (knownAttachmentsRef.current?.some((attachment) => attachment.id === attachmentId) ??
          false);
      uploadedIdsRef.current.add(attachmentId);
      setStatus([key], { kind: duplicate ? 'duplicate' : 'uploaded' });
      announce(duplicate ? PHOTO_ALREADY_ADDED_ANNOUNCEMENT : PHOTO_UPLOADED_ANNOUNCEMENT);
      // The photos of the detail and the thumbnail of the list, which this photo may now be.
      void queryClient.invalidateQueries({ queryKey: incidentKeys.all });
      return;
    }

    // Kept in the device log, for support, together with the incident it belongs to.
    console.warn('Photo upload failed', { incidentId, failure: result.failure });
    const reason = closedReasonOf(result.failure);
    if (reason !== null) {
      closeReport(key, reason);
      return;
    }
    const message = uploadPhotoMessage(result.failure);
    setStatus([key], { kind: 'failed', message, retryable: canRetryByHand(result.failure) });
    announce(message);
  }

  /** No more photos fit: this one and those still waiting stay as failed tiles with the reason. */
  function closeReport(key: string, reason: ClosedReason) {
    closedRef.current = reason;
    if (mountedRef.current) {
      setClosed(reason);
    }
    const waiting = queueRef.current.splice(0).map((item) => item.key);
    // The message above the footer announces the reason once, not once per tile.
    setStatus([key, ...waiting], {
      kind: 'failed',
      message: CLOSED_MESSAGES[reason],
      retryable: false,
    });
  }

  async function choose(source: PhotoSource) {
    if (pickingRef.current) {
      return;
    }
    pickingRef.current = true;
    setError(null);
    try {
      const outcome = await pickPhoto(source);
      if (!mountedRef.current) {
        return;
      }
      setCameraDenied(outcome.kind === 'denied');
      if (outcome.kind === 'photo') {
        const session = markSession();
        const key = `photo-${nextKeyRef.current++}`;
        setTiles((current) => [
          ...current,
          { key, photo: outcome.photo, status: { kind: 'waiting' } },
        ]);
        enqueue({ key, photo: outcome.photo, session });
      }
    } catch (unexpected) {
      console.error('Could not prepare the photo', unexpected);
      if (mountedRef.current) {
        setError(PREPARE_FAILED);
      }
    } finally {
      pickingRef.current = false;
    }
  }

  function retry(tile: PhotoTile) {
    enqueue({ key: tile.key, photo: tile.photo, session: markSession() });
  }

  function remove(key: string) {
    updateTiles((current) => current.filter((tile) => tile.key !== key));
  }

  const photoCount = attachments.data?.length;
  const hasPending = tiles.some(
    (tile) => tile.status.kind === 'waiting' || tile.status.kind === 'uploading',
  );
  usePreventRemove(hasPending, ({ data }) => setLeaveAction(data.action));

  function leave(action: NavigationAction) {
    setLeaveAction(null);
    // Dropped, never sent: only the photo already in flight finishes, with nobody to tell.
    queueRef.current.splice(0);
    navigation.dispatch(action);
  }

  return (
    <View style={screenStyles.flex}>
      <ScrollView style={screenStyles.flex} contentContainerStyle={screenStyles.form}>
        <Text style={screenStyles.body}>{ADD_PHOTOS_INTRO}</Text>

        {/* While the count loads or when it fails, it is left out: it never blocks a photo. */}
        {photoCount !== undefined && (
          <Text style={screenStyles.note}>{photoCountMessage(photoCount)}</Text>
        )}

        {cameraDenied && (
          <View style={styles.block}>
            <FormMessage tone="info" message={CAMERA_DENIED} />
            <Button
              label="Open settings"
              variant="secondary"
              onPress={() => void Linking.openSettings()}
            />
          </View>
        )}

        <FormMessage message={error} tone="error" />

        {tiles.length > 0 && (
          <View style={styles.block}>
            {tiles.map((tile, index) => (
              <PhotoTileView
                key={tile.key}
                tile={tile}
                position={index + 1}
                reduceMotion={reduceMotion}
                onRetry={() => retry(tile)}
                onRemove={() => remove(tile.key)}
              />
            ))}
          </View>
        )}
      </ScrollView>

      {/* Fixed at the bottom, where a thumb reaches it with one hand. */}
      <View style={styles.footer}>
        {closed === null ? (
          <>
            <Button label="Take a photo" onPress={() => void choose('camera')} />
            <Button
              label="Choose from gallery"
              variant="secondary"
              onPress={() => void choose('library')}
            />
          </>
        ) : (
          <FormMessage tone="info" message={CLOSED_MESSAGES[closed]} />
        )}
      </View>

      <ConfirmDialog
        open={leaveAction !== null}
        title={LEAVE_TITLE}
        message={LEAVE_MESSAGE}
        confirmLabel={LEAVE_CONFIRM}
        cancelLabel={LEAVE_CANCEL}
        destructive
        onConfirm={() => leaveAction !== null && leave(leaveAction)}
        onCancel={() => setLeaveAction(null)}
      />
    </View>
  );
}

interface PhotoTileViewProps {
  tile: PhotoTile;
  position: number;
  reduceMotion: boolean;
  onRetry: () => void;
  onRemove: () => void;
}

function PhotoTileView({ tile, position, reduceMotion, onRetry, onRemove }: PhotoTileViewProps) {
  const { opacity, scale } = useEnterMotion(reduceMotion);
  const { status } = tile;
  return (
    <Animated.View style={[styles.tile, { opacity, transform: [{ scale }] }]}>
      <Image
        source={{ uri: tile.photo.uri }}
        style={styles.thumbnail}
        resizeMode="cover"
        accessibilityLabel={`Chosen photo ${position}`}
      />
      <View style={styles.tileBody}>
        {/* No live region: it would read every step of the progress. The result is announced. */}
        <Text style={[styles.status, status.kind === 'failed' ? styles.failed : null]}>
          {statusText(status)}
        </Text>
        {status.kind === 'uploading' && (
          <UploadProgress fraction={status.fraction} position={position} />
        )}
        {status.kind === 'failed' &&
          (status.retryable ? (
            <Button label="Try again" variant="secondary" onPress={onRetry} />
          ) : (
            // The API refused the photo, or an unexpected error left it unknown whether it was
            // stored: removing the tile only clears it from this screen, and the photos of the
            // report still show what the API has.
            <Button label="Remove" variant="link" onPress={onRemove} />
          ))}
      </View>
    </Animated.View>
  );
}

function statusText(status: TileStatus): string {
  switch (status.kind) {
    case 'waiting':
      return PHOTO_WAITING;
    case 'uploading':
      return `Uploading… ${percentOf(status.fraction)}%`;
    case 'uploaded':
      return PHOTO_UPLOADED;
    case 'duplicate':
      return PHOTO_ALREADY_ADDED;
    case 'failed':
      return status.message;
  }
}

function percentOf(fraction: number): number {
  return Math.round(fraction * 100);
}

/** The fraction of the file sent, as reported by the upload itself; it is drawn, not animated. */
function UploadProgress({ fraction, position }: { fraction: number; position: number }) {
  const percent = percentOf(fraction);
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`Upload progress of chosen photo ${position}`}
      accessibilityValue={{ min: 0, max: 100, now: percent }}
      style={styles.track}
    >
      <View style={[styles.bar, { width: `${percent}%` }]} />
    </View>
  );
}

const ENTER_EASING = Easing.bezier(...parseCubicBezier(easings.out));
// Fully transparent is a state, not a design value: it has no token.
const HIDDEN = 0;
const SHOWN = 1;

/**
 * A new tile enters from `scales.enter` and transparent, never from nothing. It is a one-shot
 * entrance that follows no finger, so core `Animated` on the native driver is enough and DESIGN.md
 * asks for no Reanimated. With reduced motion the tile is simply there.
 */
function useEnterMotion(reduceMotion: boolean) {
  const [values] = useState(() => ({
    opacity: new Animated.Value(reduceMotion ? SHOWN : HIDDEN),
    scale: new Animated.Value(reduceMotion ? SHOWN : scales.enter),
  }));

  useEffect(() => {
    if (reduceMotion) {
      values.opacity.setValue(SHOWN);
      values.scale.setValue(SHOWN);
      return;
    }
    const options = { toValue: SHOWN, duration: durations.overlay, easing: ENTER_EASING };
    const enter = Animated.parallel([
      Animated.timing(values.opacity, { ...options, useNativeDriver: true }),
      Animated.timing(values.scale, { ...options, useNativeDriver: true }),
    ]);
    enter.start();
    return () => enter.stop();
  }, [reduceMotion, values]);

  return values;
}

const THUMBNAIL_SIZE = 2 * controlSizes.touch;

const styles = StyleSheet.create({
  block: {
    gap: spacing.sm,
  },
  footer: {
    gap: spacing.sm,
    padding: spacing.md,
    borderTopWidth: borderWidths.hairline,
    borderTopColor: colors.line,
    backgroundColor: colors.background,
  },
  tile: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  thumbnail: {
    width: THUMBNAIL_SIZE,
    height: THUMBNAIL_SIZE,
    borderRadius: radii.control,
    backgroundColor: colors.surface,
  },
  // Shrinks beside the thumbnail, so a long message wraps at the largest text size.
  tileBody: {
    flex: 1,
    gap: spacing.sm,
    alignItems: 'flex-start',
  },
  status: {
    color: colors.textMuted,
    fontSize: fontSizes.body,
  },
  failed: {
    color: colors.danger,
  },
  track: {
    alignSelf: 'stretch',
    height: spacing.sm,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  bar: {
    height: '100%',
    backgroundColor: colors.primary,
  },
});
