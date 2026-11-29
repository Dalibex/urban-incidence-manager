import { describe, expect, it } from 'vitest';

import { movementOutsideNoPreference } from './css-motion';

describe('movementOutsideNoPreference', () => {
  it('accepts a movement nested in a no-preference block', () => {
    const css = `.a {\n  color: red;\n  @media (prefers-reduced-motion: no-preference) {\n    scale: 1;\n  }\n}`;
    expect(movementOutsideNoPreference(css)).toEqual([]);
  });

  it('reports a scale and a transition of it outside the block', () => {
    const css = `.a {\n  scale: 2;\n  transition: scale 1s;\n}\n@media (prefers-reduced-motion: reduce) {\n  .a {\n    transform: none;\n  }\n}`;
    expect(movementOutsideNoPreference(css)).toEqual([
      'scale: 2;',
      'transition: scale 1s;',
      'transform: none;',
    ]);
  });

  it('lets a color transition stay on for everyone', () => {
    expect(movementOutsideNoPreference('.a {\n  transition: color 1s;\n}')).toEqual([]);
  });
});
