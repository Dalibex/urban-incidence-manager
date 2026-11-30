/** The media query of a person who asks for less motion (WCAG 2.3.3). */
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

/** Whether the system asks for less motion. A browser without `matchMedia` asks for nothing. */
export function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION).matches;
}

/**
 * The options that make a camera move of the map (`easeTo`, `flyTo`, `zoomIn`) instant when the
 * system asks for less motion: the map ends where it would have, only without the travel. MapLibre
 * animates on a canvas, which the CSS rules of the design system (DESIGN.md) cannot reach.
 */
export function cameraMotion(): { duration?: 0 } {
  return prefersReducedMotion() ? { duration: 0 } : {};
}
