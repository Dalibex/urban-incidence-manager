import { readFileSync } from 'node:fs';

const MOVEMENT_PROPERTY = /^\s*(scale|transform|translate|rotate)\s*:/;
// A transition of a movement, on the line of `transition:` or on its own line in a list.
const MOVEMENT_TRANSITION =
  /^\s*transition\s*:.*\b(scale|transform|translate|rotate)\b|^\s*(scale|transform|translate|rotate)\s+[^:]*[,;]\s*$/;
const NO_PREFERENCE = /@media[^{]*\(prefers-reduced-motion:\s*no-preference\)/;

/**
 * The lines of a stylesheet that move something (`scale`, `transform`, `translate`, or a
 * `transition` of them) and sit outside a `prefers-reduced-motion: no-preference` block. Empty when
 * every movement is opt-in, which is what the design system asks for (`frontend/DESIGN.md`).
 */
export function movementOutsideNoPreference(css: string): string[] {
  const stylesheet = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const open: boolean[] = [];
  const offending: string[] = [];
  let pending = '';
  for (const line of stylesheet.split('\n')) {
    const isMovement = MOVEMENT_PROPERTY.test(line) || MOVEMENT_TRANSITION.test(line);
    if (isMovement && !open.includes(true)) {
      offending.push(line.trim());
    }
    for (const char of line) {
      if (char === '{') {
        open.push(NO_PREFERENCE.test(pending));
        pending = '';
      } else if (char === '}') {
        open.pop();
        pending = '';
      } else {
        pending += char;
      }
    }
    pending += ' ';
  }
  return offending;
}

/**
 * The source of a CSS module of this folder. Vitest turns an import of `*.module.css?raw` into a
 * class map, so the test reads the file.
 */
export function readStylesheet(fileName: string): string {
  return readFileSync(`${import.meta.dirname}/${fileName}`, 'utf8');
}
