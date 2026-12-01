/** The four control points of a cubic Bézier curve: x1, y1, x2, y2. */
export type BezierPoints = readonly [number, number, number, number];

const CUBIC_BEZIER = /^cubic-bezier\(([^)]*)\)$/;

/**
 * The control points of an easing token, which is written for CSS (`cubic-bezier(x1, y1, x2, y2)`),
 * so that `Easing.bezier` of React Native draws the same curve as the web. A token in any other
 * form is a mistake in the tokens, not a state of the app, so it throws.
 */
export function parseCubicBezier(easing: string): BezierPoints {
  const match = CUBIC_BEZIER.exec(easing.trim());
  // `Number('')` is 0, so an empty point is refused before it is read as one.
  const numbers =
    match?.[1]?.split(',').map((part) => (part.trim() === '' ? Number.NaN : Number(part))) ?? [];
  if (numbers.length !== 4 || numbers.some((value) => !Number.isFinite(value))) {
    throw new Error(`Not a cubic-bezier easing: ${easing}`);
  }
  const [x1, y1, x2, y2] = numbers as [number, number, number, number];
  return [x1, y1, x2, y2];
}
