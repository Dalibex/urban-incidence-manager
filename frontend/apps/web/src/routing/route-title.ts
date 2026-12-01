/** What a route of the signed-in area says about itself in its `handle`. */
export interface RouteHandle {
  /** The name of the screen, which opens the title of the browser tab. */
  title: string;
}

function isRouteHandle(handle: unknown): handle is RouteHandle {
  return (
    typeof handle === 'object' &&
    handle !== null &&
    'title' in handle &&
    typeof handle.title === 'string'
  );
}

/** The title of the deepest matched route that has one; `undefined` while a redirect is under way. */
export function routeTitle(matches: readonly { handle: unknown }[]): string | undefined {
  for (const { handle } of [...matches].reverse()) {
    if (isRouteHandle(handle)) {
      return handle.title;
    }
  }
  return undefined;
}
