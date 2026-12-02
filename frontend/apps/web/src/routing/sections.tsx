import type { Role } from '@urbanpulse/domain';
// Lucide, as in `map/category-icons.ts`: each icon is plain drawing data.
import {
  ChartColumn,
  ClipboardCheck,
  Inbox,
  Map as MapIcon,
  ScrollText,
  Users,
  type IconNode,
} from 'lucide';
import type { ReactNode } from 'react';

import { AuditLogPage } from '../audit/AuditLogPage';
import { rememberedPath } from '../incidents/filters/remembered-filters';
import { InboxPage } from '../incidents/InboxPage';
import { WorkQueuePage } from '../incidents/WorkQueuePage';
import { MapPage } from '../map/MapPage';
import { ReportsPage } from '../reports/ReportsPage';
import type { SessionUser } from '../session/SessionContext';
import { UsersPage } from '../users/UsersPage';
import {
  INBOX_DEFAULT_PATH,
  INCIDENT_DETAIL_ROLES,
  mapDefaultPath,
  OPERATOR_ROLES,
  PATHS,
  WORK_QUEUE_DEFAULT_PATH,
} from './access';

/** A screen of the signed-in area. The navbar links to the sections the user's role can open. */
export interface Section {
  path: string;
  /**
   * Where the navbar link goes, when it opens the screen with some filters, which may depend on the
   * user; `path` otherwise.
   */
  link?: (user: SessionUser) => string;
  label: string;
  /** The drawing beside the label in the side panel. */
  icon: IconNode;
  roles: readonly Role[];
  element: ReactNode;
}

// Each stream replaces its placeholder and widens `roles` when the permission matrix
// (docs/security.md) lets more roles use the screen.
export const SECTIONS: readonly Section[] = [
  {
    path: PATHS.inbox,
    link: ({ id }) => rememberedPath(PATHS.inbox, 'inbox', id, INBOX_DEFAULT_PATH),
    label: 'Inbox',
    icon: Inbox,
    roles: OPERATOR_ROLES,
    element: <InboxPage />,
  },
  {
    path: PATHS.workQueue,
    link: ({ id }) => rememberedPath(PATHS.workQueue, 'workQueue', id, WORK_QUEUE_DEFAULT_PATH),
    label: 'Work queue',
    icon: ClipboardCheck,
    roles: ['TECHNICIAN'],
    element: <WorkQueuePage />,
  },
  {
    path: PATHS.map,
    link: ({ id, role }) => rememberedPath(PATHS.map, 'map', id, mapDefaultPath(role)),
    label: 'Map',
    icon: MapIcon,
    roles: INCIDENT_DETAIL_ROLES,
    element: <MapPage />,
  },
  {
    path: PATHS.users,
    label: 'Users',
    icon: Users,
    roles: ['ADMINISTRATOR'],
    element: <UsersPage />,
  },
  {
    path: PATHS.auditLog,
    label: 'Audit log',
    icon: ScrollText,
    roles: ['ADMINISTRATOR', 'AUDITOR'],
    element: <AuditLogPage />,
  },
  {
    path: PATHS.reports,
    label: 'Reports',
    icon: ChartColumn,
    roles: ['ANALYST', 'ADMINISTRATOR'],
    element: <ReportsPage />,
  },
];
