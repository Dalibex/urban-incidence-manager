import { describe, expect, it } from 'vitest';

import { applyDesignTokens } from './theme';

function publishedTokens(): CSSStyleDeclaration {
  const root = document.createElement('div');
  applyDesignTokens(root);
  return root.style;
}

describe('applyDesignTokens', () => {
  it('publishes the colors by their kebab-case name', () => {
    const style = publishedTokens();

    expect(style.getPropertyValue('--color-primary')).toBe('#0B5446');
    expect(style.getPropertyValue('--color-text-muted')).toBe('#3D4B5C');
  });

  it('publishes lengths in pixels', () => {
    const style = publishedTokens();

    expect(style.getPropertyValue('--space-md')).toBe('16px');
    expect(style.getPropertyValue('--font-size-page-title')).toBe('32px');
    expect(style.getPropertyValue('--radius-control')).toBe('6px');
    expect(style.getPropertyValue('--border-width-focus-ring')).toBe('3px');
    expect(style.getPropertyValue('--width-dialog')).toBe('440px');
    expect(style.getPropertyValue('--icon-size-inline')).toBe('16px');
  });

  it('publishes the height of a web control, not the touch one', () => {
    expect(publishedTokens().getPropertyValue('--control-height')).toBe('36px');
  });

  it('publishes durations in milliseconds', () => {
    expect(publishedTokens().getPropertyValue('--duration-press')).toBe('120ms');
  });

  it('publishes ratios without a unit', () => {
    const style = publishedTokens();

    expect(style.getPropertyValue('--line-height-body')).toBe('1.5');
    expect(style.getPropertyValue('--font-weight-bold')).toBe('700');
    expect(style.getPropertyValue('--scale-pressed')).toBe('0.97');
  });

  it('publishes the font, the easing curves and the shadow as they are', () => {
    const style = publishedTokens();

    expect(style.getPropertyValue('--font-family')).toContain('Atkinson Hyperlegible Next');
    expect(style.getPropertyValue('--ease-out')).toBe('cubic-bezier(0.23, 1, 0.32, 1)');
    expect(style.getPropertyValue('--elevation-floating')).toContain('rgb(');
  });
});
