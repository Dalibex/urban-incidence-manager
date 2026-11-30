import { STATUS_LABELS, statusColor, type StatusBadgeProps } from '@urbanpulse/ui';
import type { CSSProperties } from 'react';

import { StatusIconGlyph } from '../map/StatusIconGlyph';
import styles from './StatusBadge.module.css';

/**
 * The status by name, with its shared icon in its shared color as a mark: neither the color nor
 * the icon carries the meaning alone.
 */
export function StatusBadge({ status }: StatusBadgeProps) {
  return (
    <span
      className={styles.status}
      style={{ '--status-color': statusColor(status) } as CSSProperties}
    >
      <StatusIconGlyph status={status} className={styles.statusIcon} />
      {STATUS_LABELS[status]}
    </span>
  );
}
