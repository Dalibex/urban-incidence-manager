import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

import styles from './Tooltip.module.css';

/** How long the pointer rests on the trigger before the tooltip opens. Focus opens it at once. */
export const TOOLTIP_HOVER_DELAY_MS = 400;

/**
 * After a tooltip closes, the next one opens at once and without animating for this long, so
 * moving along a row of icon buttons reads as one tooltip that follows the pointer.
 */
export const TOOLTIP_GRACE_MS = 300;

export type TooltipPosition = 'top' | 'bottom' | 'left' | 'right';

// Which tooltips are open, and when one closed last: shared by every tooltip of the page.
let openTooltips = 0;
let closedAt = Number.NEGATIVE_INFINITY;

function recentlyOpen(): boolean {
  return openTooltips > 0 || Date.now() - closedAt < TOOLTIP_GRACE_MS;
}

interface TooltipProps {
  /** What the tooltip says: short, a phrase at most. Anything longer belongs on the page. */
  text: string;
  /** The side of the trigger it opens on. */
  position?: TooltipPosition;
  /**
   * Set it when `text` is the accessible name of the trigger (an icon-only button with the same
   * `aria-label`): the tooltip then hides from assistive technology, since a description equal to
   * the name would be read twice. Otherwise the tooltip is the description of the trigger.
   */
  repeatsName?: boolean;
  /**
   * The trigger, drawn by the caller: one focusable element. It gets the props to spread on it,
   * which carry `aria-describedby` when the tooltip describes it.
   */
  children: (trigger: { 'aria-describedby': string | undefined }) => ReactNode;
}

/**
 * A short label for a control that has no room for it (WCAG 1.4.13): it opens when the pointer
 * rests on the trigger or when the keyboard focuses it (`:focus-visible`, not a click), and it
 * closes when the pointer or the focus leaves and on Escape, which only closes the tooltip. The
 * pointer can move onto the tooltip without closing it. It is a hint the user can afford to miss:
 * what a control needs to be understood goes in its own name, not here.
 *
 * It grows from the trigger, only for people who accept motion; when another tooltip was open a
 * moment ago it appears at once, with no delay and no movement. It sits beside the trigger with
 * plain CSS, so it needs the room next to it: do not put the trigger against a clipping edge on that
 * side.
 */
export function Tooltip({
  text,
  position = 'bottom',
  repeatsName = false,
  children,
}: TooltipProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  // Opened right after another one: no animation either (the CSS reads it from `data-instant`).
  const [instant, setInstant] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // How it was opened: only one the focus opened outlives the pointer leaving.
  const openedBy = useRef<'focus' | 'pointer'>('pointer');

  const show = (withDelay: boolean) => {
    clearTimeout(timer.current);
    const quick = recentlyOpen();
    if (withDelay && !quick) {
      timer.current = setTimeout(() => show(false), TOOLTIP_HOVER_DELAY_MS);
      return;
    }
    setInstant(quick);
    setOpen(true);
  };

  const hide = () => {
    clearTimeout(timer.current);
    setOpen(false);
  };

  // The shared record follows this tooltip being open, however it closes (or unmounts).
  useEffect(() => {
    if (!open) {
      return;
    }
    openTooltips += 1;
    return () => {
      openTooltips -= 1;
      closedAt = Date.now();
    };
  }, [open]);

  useEffect(() => () => clearTimeout(timer.current), []);

  // Escape closes it wherever the focus is: a tooltip opened by the pointer has no focus inside.
  // When the focus is inside, the handler on the wrapper runs first and stops the event.
  useEffect(() => {
    if (!open) {
      return;
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        hide();
      }
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [open]);

  return (
    <span
      className={styles.wrapper}
      onPointerEnter={(event) => {
        // A finger has no hover: touch opens nothing, and the control has its own name.
        if (event.pointerType !== 'touch') {
          if (!open) {
            openedBy.current = 'pointer';
          }
          show(true);
        }
      }}
      onPointerLeave={(event) => {
        // Opened by the keyboard, it stays while the trigger keeps the focus (WCAG 1.4.13).
        if (
          openedBy.current === 'pointer' ||
          !event.currentTarget.querySelector(':focus-visible')
        ) {
          hide();
        }
      }}
      onFocus={(event) => {
        if (event.target.matches(':focus-visible')) {
          openedBy.current = 'focus';
          show(false);
        }
      }}
      onBlur={hide}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          // Only the tooltip closes: a handler of a parent (a panel that closes on Escape) does not run.
          event.stopPropagation();
          hide();
        }
      }}
    >
      {children({ 'aria-describedby': repeatsName ? undefined : id })}
      {(open || !repeatsName) && (
        <span
          id={id}
          role="tooltip"
          aria-hidden={repeatsName || undefined}
          hidden={!open}
          className={`${styles.tooltip} ${styles[position]}`}
          data-instant={instant || undefined}
        >
          {text}
        </span>
      )}
    </span>
  );
}
