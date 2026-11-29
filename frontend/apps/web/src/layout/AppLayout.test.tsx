import { QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render as renderUi,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { breakpoints } from '@urbanpulse/ui';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readStylesheet } from '../components/css-motion';
import { incidentPath, PATHS } from '../routing/access';
import { createQueryClient } from '../query-client';
import { SessionProvider } from '../session/SessionContext';
import { routes } from '../routing/routes';
import { fakeApi, json, renderApp, userWith } from '../test-utils';
import { AppLayout } from './AppLayout';

const COLLAPSED_KEY = 'urbanpulse.side-panel-collapsed';
const COLLAPSE = { name: 'Collapse the side panel' };
const EXPAND = { name: 'Expand the side panel' };

function render() {
  const fetch = fakeApi({
    'GET /incidents': () =>
      json(200, {
        content: [],
        page: { number: 0, size: 20, totalElements: 0, totalPages: 0 },
      }),
  });
  return renderApp(PATHS.inbox, { role: 'MUNICIPAL_OPERATOR', fetch });
}

/** The real layout around screens of the test's own, so a screen can have no heading. */
function renderShell(name = 'Lucía Martín', initialPath = '/plain') {
  const router = createMemoryRouter(
    [
      {
        element: <AppLayout />,
        children: [
          { path: '/plain', element: <p>Text without a heading</p> },
          { path: '/plain-too', element: <p>Another text</p> },
          { path: '/titled', element: <h1>Titled</h1> },
        ],
      },
    ],
    { initialEntries: [initialPath] },
  );
  renderUi(
    <QueryClientProvider client={createQueryClient({ retryDelay: 0 })}>
      <SessionProvider
        initialUser={{ id: 'user-1', name, email: 'user@example.com', role: 'ANALYST' }}
        fetch={fakeApi({})}
      >
        <RouterProvider router={router} />
      </SessionProvider>
    </QueryClientProvider>,
  );
  return router;
}

/** What the avatar of the side panel shows for the user. */
function avatarText() {
  return document.querySelector('[data-tooltip-owner] [aria-hidden="true"]')?.textContent;
}

describe('side panel', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('starts unfolded with a toggle that offers to collapse it', async () => {
    render();

    const toggle = await screen.findByRole('button', COLLAPSE);
    expect(toggle.textContent).toBe('Collapse');
    expect(screen.queryByRole('button', EXPAND)).toBeNull();
  });

  it('flips the accessible name and the visible word of the toggle each time it is used', async () => {
    render();

    await userEvent.click(await screen.findByRole('button', COLLAPSE));
    const expand = screen.getByRole('button', EXPAND);
    expect(expand.textContent).toBe('Expand');
    expect(screen.queryByRole('button', COLLAPSE)).toBeNull();

    await userEvent.click(expand);
    expect(screen.getByRole('button', COLLAPSE).textContent).toBe('Collapse');
    expect(screen.queryByRole('button', EXPAND)).toBeNull();
  });

  it('is a plain button, not a disclosure: it has no aria-expanded', async () => {
    render();

    expect((await screen.findByRole('button', COLLAPSE)).hasAttribute('aria-expanded')).toBe(false);
  });

  it('keeps the links and Sign out reachable by name while folded', async () => {
    render();
    await userEvent.click(await screen.findByRole('button', COLLAPSE));

    expect(screen.getByRole('link', { name: 'Inbox' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeDefined();
  });

  it('keeps the choice in this browser: folded, it opens folded again', async () => {
    render();
    await userEvent.click(await screen.findByRole('button', COLLAPSE));
    expect(window.localStorage.getItem(COLLAPSED_KEY)).toBe('true');
    // Unmount and render again, as a reload would.
    cleanup();

    render();

    expect(await screen.findByRole('button', EXPAND)).toBeDefined();
    expect(screen.queryByRole('button', COLLAPSE)).toBeNull();
  });

  it('forgets the fold when the panel is opened again', async () => {
    render();
    await userEvent.click(await screen.findByRole('button', COLLAPSE));
    await userEvent.click(screen.getByRole('button', EXPAND));

    expect(window.localStorage.getItem(COLLAPSED_KEY)).toBe('false');
  });

  it('renders unfolded and still toggles when the storage cannot be read or written', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    render();

    const collapse = await screen.findByRole('button', COLLAPSE);
    await userEvent.click(collapse);

    expect(screen.getByRole('button', EXPAND)).toBeDefined();
    expect(screen.queryByRole('button', COLLAPSE)).toBeNull();
  });

  it('marks the current section for assistive technology, and only it', async () => {
    render();

    expect((await screen.findByRole('link', { name: 'Inbox' })).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(screen.getByRole('link', { name: 'Map' }).getAttribute('aria-current')).toBeNull();
  });
});

describe('current section on the detail of an incident', () => {
  const INCIDENT_ID = '3f1c2a9e-7b4d-4c1a-9e2f-5d6b7a8c9d0e';

  function renderDetail(role: 'MUNICIPAL_OPERATOR' | 'TECHNICIAN', state?: unknown) {
    const router = createMemoryRouter(routes, {
      initialEntries: [{ pathname: incidentPath(INCIDENT_ID), state }],
    });
    renderUi(
      <QueryClientProvider client={createQueryClient({ retryDelay: 0 })}>
        <SessionProvider
          initialUser={userWith(role)}
          fetch={vi.fn(async () => json(404, { title: 'Not found' }))}
        >
          <RouterProvider router={router} />
        </SessionProvider>
      </QueryClientProvider>,
    );
  }

  /** Each link marked as current, with how: the detail is not a section, so none is the page. */
  async function currentSections() {
    await screen.findByRole('link', { name: 'Map' });
    return screen
      .getAllByRole('link')
      .filter((link) => link.hasAttribute('aria-current'))
      .map((link) => [link.textContent, link.getAttribute('aria-current')]);
  }

  it.each([
    ['the map', 'MUNICIPAL_OPERATOR', { from: 'map', search: '' }, 'Map'],
    ['the inbox', 'MUNICIPAL_OPERATOR', { from: 'inbox', search: '?status=REPORTED' }, 'Inbox'],
    ['the work queue', 'TECHNICIAN', { from: 'workQueue', search: '' }, 'Work queue'],
  ] as const)('marks %s when the detail was opened from it', async (_, role, state, current) => {
    renderDetail(role, state);

    expect(await currentSections()).toEqual([[current, 'true']]);
  });

  it.each([
    ['an operator', 'MUNICIPAL_OPERATOR', 'Inbox'],
    ['a technician', 'TECHNICIAN', 'Work queue'],
  ] as const)(
    'marks the list of %s when nothing says where the detail came from',
    async (_, role, current) => {
      renderDetail(role);

      expect(await currentSections()).toEqual([[current, 'true']]);
    },
  );

  it('keeps the same link, now the page, when the user goes back to the section', async () => {
    renderDetail('MUNICIPAL_OPERATOR', { from: 'map', search: '' });
    const map = await screen.findByRole('link', { name: 'Map' });
    expect(map.getAttribute('aria-current')).toBe('true');

    await userEvent.click(map);

    await waitFor(() => expect(map.getAttribute('aria-current')).toBe('page'));
    expect(screen.getByRole('link', { name: 'Map' })).toBe(map);
  });

  // A technician has no inbox: the origin it names cannot be marked, so the list of the role is.
  it('never marks a section the role does not have', async () => {
    renderDetail('TECHNICIAN', { from: 'inbox', search: '' });

    expect(await currentSections()).toEqual([['Work queue', 'true']]);
    expect(screen.queryByRole('link', { name: 'Inbox' })).toBeNull();
  });
});

describe('tooltips of the folded panel', () => {
  beforeEach(() => {
    window.localStorage.setItem(COLLAPSED_KEY, 'true');
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  /** Puts `element` at `top` in the window, as a scrolled panel would, with the height of a control. */
  function placeAt(element: HTMLElement, top: number) {
    return vi
      .spyOn(element, 'getBoundingClientRect')
      .mockReturnValue(DOMRect.fromRect({ x: 0, y: top, width: 68, height: 36 }));
  }

  // The tooltip is fixed, so it is placed from where its control is, whatever the panel scrolled.
  it('centres the tooltip on its control when the control gets the focus', async () => {
    render();
    const signOut = await screen.findByRole('button', { name: 'Sign out' });
    placeAt(signOut, 180);

    signOut.focus();

    expect(signOut.style.getPropertyValue('--tooltip-top')).toBe('198px');
  });

  it('centres the tooltip on its control when the pointer reaches it', async () => {
    render();
    const map = await screen.findByRole('link', { name: 'Map' });
    placeAt(map, 100);

    await userEvent.hover(map);

    expect(map.style.getPropertyValue('--tooltip-top')).toBe('118px');
  });

  it('moves the tooltip with its control when the panel scrolls', async () => {
    render();
    const signOut = await screen.findByRole('button', { name: 'Sign out' });
    const position = placeAt(signOut, 180);
    signOut.focus();

    position.mockReturnValue(DOMRect.fromRect({ x: 0, y: 127, width: 68, height: 36 }));
    fireEvent.scroll(signOut.closest('header')!);

    expect(signOut.style.getPropertyValue('--tooltip-top')).toBe('145px');
  });

  it('moves both tooltips that may show when the panel scrolls: the focus and the pointer', async () => {
    render();
    const map = await screen.findByRole('link', { name: 'Map' });
    const signOut = screen.getByRole('button', { name: 'Sign out' });
    const mapPosition = placeAt(map, 100);
    const signOutPosition = placeAt(signOut, 180);
    map.focus();
    await userEvent.hover(signOut);

    mapPosition.mockReturnValue(DOMRect.fromRect({ x: 0, y: 47, width: 68, height: 36 }));
    signOutPosition.mockReturnValue(DOMRect.fromRect({ x: 0, y: 127, width: 68, height: 36 }));
    fireEvent.scroll(map.closest('header')!);

    expect(map.style.getPropertyValue('--tooltip-top')).toBe('65px');
    expect(signOut.style.getPropertyValue('--tooltip-top')).toBe('145px');
  });

  // Folding moves the toggle, which keeps the pointer or the focus and so shows its tooltip at once.
  describe('right after folding', () => {
    beforeEach(() => {
      window.localStorage.clear();
    });

    it('places the tooltip of the control under the pointer', async () => {
      render();
      const toggle = await screen.findByRole('button', COLLAPSE);
      const position = placeAt(toggle, 300);
      await userEvent.hover(toggle);

      position.mockReturnValue(DOMRect.fromRect({ x: 0, y: 200, width: 68, height: 36 }));
      fireEvent.click(toggle);

      expect(screen.getByRole('button', EXPAND)).toBe(toggle);
      expect(toggle.style.getPropertyValue('--tooltip-top')).toBe('218px');
    });

    it('places the tooltip of the control with the focus', async () => {
      render();
      const toggle = await screen.findByRole('button', COLLAPSE);
      const position = placeAt(toggle, 300);
      toggle.focus();

      position.mockReturnValue(DOMRect.fromRect({ x: 0, y: 200, width: 68, height: 36 }));
      await userEvent.keyboard('{Enter}');

      expect(screen.getByRole('button', EXPAND)).toBe(toggle);
      expect(toggle.style.getPropertyValue('--tooltip-top')).toBe('218px');
    });
  });

  // WCAG 1.4.13: the tooltip can be dismissed without moving the focus or the pointer.
  it('closes with Escape and comes back when the focus reaches another control', async () => {
    render();
    const inbox = await screen.findByRole('link', { name: 'Inbox' });
    const panel = inbox.closest('header');
    inbox.focus();

    await userEvent.keyboard('{Escape}');

    expect(panel?.hasAttribute('data-tooltips-dismissed')).toBe(true);
    expect(document.activeElement).toBe(inbox);

    await userEvent.tab();

    expect(panel?.hasAttribute('data-tooltips-dismissed')).toBe(false);
  });

  it('comes back when the panel is toggled, even if it was dismissed before', async () => {
    render();
    const inbox = await screen.findByRole('link', { name: 'Inbox' });
    const panel = inbox.closest('header');
    inbox.focus();
    await userEvent.keyboard('{Escape}');
    expect(panel?.hasAttribute('data-tooltips-dismissed')).toBe(true);

    // `fireEvent` leaves the focus on the link: only the toggle can clear the dismissal.
    fireEvent.click(screen.getByRole('button', EXPAND));
    fireEvent.click(screen.getByRole('button', COLLAPSE));

    expect(document.activeElement).toBe(inbox);
    expect(panel?.hasAttribute('data-tooltips-dismissed')).toBe(false);
  });

  it('ignores Escape when the pointer and the focus are away from the panel', async () => {
    render();
    const panel = (await screen.findByRole('link', { name: 'Inbox' })).closest('header');

    await userEvent.keyboard('{Escape}');

    expect(panel?.hasAttribute('data-tooltips-dismissed')).toBe(false);
  });
});

describe('skip link', () => {
  it('is the first thing the keyboard reaches and points at the main content', async () => {
    render();
    const skip = await screen.findByRole('link', { name: 'Skip to content' });

    await userEvent.tab();

    expect(document.activeElement).toBe(skip);
    expect(skip.getAttribute('href')).toBe('#content');
    const target = document.getElementById('content');
    expect(target?.tagName).toBe('MAIN');
  });

  it('takes the focus to the heading of the screen, which is not a tab stop', async () => {
    render();
    const heading = await screen.findByRole('heading', { level: 1, name: 'Inbox' });
    const skip = screen.getByRole('link', { name: 'Skip to content' });

    await userEvent.tab();
    await userEvent.keyboard('{Enter}');

    expect(document.activeElement).toBe(heading);
    expect(heading.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).not.toBe(skip);
  });

  // A focusable main would take the focus of every click on its text (modern-web-guidance,
  // accessibility: skip links).
  it('leaves the main content out of the focus order', async () => {
    render();
    await screen.findByRole('heading', { level: 1, name: 'Inbox' });

    expect(document.getElementById('content')?.hasAttribute('tabindex')).toBe(false);
  });
});

describe('focus after a navigation', () => {
  it('stays where it is on the first render', async () => {
    render();
    await screen.findByRole('heading', { level: 1, name: 'Inbox' });

    expect(document.activeElement).toBe(document.body);
  });

  // The redirect from `/` to the screen of the role counts as a navigation, as after a sign-in.
  it('moves to the heading of the landing screen when entering at the root', async () => {
    renderApp(PATHS.home, {
      role: 'MUNICIPAL_OPERATOR',
      fetch: vi.fn(async () => json(404, { title: 'Not found' })),
    });

    const heading = await screen.findByRole('heading', { level: 1, name: 'Inbox' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  // The frame mounts with the screen already at its path, so no change of path is ever seen.
  it('moves to the heading of the screen the sign-in leads back to', async () => {
    const router = createMemoryRouter(routes, {
      initialEntries: [{ pathname: PATHS.signIn, state: { returnTo: PATHS.inbox } }],
    });
    renderUi(
      <QueryClientProvider client={createQueryClient({ retryDelay: 0 })}>
        <SessionProvider
          initialUser={userWith('MUNICIPAL_OPERATOR')}
          fetch={vi.fn(async () => json(404, { title: 'Not found' }))}
        >
          <RouterProvider router={router} />
        </SessionProvider>
      </QueryClientProvider>,
    );

    const heading = await screen.findByRole('heading', { level: 1, name: 'Inbox' });
    expect(router.state.location.pathname).toBe(PATHS.inbox);
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('moves to the heading of the new screen when the path changes', async () => {
    const router = render();
    await screen.findByRole('heading', { level: 1, name: 'Inbox' });

    await act(() => router.navigate('/no-such-screen'));

    const heading = await screen.findByRole('heading', { level: 1, name: 'Page not found' });
    expect(document.activeElement).toBe(heading);
    expect(heading.getAttribute('tabindex')).toBe('-1');
  });

  it('stays where it is when only the query string changes, as the filters do', async () => {
    const router = render();
    await screen.findByRole('heading', { level: 1, name: 'Inbox' });
    const signOut = screen.getByRole('button', { name: 'Sign out' });
    signOut.focus();

    await act(() => router.navigate(`${PATHS.inbox}?q=lamp`));

    expect(document.activeElement).toBe(signOut);
  });
});

describe('title of the page', () => {
  const unavailable = () => vi.fn(async () => json(404, { title: 'Not found' }));

  it.each([
    ['MUNICIPAL_OPERATOR', PATHS.inbox, 'Inbox'],
    ['ADMINISTRATOR', PATHS.users, 'Users'],
    ['ANALYST', PATHS.reports, 'Reports'],
    ['MUNICIPAL_OPERATOR', incidentPath('3f1c2a9e-7b4d-4c1a-9e2f-5d6b7a8c9d0e'), 'Incident'],
    ['CITIZEN', PATHS.useMobile, 'Use the mobile app'],
    ['ANALYST', '/no-such-screen', 'Page not found'],
  ] as const)('is set for a %s at %s', async (role, path, title) => {
    renderApp(path, { role, fetch: unavailable() });

    await waitFor(() => expect(document.title).toBe(`${title} · UrbanPulse`));
  });

  it('follows the screen the user moves to', async () => {
    const router = render();
    await waitFor(() => expect(document.title).toBe('Inbox · UrbanPulse'));

    await act(() => router.navigate('/no-such-screen'));

    await waitFor(() => expect(document.title).toBe('Page not found · UrbanPulse'));
  });
});

describe('layout stylesheet', () => {
  // A media query cannot read a CSS variable, so the number is written twice: here it is checked.
  it('turns the panel into a bar at the narrow breakpoint of the tokens', () => {
    const css = readStylesheet('../layout/AppLayout.module.css');

    const widths = [...css.matchAll(/@media \(width (?:<=|>) (\d+)px\)/g)].map(([, px]) => px);

    expect(widths.length).toBeGreaterThan(0);
    expect(new Set(widths)).toEqual(new Set([String(breakpoints.narrow)]));
  });
});

describe('initials of the user', () => {
  it.each([
    ['two words', 'Lucía Martín', 'LM'],
    ['a single word', 'Jo', 'J'],
    ['more than two words: the first and the last', 'María José García López', 'ML'],
    ['surrounding and repeated spaces', '   ana    pérez  ', 'AP'],
    ['an accent written as a combining mark, kept whole', 'Élodie Durand', 'ÉD'],
    [
      'a letter outside the basic plane, kept whole',
      '\u{1D504}nna \u{1D505}ob',
      '\u{1D504}\u{1D505}',
    ],
    ['an emoji, kept whole', '\u{1F600} Bob', '\u{1F600}B'],
    ['a letter that changes case', 'ñandú ñu', 'ÑÑ'],
    ['non-Latin text', '李 小龍', '李小'],
    ['a name made of spaces only', '   ', ''],
  ])('are made from %s', async (_, name, initials) => {
    renderShell(name);

    await screen.findByRole('link', { name: 'Skip to content' });

    expect(avatarText()).toBe(initials);
  });
});

describe('focus on a screen without a heading', () => {
  const main = () => document.getElementById('content')!;

  it('keeps the main content out of the focus order until the focus is sent to it', async () => {
    const router = renderShell();
    await screen.findByText('Text without a heading');
    expect(main().hasAttribute('tabindex')).toBe(false);

    await act(() => router.navigate('/plain-too'));

    expect(document.activeElement).toBe(main());
    expect(main().getAttribute('tabindex')).toBe('-1');
  });

  it('takes the tabindex away again when the main content loses the focus', async () => {
    const router = renderShell();
    await act(() => router.navigate('/plain-too'));
    expect(document.activeElement).toBe(main());

    act(() => screen.getByRole('button', COLLAPSE).focus());

    expect(main().hasAttribute('tabindex')).toBe(false);
  });

  it('is reached by the skip link, with a click as well', async () => {
    renderShell();
    const skip = await screen.findByRole('link', { name: 'Skip to content' });

    await userEvent.click(skip);

    expect(document.activeElement).toBe(main());
    expect(main().getAttribute('tabindex')).toBe('-1');
  });

  it('goes to the heading, not to the main content, when the screen has one', async () => {
    const router = renderShell();
    await screen.findByText('Text without a heading');

    await act(() => router.navigate('/titled'));

    const heading = screen.getByRole('heading', { level: 1, name: 'Titled' });
    expect(document.activeElement).toBe(heading);
    expect(main().hasAttribute('tabindex')).toBe(false);
  });
});
