import { ROLES } from '@urbanpulse/domain';
import type { RouteObject } from 'react-router';

import { IncidentDetailPage } from '../incidents/IncidentDetailPage';
import { AppLayout } from '../layout/AppLayout';
import { LandingRedirect } from '../pages/LandingRedirect';
import { NotFoundPage } from '../pages/NotFoundPage';
import { SignInPage } from '../pages/SignInPage';
import { UseMobilePage } from '../pages/UseMobilePage';
import { INCIDENT_DETAIL_ROLES, PATHS } from './access';
import { RequireRole } from './RequireRole';
import type { GuardHandle, RouteHandle } from './route-title';
import { SECTIONS } from './sections';

export const routes: RouteObject[] = [
  { path: PATHS.signIn, element: <SignInPage /> },
  {
    element: <RequireRole roles={ROLES} />,
    children: [
      {
        element: <AppLayout />,
        children: [
          { index: true, element: <LandingRedirect /> },
          ...SECTIONS.map(({ path, label, roles, element }) => ({
            element: <RequireRole roles={roles} />,
            handle: { roles } satisfies GuardHandle,
            children: [{ path, element, handle: { title: label } satisfies RouteHandle }],
          })),
          // The detail of an incident opens from the inbox or the work queue, so it is not a section
          // of the navbar.
          {
            element: <RequireRole roles={INCIDENT_DETAIL_ROLES} />,
            handle: { roles: INCIDENT_DETAIL_ROLES } satisfies GuardHandle,
            children: [
              {
                path: PATHS.incident,
                element: <IncidentDetailPage />,
                handle: { title: 'Incident' } satisfies RouteHandle,
              },
            ],
          },
          {
            element: <RequireRole roles={['CITIZEN']} />,
            handle: { roles: ['CITIZEN'] } satisfies GuardHandle,
            children: [
              {
                path: PATHS.useMobile,
                element: <UseMobilePage />,
                handle: { title: 'Use the mobile app' } satisfies RouteHandle,
              },
            ],
          },
          {
            path: '*',
            element: <NotFoundPage />,
            handle: { title: 'Page not found' } satisfies RouteHandle,
          },
        ],
      },
    ],
  },
];
