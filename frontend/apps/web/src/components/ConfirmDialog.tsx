import type { ConfirmDialogProps } from '@urbanpulse/ui';
import { useEffect, useId, useLayoutEffect, useRef } from 'react';

import { Button } from './Button';
import styles from './ConfirmDialog.module.css';

/**
 * A native `<dialog>` opened with `showModal()`: the browser traps the focus, makes the rest of the
 * page inert and gives the focus back to what opened it. The parent owns `open`, so Escape and a
 * click outside ask to cancel and the parent closes it. The parent keeps it mounted and drives `open`: unmounting it while
 * open still closes it first, so the browser gives the focus back before React detaches the node.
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
  const titleId = useId();
  const messageId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const confirmed = useRef(false);
  const pressedOnBackdrop = useRef(false);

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
      confirmed.current = false;
      element.showModal();
      // Cancel comes first, the confirm button second: a destructive action starts on the safe one.
      const [cancel, confirmation] = actions.current?.querySelectorAll('button') ?? [];
      (destructive ? cancel : confirmation)?.focus();
    } else if (!open && element.open) {
      element.close();
    }
  }, [open, destructive]);

  function confirm() {
    // A double click lands before the parent closes the dialog.
    if (confirmed.current) {
      return;
    }
    confirmed.current = true;
    onConfirm();
  }

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby={titleId}
      aria-describedby={messageId}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      // A modal `<dialog>` does not close on a click on its backdrop. The panel fills its box, so
      // a click whose target is the dialog itself is outside. The press has to start there too: a
      // text selection that ends outside is not a dismissal.
      onMouseDown={(event) => {
        // The second press of a double click on the button that opened it lands on the backdrop
        // of the new dialog: it is not a dismissal.
        pressedOnBackdrop.current = event.target === event.currentTarget && event.detail < 2;
      }}
      onClick={(event) => {
        if (pressedOnBackdrop.current && event.target === event.currentTarget) {
          onCancel();
        }
        pressedOnBackdrop.current = false;
      }}
    >
      <div className={styles.panel}>
        <h2 id={titleId} className={styles.title}>
          {title}
        </h2>
        <p id={messageId} className={styles.message}>
          {message}
        </p>
        <div ref={actions} className={styles.actions}>
          <Button variant="secondary" label={cancelLabel} onPress={onCancel} />
          <Button
            variant={destructive ? 'destructive' : 'primary'}
            label={confirmLabel}
            onPress={confirm}
          />
        </div>
      </div>
    </dialog>
  );
}
