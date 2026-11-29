import { INCIDENT_STATUSES, type IncidentStatus } from '@urbanpulse/domain';
import { describe, expect, it } from 'vitest';

import { contrastRatio } from './contrast';
import { statusColor } from './status-color';
import { colors } from './tokens';

/** WCAG AA for normal text (WCAG 2.1, 1.4.3), the rule T2 of #303 asks for. */
const AA_TEXT = 4.5;

/** The page colors a status is drawn on: the white page and the `surface` of panels and lists. */
const PAGE_COLORS = { background: colors.background, surface: colors.surface } as const;
type Page = keyof typeof PAGE_COLORS;

const STATUS_ON_PAGE: [IncidentStatus, Page][] = INCIDENT_STATUSES.flatMap((status) =>
  (Object.keys(PAGE_COLORS) as Page[]).map((page): [IncidentStatus, Page] => [status, page]),
);

describe('statusColor', () => {
  it('gives every status a color of its own', () => {
    const used = INCIDENT_STATUSES.map((status) => statusColor(status).toUpperCase());

    expect(new Set(used).size).toBe(INCIDENT_STATUSES.length);
  });
});

// T2 of #303. The label of a badge is `colors.text` on the page, with the status color as a dot
// beside it (web `.status::before`, mobile `StatusBadge`), so both have to stand out from the page.
describe('contrast of the status badges (WCAG AA, light mode)', () => {
  it.each(STATUS_ON_PAGE)('draws %s with at least 4.5:1 on %s', (status, page) => {
    const color = statusColor(status);

    expect(
      contrastRatio(color, PAGE_COLORS[page]),
      `${status} ${color} on ${page}`,
    ).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it.each(Object.keys(PAGE_COLORS) as Page[])(
    'writes the label with at least 4.5:1 on %s',
    (page) => {
      expect(contrastRatio(colors.text, PAGE_COLORS[page])).toBeGreaterThanOrEqual(AA_TEXT);
    },
  );
});
