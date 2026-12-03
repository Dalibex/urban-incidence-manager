import type { IncidentStatus } from '@urbanpulse/domain';

/**
 * The name of a status icon, in Feather's vocabulary: the mobile app draws Feather through
 * `@expo/vector-icons`, and the web draws the same shapes from Lucide, Feather's fork, so one name
 * means one drawing on both apps.
 */
export type StatusIcon =
  | 'inbox'
  | 'thumbs-up'
  | 'x-circle'
  | 'user-check'
  | 'tool'
  | 'check-circle'
  | 'rotate-ccw'
  | 'archive'
  | 'git-merge';

/**
 * One icon per status (#384), so a status is never told by its colour alone (WCAG 1.4.1), and the
 * badge and the map marker of an incident carry the same mark.
 */
const STATUS_ICON: Record<IncidentStatus, StatusIcon> = {
  REPORTED: 'inbox',
  VALIDATED: 'thumbs-up',
  REJECTED: 'x-circle',
  ASSIGNED: 'user-check',
  IN_PROGRESS: 'tool',
  RESOLVED: 'check-circle',
  REOPENED: 'rotate-ccw',
  CLOSED: 'archive',
  MERGED: 'git-merge',
};

/** Icon that marks an incident status beside its name and on the map, on web and mobile alike. */
export function statusIcon(status: IncidentStatus): StatusIcon {
  return STATUS_ICON[status];
}
