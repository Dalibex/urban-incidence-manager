import type { ReactNode } from 'react';

import { LogoMark } from '../layout/Logo';
import styles from './Page.module.css';

const PRODUCT_NAME = 'UrbanPulse';

interface SignInStepProps {
  /** The name of the step in the browser tab, as the shell writes it: *Sign in · UrbanPulse*. */
  title: string;
  heading: string;
  summary: ReactNode;
  children: ReactNode;
}

/**
 * The frame of each step of the sign-in, which stands outside the shell: the mark and the wordmark,
 * the title of the tab, the heading and what the step asks for.
 */
export function SignInStep({ title, heading, summary, children }: SignInStepProps) {
  return (
    <main className={styles.standalone}>
      <title>{`${title} · ${PRODUCT_NAME}`}</title>
      <section className={styles.step} aria-labelledby="page-title">
        {/* The mark is decorative; the word names the product. */}
        <p className={styles.brand}>
          <LogoMark tone="light" />
          <span className={styles.wordmark}>{PRODUCT_NAME}</span>
        </p>
        <h1 id="page-title" className={styles.title}>
          {heading}
        </h1>
        <p className={styles.summary}>{summary}</p>
        {children}
      </section>
    </main>
  );
}
