import type { components } from '@urbanpulse/api-client';
import { INCIDENT_STATUSES } from '@urbanpulse/domain';
import type { CSSProperties } from 'react';

import { StatusBadge } from '../components/StatusBadge';
import { GENERIC_ICON, iconKeyOf } from './category-icons';
import { CategoryIconGlyph } from './CategoryIconGlyph';
import { NOT_CLASSIFIED } from './dashboard-data';
import {
  HIGH_BORDER,
  MARKER_STROKE_WIDTH,
  PRIORITY_MARKS,
  PRIORITY_RANK,
} from './incident-features';
import styles from './Map.module.css';

type Category = components['schemas']['CategoryResponse'];

interface MapKeyProps {
  /** The categories, each with its icon; while they are not loaded, only the generic icon. */
  categories?: readonly Category[];
  open: boolean;
  onToggle: (open: boolean) => void;
}

/** The edge of a swatch, as the marker it stands for draws it: a white ring, or the dark one. */
function edge(width: number, color: string): CSSProperties {
  return { '--swatch-border': `${width}px solid ${color}` } as CSSProperties;
}

const STANDARD_EDGE = edge(MARKER_STROKE_WIDTH, 'var(--color-background)');

/**
 * What the map draws, in the bottom-left corner of the map (#177): the status is the color of a
 * marker and the small icon at its edge, the priority its size, the category the icon inside it
 * (#267), and a group shows how many incidents it holds and their highest priority. The list and
 * the panel say the same in words. Folded unless the user opened it, so it does not cover the map;
 * the attribution of the base map keeps the other corner (ADR-0016).
 */
export function MapKey({ categories, open, onToggle }: MapKeyProps) {
  return (
    <details
      className={styles.mapKey}
      open={open}
      onToggle={(event) => onToggle(event.currentTarget.open)}
    >
      {/* The summary is a visible name, so it needs no tooltip (see Tooltip). */}
      <summary>Map key</summary>
      <div className={styles.keyContent}>
        <p className={styles.legendTitle}>Status</p>
        <p className={styles.legendNote}>
          A marker shows its status by its colour and by the small icon at its edge.
        </p>
        <ul className={styles.legendItems}>
          {INCIDENT_STATUSES.map((status) => (
            <li key={status}>
              <StatusBadge status={status} />
            </li>
          ))}
        </ul>
        <p className={styles.legendTitle}>Size: priority</p>
        <ul className={styles.legendItems}>
          {PRIORITY_MARKS.map(({ rank, label, radius }) => (
            <li key={label}>
              <span
                className={styles.sizeSwatch}
                style={
                  {
                    '--swatch-size': `${radius * 2}px`,
                    ...(rank === PRIORITY_RANK.HIGH
                      ? edge(HIGH_BORDER.width, HIGH_BORDER.color)
                      : STANDARD_EDGE),
                  } as CSSProperties
                }
                aria-hidden="true"
              />
              {rank === PRIORITY_RANK.HIGH ? `${label}, with a dark border` : label}
            </li>
          ))}
        </ul>
        <p className={styles.legendTitle}>Icon: category</p>
        <ul className={styles.legendItems}>
          {categories?.map(({ id, name }) => (
            <li key={id}>
              <CategoryIconGlyph icon={iconKeyOf(id, categories)} className={styles.legendIcon} />
              {name}
            </li>
          ))}
          <li>
            <CategoryIconGlyph icon={GENERIC_ICON} className={styles.legendIcon} />
            {categories
              ? `${NOT_CLASSIFIED}, or a retired category`
              : `${NOT_CLASSIFIED}, or any category while they are not loaded`}
          </li>
        </ul>
        <p className={styles.legendTitle}>Groups</p>
        <ul className={styles.legendItems}>
          <li>
            <span className={styles.groupSwatch} style={STANDARD_EDGE} aria-hidden="true">
              8
            </span>
            The number of incidents, with their highest priority written beside it, or left out when
            there is no room; zoom in to read it and to see their categories
          </li>
        </ul>
      </div>
    </details>
  );
}
