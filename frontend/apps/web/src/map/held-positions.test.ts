import type { components } from '@urbanpulse/api-client';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { useHeldPositions } from './held-positions';

type IncidentPosition = components['schemas']['IncidentPosition'];

function position(id: string, status: IncidentPosition['status'] = 'REPORTED'): IncidentPosition {
  return { id, status, categoryId: null, priority: null, latitude: 36.7, longitude: -4.4 };
}

const A = position('a');
const B = position('b');
const C = position('c');

interface Props {
  positions: readonly IncidentPosition[];
  resetKey?: string;
  ready?: boolean;
}

function render(initial: Props) {
  return renderHook(
    ({ positions, resetKey = 'filters', ready = true }: Props) =>
      useHeldPositions(positions, resetKey, ready),
    { initialProps: initial },
  );
}

const ids = (shown: readonly IncidentPosition[]) => shown.map(({ id }) => id);

describe('useHeldPositions', () => {
  it('shows every position the first time data arrives, with nothing held', () => {
    const { result } = render({ positions: [A, B] });

    expect(ids(result.current.shown)).toEqual(['a', 'b']);
    expect(result.current.newCount).toBe(0);
  });

  it('holds back a position never shown and counts it', () => {
    const { result, rerender } = render({ positions: [A] });

    rerender({ positions: [A, B, C] });

    expect(ids(result.current.shown)).toEqual(['a']);
    expect(result.current.newCount).toBe(2);
  });

  it('updates a shown position in place, and drops one the API no longer sends', () => {
    const { result, rerender } = render({ positions: [A, B] });

    rerender({ positions: [position('a', 'RESOLVED')] });

    expect(result.current.shown).toEqual([position('a', 'RESOLVED')]);
    expect(result.current.newCount).toBe(0);
  });

  it('adds the held positions when asked, and keeps showing them afterwards', () => {
    const { result, rerender } = render({ positions: [A] });
    rerender({ positions: [A, B] });

    act(() => result.current.showNew());

    expect(ids(result.current.shown)).toEqual(['a', 'b']);
    expect(result.current.newCount).toBe(0);
    rerender({ positions: [A, B, C] });
    expect(ids(result.current.shown)).toEqual(['a', 'b']);
    expect(result.current.newCount).toBe(1);
  });

  it('adds only the one position asked for, and the others stay held', () => {
    const { result, rerender } = render({ positions: [A] });
    rerender({ positions: [A, B, C] });

    act(() => result.current.showOne('b'));

    expect(ids(result.current.shown)).toEqual(['a', 'b']);
    expect(result.current.newCount).toBe(1);
  });

  it('keeps the same shown list when the position asked for is already shown', () => {
    const { result, rerender } = render({ positions: [A] });
    rerender({ positions: [A, B] });
    const before = result.current.shown;

    act(() => result.current.showOne('a'));

    expect(result.current.shown).toBe(before);
  });

  it('shows everything again when the filters change', () => {
    const { result, rerender } = render({ positions: [A] });
    rerender({ positions: [A, B] });
    expect(result.current.newCount).toBe(1);

    rerender({ positions: [B, C], resetKey: 'other filters' });

    expect(ids(result.current.shown)).toEqual(['b', 'c']);
    expect(result.current.newCount).toBe(0);
  });

  it('does not take the answer to the previous filters for the new ones', () => {
    const { result, rerender } = render({ positions: [A] });

    // Still the old data while the new filters load: it shows as it is.
    rerender({ positions: [A], resetKey: 'other filters', ready: false });
    expect(ids(result.current.shown)).toEqual(['a']);
    expect(result.current.newCount).toBe(0);

    // The answer arrives: all of it is shown, none of it is "new".
    rerender({ positions: [B, C], resetKey: 'other filters', ready: true });
    expect(ids(result.current.shown)).toEqual(['b', 'c']);
    expect(result.current.newCount).toBe(0);
  });

  it('keeps hiding the held positions while the previous answer is on screen for new filters', () => {
    const { result, rerender } = render({ positions: [A] });
    rerender({ positions: [A, B] });
    expect(ids(result.current.shown)).toEqual(['a']);

    // New filters, still the old answer: B must not flash on the map.
    rerender({ positions: [A, B], resetKey: 'other filters', ready: false });
    expect(ids(result.current.shown)).toEqual(['a']);
    expect(result.current.newCount).toBe(0);

    // The new answer arrives: all of it is shown.
    rerender({ positions: [B, C], resetKey: 'other filters', ready: true });
    expect(ids(result.current.shown)).toEqual(['b', 'c']);
    expect(result.current.newCount).toBe(0);
  });

  it('holds nothing while there is no data, so a first answer after an error is all shown', () => {
    const { result, rerender } = render({ positions: [], ready: false });
    expect(result.current.shown).toEqual([]);

    rerender({ positions: [A, B], ready: true });

    expect(ids(result.current.shown)).toEqual(['a', 'b']);
    expect(result.current.newCount).toBe(0);
  });
});
