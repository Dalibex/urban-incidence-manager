import { useEffect, useRef, type FocusEvent } from 'react';

/**
 * Keeps the focus of a keyboard user in the results of a staff list (#382) when what had it goes
 * away: *Try again* once the list loads, or *Next page* when that page fails or comes back empty.
 * Spread the props on the box of the results: `<div {...useResultsFocus()}>`. The box takes the
 * focus only when the element focused inside it left the page and the focus fell to the body, not
 * when the user moved it elsewhere, and a screen that moves it on purpose has done so already.
 */
export function useResultsFocus() {
  const box = useRef<HTMLDivElement>(null);
  const lastFocused = useRef<Element | null>(null);

  // After every render: the results switch between the table, an empty state and a failure. It acts
  // once, in the render that removed the element; focus the user moved away later is left alone.
  useEffect(() => {
    const focused = lastFocused.current;
    if (focused === null || focused.isConnected) {
      return;
    }
    lastFocused.current = null;
    if (document.activeElement === document.body) {
      box.current?.focus();
    }
  });

  return {
    ref: box,
    tabIndex: -1,
    onFocus: (event: FocusEvent) => {
      lastFocused.current = event.target;
    },
  };
}
