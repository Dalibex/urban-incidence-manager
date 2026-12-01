import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { useChangeFlash } from './use-change-flash';

function render(initial: { value: number; resetKey: string }) {
  return renderHook(({ value, resetKey }) => useChangeFlash(value, resetKey), {
    initialProps: initial,
  });
}

describe('useChangeFlash', () => {
  it('does not flash the first value', () => {
    expect(render({ value: 3, resetKey: 'a' }).result.current).toBe(0);
  });

  it('does not flash a value that stays the same', () => {
    const { result, rerender } = render({ value: 3, resetKey: 'a' });
    rerender({ value: 3, resetKey: 'a' });
    expect(result.current).toBe(0);
  });

  it('counts a flash for each change of the value', () => {
    const { result, rerender } = render({ value: 3, resetKey: 'a' });
    rerender({ value: 4, resetKey: 'a' });
    expect(result.current).toBe(1);
    rerender({ value: 5, resetKey: 'a' });
    expect(result.current).toBe(2);
  });

  it('does not flash a value that comes with another reset key, such as new filters', () => {
    const { result, rerender } = render({ value: 3, resetKey: 'a' });
    rerender({ value: 4, resetKey: 'a' });
    rerender({ value: 9, resetKey: 'b' });
    expect(result.current).toBe(0);
    rerender({ value: 10, resetKey: 'b' });
    expect(result.current).toBe(1);
  });
});
