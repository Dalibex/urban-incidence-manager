import { useEffect, useRef, useState, type RefObject } from 'react';
import { NavigationType, Outlet, useLocation, useMatches, useNavigationType } from 'react-router';

import { routeTitle } from '../routing/route-title';
import { useSession } from '../session/SessionContext';
import styles from './AppLayout.module.css';
import { Navbar } from './Navbar';

// Whether the side panel is folded is a preference of this browser only.
const COLLAPSED_KEY = 'urbanpulse.side-panel-collapsed';
const PRODUCT_NAME = 'UrbanPulse';

/** Frame of every signed-in screen: the side panel on the left and the screen beside it. */
export function AppLayout() {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const content = useRef<HTMLElement>(null);
  const { user } = useSession();
  const title = routeTitle(useMatches(), user?.role ?? null);
  useFocusPageHeading(content);

  function toggle() {
    const next = !collapsed;
    setCollapsed(next);
    writeCollapsed(next);
  }

  return (
    <div className={styles.shell} data-collapsed={collapsed || undefined}>
      <title>{title ? `${title} · ${PRODUCT_NAME}` : PRODUCT_NAME}</title>
      <a
        className={styles.skip}
        href="#content"
        onClick={(event) => {
          event.preventDefault();
          focusPageStart(content.current);
        }}
      >
        Skip to content
      </a>
      <Navbar collapsed={collapsed} onToggle={toggle} />
      <main ref={content} id="content" className={styles.content}>
        <Outlet />
      </main>
    </div>
  );
}

/**
 * After a navigation to another screen the focus goes to its heading (or to the content when it has
 * none), so a screen reader says where the user is. A redirect counts as a navigation: entering at
 * `/`, or signing in, lands on the screen of the role, whose heading is the right place for the
 * focus once the sign-in form is gone. That includes the frame itself appearing because of a
 * navigation, as when the sign-in leads back to the screen that asked for it. Only a screen that the
 * browser loaded (`POP`), with no redirect, keeps the focus where it is, so the skip link stays the
 * first tab stop; and a change of the query string alone moves nothing, because the filters rewrite
 * it on every change.
 */
function useFocusPageHeading(content: RefObject<HTMLElement | null>) {
  const { pathname } = useLocation();
  const loaded = useNavigationType() === NavigationType.Pop;
  const shownPath = useRef<string | null>(loaded ? pathname : null);
  useEffect(() => {
    if (shownPath.current === pathname) {
      return;
    }
    shownPath.current = pathname;
    focusPageStart(content.current);
  }, [pathname, content]);
}

/**
 * Focuses the heading of the screen, focusable by script only, so it is never a tab stop. A screen
 * that has no heading yet gets the focus on the content itself, focusable only until it loses it: a
 * focusable `main` would take the focus of every click on its text, and the next Tab would start
 * again from its first control instead of from where the user clicked.
 */
function focusPageStart(content: HTMLElement | null) {
  if (!content) {
    return;
  }
  const heading = content.querySelector('h1');
  const target = heading ?? content;
  target.tabIndex = -1;
  if (!heading) {
    content.addEventListener('blur', () => content.removeAttribute('tabindex'), { once: true });
  }
  target.focus();
}

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === 'true';
  } catch {
    return false;
  }
}

function writeCollapsed(collapsed: boolean) {
  try {
    localStorage.setItem(COLLAPSED_KEY, String(collapsed));
  } catch {
    // Without storage the panel opens unfolded next time; nothing else depends on it.
  }
}
