import { afterEach, describe, expect, it, vi } from 'vitest';

import { cameraMotion, prefersReducedMotion } from './camera-motion';

function stubMediaQuery(reduce: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({ matches: reduce && query.includes('reduce') })),
  );
}

describe('camera motion', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('moves the camera without travel when the system asks for less motion', () => {
    stubMediaQuery(true);

    expect(prefersReducedMotion()).toBe(true);
    expect(cameraMotion()).toEqual({ duration: 0 });
  });

  it('leaves the default animation when it does not', () => {
    stubMediaQuery(false);

    expect(prefersReducedMotion()).toBe(false);
    expect(cameraMotion()).toEqual({});
  });

  it('animates when the browser cannot tell', () => {
    vi.stubGlobal('matchMedia', undefined);

    expect(cameraMotion()).toEqual({});
  });
});
