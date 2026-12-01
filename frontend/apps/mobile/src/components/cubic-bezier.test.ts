import { easings } from '@urbanpulse/ui';

import { parseCubicBezier } from './cubic-bezier';

describe('parseCubicBezier', () => {
  it('reads the four points of the easing tokens', () => {
    expect(parseCubicBezier(easings.out)).toEqual([0.23, 1, 0.32, 1]);
    expect(parseCubicBezier(easings.inOut)).toEqual([0.77, 0, 0.175, 1]);
  });

  it('accepts any spacing and negative points', () => {
    expect(parseCubicBezier(' cubic-bezier(0.5,-0.25 , 0.75,1.5) ')).toEqual([
      0.5, -0.25, 0.75, 1.5,
    ]);
  });

  it.each([
    'ease-out',
    'cubic-bezier(0.23, 1, 0.32)',
    'cubic-bezier(0.23, 1, 0.32, 1, 0)',
    'cubic-bezier(0.23, one, 0.32, 1)',
    'cubic-bezier(0.23, , 0.32, 1)',
  ])('refuses %s', (easing) => {
    expect(() => parseCubicBezier(easing)).toThrow(`Not a cubic-bezier easing: ${easing}`);
  });
});
