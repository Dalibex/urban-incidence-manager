import { describe, expect, it } from 'vitest';

import { contrastRatio } from './contrast';
import { colors, controlSizes, durations, widths, type ColorToken } from './tokens';

/** WCAG 1.4.6 (AAA): the text contrast `frontend/DESIGN.md` asks of every text color. */
const TEXT_CONTRAST = 7;
/** WCAG 1.4.11: what tells an input, a button or a mark of a chart apart from the page. */
const NON_TEXT_CONTRAST = 3;

/** The colors a page is painted with: text and controls sit on one or the other. */
const PAGES = ['background', 'surface'] as const satisfies readonly ColorToken[];
/** Every color text is written in. */
const TEXT_COLORS = [
  'text',
  'textMuted',
  'primary',
  'success',
  'warning',
  'danger',
] as const satisfies readonly ColorToken[];
/** The fills a button writes its label on, in `background`. */
const FILLS = ['primary', 'danger'] as const satisfies readonly ColorToken[];

function pairs<A extends string, B extends string>(first: readonly A[], second: readonly B[]) {
  return first.flatMap((a) => second.map((b): [A, B] => [a, b]));
}

// T1 of #389.
describe('contrast of the color tokens', () => {
  it('computes the contrast ratio as WCAG does', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5);
    // The lightest grey that still meets AA on white, a known reference value.
    expect(contrastRatio('#767676', '#FFFFFF')).toBeCloseTo(4.54, 2);
  });

  it.each(pairs(TEXT_COLORS, PAGES))('writes %s with at least 7:1 on %s', (color, page) => {
    expect(contrastRatio(colors[color], colors[page])).toBeGreaterThanOrEqual(TEXT_CONTRAST);
  });

  it.each(FILLS)('writes the label of a %s button with at least 7:1', (fill) => {
    expect(contrastRatio(colors.background, colors[fill])).toBeGreaterThanOrEqual(TEXT_CONTRAST);
  });

  it.each(PAGES)('draws the edge of a control with at least 3:1 on %s', (page) => {
    expect(contrastRatio(colors.border, colors[page])).toBeGreaterThanOrEqual(NON_TEXT_CONTRAST);
  });

  it.each(PAGES)('draws a mark without a value with at least 3:1 on %s', (page) => {
    expect(contrastRatio(colors.neutral, colors[page])).toBeGreaterThanOrEqual(NON_TEXT_CONTRAST);
  });

  it.each(pairs(['chartIncidents', 'chartUsers', 'chartSecurity'] as const, PAGES))(
    'draws the mark %s of the audit chart with at least 3:1 on %s',
    (color, page) => {
      expect(contrastRatio(colors[color], colors[page])).toBeGreaterThanOrEqual(NON_TEXT_CONTRAST);
    },
  );

  it('tells a mark without a value apart from one in the accent color', () => {
    // The two differ in lightness, not only in hue, so they stay apart under color blindness.
    expect(contrastRatio(colors.neutral, colors.primary)).toBeGreaterThanOrEqual(2);
  });
});

describe('contrast on the side panel', () => {
  it.each(['navText', 'navTextStrong'] as const)(
    'writes %s with at least 7:1 on the ink',
    (color) => {
      expect(contrastRatio(colors[color], colors.navBackground)).toBeGreaterThanOrEqual(
        TEXT_CONTRAST,
      );
    },
  );

  it('draws the focus ring of the panel with at least 3:1 on the ink', () => {
    expect(contrastRatio(colors.navFocus, colors.navBackground)).toBeGreaterThanOrEqual(
      NON_TEXT_CONTRAST,
    );
  });
});

describe('size and motion tokens', () => {
  it('folds the side panel narrower than it opens', () => {
    expect(widths.sidePanelFolded).toBeLessThan(widths.sidePanel);
  });

  it('keeps a dialog and a photo tile narrower than a page', () => {
    expect(widths.dialog).toBeLessThan(widths.page);
    expect(widths.photoTile).toBeLessThan(widths.page);
  });

  it('keeps a touch target at 44 points or more (WCAG 2.5.5)', () => {
    expect(controlSizes.touch).toBeGreaterThanOrEqual(44);
  });

  it('keeps a web control above the 24 px of WCAG 2.5.8', () => {
    expect(controlSizes.web).toBeGreaterThanOrEqual(24);
  });

  it('moves nothing in the interface for longer than 300 ms', () => {
    for (const duration of Object.values(durations)) {
      expect(duration).toBeLessThanOrEqual(300);
    }
  });

  it('leaves faster than it enters', () => {
    expect(durations.exit).toBeLessThan(durations.overlay);
  });
});
