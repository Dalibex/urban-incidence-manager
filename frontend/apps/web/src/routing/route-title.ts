import type { Role } from '@urbanpulse/domain';

import { routeAccess } from './access';

/** What a route of the signed-in area says about itself in its `handle`. */
export interface RouteHandle {
  /** The name of the screen, which opens the title of the browser tab. */
  title: string;
}

/** The `handle` of a route that only some roles may open, as `RequireRole` checks it. */
export interface GuardHandle {
  roles: readonly Role[];
}

/** The title of the page that `RequireRole` shows to a role that cannot open the screen. */
export const NO_ACCESS_TITLE = 'No access';

function isGuardHandle(handle: unknown): handle is GuardHandle {
  return typeof handle === 'object' && handle !== null && 'roles' in handle;
}

function isRouteHandle(handle: unknown): handle is RouteHandle {
  return (
    typeof handle === 'object' &&
    handle !== null &&
    'title' in handle &&
    typeof handle.title === 'string'
  );
}

/**
 * The title of the deepest matched route that has one; `undefined` while a redirect is under way.
 * When a guard of the matches refuses the role, `RequireRole` shows the No access page, so that is
 * the title.
 */
export function routeTitle(
  matches: readonly { handle: unknown }[],
  role: Role | null,
): string | undefined {
  const refused = matches.some(
    ({ handle }) => isGuardHandle(handle) && routeAccess(role, handle.roles) === 'forbidden',
  );
  if (refused) {
    return NO_ACCESS_TITLE;
  }
  for (const { handle } of [...matches].reverse()) {
    if (isRouteHandle(handle)) {
      return handle.title;
    }
  }
  return undefined;
}
