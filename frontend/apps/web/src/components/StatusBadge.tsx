import { STATUS_LABELS, statusColor, type StatusBadgeProps } from '@urbanpulse/ui';
import type { CSSProperties } from 'react';

import styles from './StatusBadge.module.css';

/** The status by name, with its shared color as a mark: the color never carries the meaning alone. */
export function StatusBadge({ status }: StatusBadgeProps) {
  return (
    <span
      className={styles.status}
      style={{ '--status-color': statusColor(status) } as CSSProperties}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}
