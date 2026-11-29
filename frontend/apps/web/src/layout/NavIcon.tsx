import type { IconNode } from 'lucide';
import { createElement } from 'react';

import styles from './NavIcon.module.css';

/** Lucide draws in a 24 × 24 box with a stroke of 2. */
const STROKE_WIDTH = 2;

/**
 * An icon beside a name in the side panel, in the colour of the text. It is hidden from screen
 * readers: the name always goes beside it in words, even when the panel is folded.
 */
export function NavIcon({ icon }: { icon: IconNode }) {
  return (
    <svg
      className={styles.icon}
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={STROKE_WIDTH}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {icon.map(([tag, attributes], index) => createElement(tag, { key: index, ...attributes }))}
    </svg>
  );
}
