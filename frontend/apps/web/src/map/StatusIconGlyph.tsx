import type { IncidentStatus } from '@urbanpulse/domain';
import { iconSizes } from '@urbanpulse/ui';
import { createElement } from 'react';

import { ICON_STROKE_WIDTH } from './category-icons';
import { statusIconShapes } from './status-icons';

interface StatusIconGlyphProps {
  status: IncidentStatus;
  className?: string;
}

/**
 * The icon of a status inside the page, in the colour of the text around it. It is hidden from
 * screen readers: the name of the status always goes beside it in words (#384).
 */
export function StatusIconGlyph({ status, className }: StatusIconGlyphProps) {
  return (
    <svg
      className={className}
      aria-hidden="true"
      focusable="false"
      width={iconSizes.inline}
      height={iconSizes.inline}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={ICON_STROKE_WIDTH}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {statusIconShapes(status).map(([tag, attributes], index) =>
        createElement(tag, { key: index, ...attributes }),
      )}
    </svg>
  );
}
