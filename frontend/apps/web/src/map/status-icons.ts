import type { IncidentStatus } from '@urbanpulse/domain';
import { colors, statusIcon, type StatusIcon } from '@urbanpulse/ui';
// Lucide, the same licence as in `category-icons.ts`. Each export is the Lucide drawing of the
// Feather icon the shared `StatusIcon` names, which the mobile app draws from Feather itself.
import {
  Archive,
  CircleCheck,
  CircleX,
  GitMerge,
  Inbox,
  RotateCcw,
  ThumbsUp,
  UserCheck,
  Wrench,
  type IconNode,
} from 'lucide';

import { drawingSvg } from './category-icons';

/** The drawing of each status icon (#384); the name, shared with the mobile app, is the meaning. */
const DRAWINGS: Record<StatusIcon, IconNode> = {
  inbox: Inbox,
  'thumbs-up': ThumbsUp,
  'x-circle': CircleX,
  'user-check': UserCheck,
  tool: Wrench,
  'check-circle': CircleCheck,
  'rotate-ccw': RotateCcw,
  archive: Archive,
  'git-merge': GitMerge,
};

/** The shapes of the icon of a status, in a 24 × 24 box, for an inline SVG. */
export function statusIconShapes(status: IncidentStatus): IconNode {
  return DRAWINGS[statusIcon(status)];
}

/** The icon of a status as an image address, for the map, which takes images, not markup. */
export function statusIconDataUrl(status: IncidentStatus, color: string, size: number): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    drawingSvg(statusIconShapes(status), color, size),
  )}`;
}

/** The ring of a badge, in the box of 24 units its drawing uses. */
const BADGE_RING_WIDTH = 1.5;
/** Where the icon sits in the box of the badge: a margin on each side, so it fits in the disc. */
const BADGE_ICON_MARGIN = 4.5;
const BADGE_BOX = 24;

/**
 * The small mark at the edge of a marker of the map, as an image address (#384): a disc in the
 * colour of the page, with a thin ring, and the icon of the status in its colour. The disc keeps the
 * icon legible on any fill; the ring keeps the disc from vanishing on a light base map.
 */
export function statusBadgeDataUrl(status: IncidentStatus, color: string, size: number): string {
  const radius = BADGE_BOX / 2 - BADGE_RING_WIDTH / 2;
  const iconSize = BADGE_BOX - 2 * BADGE_ICON_MARGIN;
  // The icon is its own SVG, nested at its place, so it is drawn as everywhere else.
  const icon = drawingSvg(statusIconShapes(status), color, iconSize).replace(
    '<svg ',
    `<svg x="${BADGE_ICON_MARGIN}" y="${BADGE_ICON_MARGIN}" `,
  );
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"` +
    ` viewBox="0 0 ${BADGE_BOX} ${BADGE_BOX}"><circle cx="${BADGE_BOX / 2}" cy="${BADGE_BOX / 2}"` +
    ` r="${radius}" fill="${colors.background}" stroke="${colors.border}"` +
    ` stroke-width="${BADGE_RING_WIDTH}"/>${icon}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
