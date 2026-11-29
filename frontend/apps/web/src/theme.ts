import {
  borderWidths,
  colors,
  controlSizes,
  durations,
  easings,
  elevations,
  fontFamilies,
  fontSizes,
  fontWeights,
  iconSizes,
  lineHeights,
  opacities,
  radii,
  scales,
  spacing,
  widths,
} from '@urbanpulse/ui';

type TokenValue = string | number;

/** How a group of tokens is written in CSS: its variable prefix and the unit of its numbers. */
interface TokenGroup {
  prefix: string;
  tokens: Record<string, TokenValue>;
  unit: 'px' | 'ms' | '';
}

const GROUPS: TokenGroup[] = [
  { prefix: 'color', tokens: colors, unit: '' },
  { prefix: 'space', tokens: spacing, unit: 'px' },
  { prefix: 'font-size', tokens: fontSizes, unit: 'px' },
  { prefix: 'line-height', tokens: lineHeights, unit: '' },
  { prefix: 'font-weight', tokens: fontWeights, unit: '' },
  { prefix: 'radius', tokens: radii, unit: 'px' },
  { prefix: 'border-width', tokens: borderWidths, unit: 'px' },
  { prefix: 'width', tokens: widths, unit: 'px' },
  { prefix: 'icon-size', tokens: iconSizes, unit: 'px' },
  { prefix: 'duration', tokens: durations, unit: 'ms' },
  { prefix: 'ease', tokens: easings, unit: '' },
  { prefix: 'scale', tokens: scales, unit: '' },
  { prefix: 'opacity', tokens: opacities, unit: '' },
  { prefix: 'elevation', tokens: elevations, unit: '' },
];

/**
 * Publishes the shared design tokens as CSS custom properties (`--color-primary`, `--space-md`,
 * `--duration-press`...), so the CSS modules read the same values as the mobile app instead of
 * copying them. The list of variables is in `frontend/DESIGN.md`. The breakpoints are not here:
 * a media query cannot read a variable.
 */
export function applyDesignTokens(root: HTMLElement): void {
  for (const { prefix, tokens, unit } of GROUPS) {
    for (const [name, value] of Object.entries(tokens)) {
      const cssValue = typeof value === 'number' ? `${value}${unit}` : value;
      root.style.setProperty(`--${prefix}-${toKebabCase(name)}`, cssValue);
    }
  }
  // The web has one font and one control height, so they need no name after the prefix.
  root.style.setProperty('--font-family', fontFamilies.web);
  root.style.setProperty('--control-height', `${controlSizes.web}px`);
}

function toKebabCase(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}
