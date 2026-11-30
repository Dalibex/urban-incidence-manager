import { LogOut, PanelLeftClose, PanelLeftOpen } from 'lucide';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link, matchPath, useLocation } from 'react-router';

import { rememberedVersion, subscribeToRemembered } from '../incidents/filters/remembered-filters';
import { detailBack, PATHS, type DetailOrigin } from '../routing/access';
import { SECTIONS, type Section } from '../routing/sections';
import { useSession, type SessionUser } from '../session/SessionContext';
import styles from './AppLayout.module.css';
import { LogoMark } from './Logo';
import { NavIcon } from './NavIcon';
import { ROLE_LABELS } from './role-labels';

interface NavbarProps {
  collapsed: boolean;
  onToggle: () => void;
}

/** The section of each screen that opens the detail of an incident. */
const DETAIL_ORIGIN_PATHS: Record<DetailOrigin, string> = {
  inbox: PATHS.inbox,
  workQueue: PATHS.workQueue,
  map: PATHS.map,
};

/** What shows its name as a tooltip when the panel is folded. */
const TOOLTIP_OWNER = 'a, button, [data-tooltip-owner]';

/**
 * The side panel of every signed-in screen: the brand, the sections of the role, the user and
 * *Sign out*. Folded, it keeps only the icons, so the screen gets the width back; every link and
 * button keeps its name for screen readers and as a tooltip, which Escape closes.
 */
export function Navbar({ collapsed, onToggle }: NavbarProps) {
  const { user, signOut } = useSession();
  const location = useLocation();
  // A screen remembers its filters after it renders, so the links read them again when it has.
  useSyncExternalStore(subscribeToRemembered, rememberedVersion);
  const panel = useRef<HTMLElement>(null);
  // The control under the pointer. With the one that has the focus, its tooltip may show, so they
  // are the ones placed again when the panel folds or scrolls.
  const hoveredOwner = useRef<Element | null>(null);
  const [tooltipsDismissed, setTooltipsDismissed] = useState(false);

  // Folding moves every control, and the one just pressed already shows its tooltip by hover or by
  // focus: place it before the browser paints.
  useLayoutEffect(() => {
    if (collapsed) {
      placeShownTooltips(panel.current, hoveredOwner.current);
    }
  }, [collapsed]);

  useEffect(() => {
    if (!collapsed) {
      return;
    }
    // WCAG 1.4.13: Escape closes a tooltip without moving the pointer or the focus.
    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape' && panel.current?.matches(':hover, :focus-within')) {
        setTooltipsDismissed(true);
      }
    }
    document.addEventListener('keydown', dismissOnEscape);
    return () => document.removeEventListener('keydown', dismissOnEscape);
  }, [collapsed]);

  if (!user) {
    return null;
  }

  const sections = SECTIONS.filter((section) => section.roles.includes(user.role));
  // The detail of an incident is not a section: the one it was opened from is current, the same one
  // its *Back to…* link leads to, or the list of the role when nothing says where it came from.
  const detailOrigin = matchPath(PATHS.incident, location.pathname)
    ? DETAIL_ORIGIN_PATHS[detailBack(location.state, user).to]
    : undefined;

  return (
    <header
      ref={panel}
      className={styles.sidebar}
      data-tooltips-dismissed={(collapsed && tooltipsDismissed) || undefined}
      // The tooltips come back when the focus or the pointer reaches another control.
      // A fixed tooltip ignores the scroll of the panel, so it is placed from where its control is
      // now. Open or folded alike: the panel may fold under the pointer or the focus.
      onFocus={(event) => {
        setTooltipsDismissed(false);
        writeTooltipTop(ownerOf(event.target));
      }}
      onPointerOver={(event) => {
        const owner = ownerOf(event.target);
        if (owner !== ownerOf(event.relatedTarget)) {
          setTooltipsDismissed(false);
          hoveredOwner.current = owner;
          writeTooltipTop(owner);
        }
      }}
      onPointerLeave={() => {
        hoveredOwner.current = null;
      }}
      onScroll={() => placeShownTooltips(panel.current, hoveredOwner.current)}
    >
      <div className={styles.brand}>
        <LogoMark tone="dark" />
        <span className={styles.wordmark}>UrbanPulse</span>
      </div>
      {sections.length > 0 && (
        <nav aria-label="Main">
          <ul className={styles.links}>
            {sections.map((section) => (
              <li key={section.path}>
                <Link
                  to={linkOf(section, user)}
                  className={styles.link}
                  aria-current={currentOf(section, location.pathname, detailOrigin)}
                >
                  <NavIcon icon={section.icon} />
                  <span className={styles.label}>{section.label}</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <div className={styles.account}>
        <span className={styles.user} data-tooltip-owner>
          <span className={styles.initials} aria-hidden="true">
            {initialsOf(user.name)}
          </span>
          <span className={styles.label}>
            <span className={styles.userName}>{user.name}</span>
            <span className={styles.userRole}>{ROLE_LABELS[user.role]}</span>
          </span>
        </span>
        <button type="button" className={styles.signOut} onClick={() => void signOut()}>
          <NavIcon icon={LogOut} />
          <span className={styles.label}>Sign out</span>
        </button>
        <button
          type="button"
          className={styles.toggle}
          onClick={() => {
            setTooltipsDismissed(false);
            onToggle();
          }}
          // The name says what a press does; the panel is not a disclosure, so no aria-expanded.
          aria-label={collapsed ? 'Expand the side panel' : 'Collapse the side panel'}
        >
          <NavIcon icon={collapsed ? PanelLeftOpen : PanelLeftClose} />
          <span className={styles.label}>{collapsed ? 'Expand' : 'Collapse'}</span>
        </button>
      </div>
    </header>
  );
}

/**
 * How a section is current: `page` when its screen is open, as `NavLink` would say; `true` when it
 * is the origin of the open detail, a link to another page that is still where the user is. One
 * `Link` for every case, because `NavLink` never sets `aria-current` on a link whose address is not
 * open, and swapping the component would remount the link and lose its focus.
 */
function currentOf(
  section: Section,
  pathname: string,
  detailOrigin: string | undefined,
): 'page' | 'true' | undefined {
  if (matchPath({ path: section.path, end: false }, pathname)) {
    return 'page';
  }
  return section.path === detailOrigin ? 'true' : undefined;
}

/** Writes the middle of the control in the window, where its fixed tooltip is centred. */
function writeTooltipTop(owner: Element | null) {
  if (!(owner instanceof HTMLElement)) {
    return;
  }
  const { top, height } = owner.getBoundingClientRect();
  owner.style.setProperty('--tooltip-top', `${top + height / 2}px`);
}

/** Places the tooltips that may show: the one of the focus and the one under the pointer. */
function placeShownTooltips(panel: HTMLElement | null, hovered: Element | null) {
  const focused = ownerOf(document.activeElement);
  for (const owner of new Set([focused, hovered])) {
    if (owner && panel?.contains(owner)) {
      writeTooltipTop(owner);
    }
  }
}

function ownerOf(target: EventTarget | null): Element | null {
  return target instanceof Element ? target.closest(TOOLTIP_OWNER) : null;
}

function linkOf({ link, path }: Section, user: SessionUser): string {
  return link ? link(user) : path;
}

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * The first letter of the first and the last word. A letter is a grapheme, not a code unit, so an
 * accent typed as a combining mark or a letter outside the basic plane stays whole.
 */
function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const chosen = words.length > 1 ? [words[0], words.at(-1)] : words;
  return chosen
    .filter((word) => word !== undefined)
    .map((word) => GRAPHEMES.segment(word)[Symbol.iterator]().next().value?.segment ?? '')
    .join('')
    .toLocaleUpperCase();
}
