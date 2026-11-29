import type { EmptyStateProps } from '@urbanpulse/ui';

import { Button } from './Button';
import styles from './EmptyState.module.css';

/** What is missing and the next step: a quiet block, not an alert. */
export function EmptyState({ title, description, action }: EmptyStateProps) {
  return (
    <div className={styles.emptyState}>
      <p className={styles.title}>{title}</p>
      {description && <p className={styles.description}>{description}</p>}
      {action && <Button variant="secondary" label={action.label} onPress={action.onPress} />}
    </div>
  );
}
