import type { ConfirmDialogProps } from '@urbanpulse/ui';
import { useEffect, useRef } from 'react';
import { Alert } from 'react-native';

/**
 * A question before an action that is hard to undo, on the native alert. It renders nothing: the
 * alert opens when `open` becomes true. The alert stays until the user answers or dismisses it, so
 * a new one is not shown before that, even if `open` goes false and true again meanwhile.
 */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel = 'Cancel',
  destructive = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  // The alert outlives a render: it calls what the screen passed when it opened.
  const latest = useRef({ onConfirm, onCancel });
  // A system alert cannot be closed from code: it stays until the user answers or dismisses it.
  const showing = useRef(false);

  useEffect(() => {
    latest.current = { onConfirm, onCancel };
  });

  useEffect(() => {
    if (!open || showing.current) {
      return;
    }
    showing.current = true;
    // Android also dismisses by the back button or a tap outside: a button already answered.
    let answered = false;
    const answer = (callback: () => void) => () => {
      if (answered) {
        return;
      }
      answered = true;
      showing.current = false;
      callback();
    };
    Alert.alert(
      title,
      message,
      [
        { text: cancelLabel, style: 'cancel', onPress: answer(() => latest.current.onCancel()) },
        {
          text: confirmLabel,
          style: destructive ? 'destructive' : 'default',
          onPress: answer(() => latest.current.onConfirm()),
        },
      ],
      { cancelable: true, onDismiss: answer(() => latest.current.onCancel()) },
    );
    // Only the moment it opens counts: a new title while it is open does not show a second alert.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return null;
}
