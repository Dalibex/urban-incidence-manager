import styles from './Logo.module.css';

interface LogoMarkProps {
  /** `dark` sits on the ink side panel; `light` on a white page. */
  tone: 'dark' | 'light';
}

/**
 * The mark of UrbanPulse: a report (the dot) and the ring of its pulse. A placeholder until the
 * team has a logo; never the identity of the Ayuntamiento. Decorative next to the wordmark, which
 * names it.
 */
export function LogoMark({ tone }: LogoMarkProps) {
  return (
    <svg
      className={`${styles.mark} ${styles[tone]}`}
      viewBox="0 0 28 28"
      aria-hidden="true"
      focusable="false"
    >
      <circle className={styles.ring} cx="14" cy="14" r="11.75" fill="none" strokeWidth="2.5" />
      <circle className={styles.dot} cx="14" cy="14" r="5" />
    </svg>
  );
}
