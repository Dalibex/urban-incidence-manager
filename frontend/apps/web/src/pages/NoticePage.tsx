import type { ReactNode } from 'react';

import styles from './Page.module.css';

interface NoticePageProps {
  heading: string;
  /** What happened, in plain words. */
  explanation: string;
  /** What the user can do next: a link or a button. */
  action: ReactNode;
}

/**
 * A screen of the shell that only explains where the user is and what to do next, such as *Page not
 * found*. The shell sets its title and moves the focus to its heading.
 */
export function NoticePage({ heading, explanation, action }: NoticePageProps) {
  return (
    <section className={styles.page} aria-labelledby="page-title">
      <h1 id="page-title" className={styles.title}>
        {heading}
      </h1>
      <p className={styles.summary}>{explanation}</p>
      {action}
    </section>
  );
}
