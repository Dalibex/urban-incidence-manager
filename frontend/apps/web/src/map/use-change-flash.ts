import { useState } from 'react';

/**
 * How many times a value has changed since the screen showed it, to flash it briefly when a
 * refresh brings a new one (#384). It is 0 on the first render and again whenever `resetKey`
 * changes, such as the filters of the map: a figure that is replaced by another list is not news.
 * A component restarts its highlight by using the count as its `key`; the new value is always in
 * the page, whether or not the highlight plays.
 */
export function useChangeFlash(value: number, resetKey: string): number {
  const [seen, setSeen] = useState({ value, resetKey, changes: 0 });
  if (seen.resetKey !== resetKey) {
    setSeen({ value, resetKey, changes: 0 });
    return 0;
  }
  if (seen.value !== value) {
    setSeen({ value, resetKey, changes: seen.changes + 1 });
    return seen.changes + 1;
  }
  return seen.changes;
}
