import type { MouseEvent } from 'react';

/**
 * Marks the element a click on its row follows: the title link of an incident, the name button of
 * a user. Spread it on that element: `<Link {...ROW_PRIMARY}>`.
 */
export const ROW_PRIMARY = { 'data-row-primary': true } as const;

/** What a click inside a row leaves to the element it landed on. */
const INTERACTIVE = 'a, button, input, select, textarea, label, summary, [tabindex]';

/**
 * A click anywhere on a row clicks its {@link ROW_PRIMARY} element, so the mouse opens what the
 * keyboard opens, with the same router state. The element stays the way in for the keyboard and
 * screen readers. A click with a modifier key or another button (open in a new tab, the context
 * menu), on another control of the row, or that ends a text selection is left alone.
 */
export function followRowPrimary(event: MouseEvent<HTMLElement>): void {
  const { target, currentTarget } = event;
  const modified =
    event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
  if (modified || !(target instanceof Element)) {
    return;
  }
  const control = target.closest(INTERACTIVE);
  if (control !== null && currentTarget.contains(control)) {
    return;
  }
  if (window.getSelection()?.toString()) {
    return;
  }
  currentTarget.querySelector<HTMLElement>('[data-row-primary]')?.click();
}
