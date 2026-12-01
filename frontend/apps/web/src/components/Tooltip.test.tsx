import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { movementOutsideNoPreference, readStylesheet } from './css-motion';
import { Tooltip, TOOLTIP_GRACE_MS, TOOLTIP_HOVER_DELAY_MS } from './Tooltip';

/** The clock only moves when the test moves it, so a slow machine cannot open a tooltip early. */
function stopClock() {
  vi.useRealTimers();
  vi.useFakeTimers({ now: clock });
}

function Icon({ repeatsName = true }: { repeatsName?: boolean }) {
  return (
    <Tooltip text="Zoom in" repeatsName={repeatsName}>
      {(trigger) => (
        <button type="button" aria-label={repeatsName ? 'Zoom in' : 'Plus'} {...trigger}>
          +
        </button>
      )}
    </Tooltip>
  );
}

const tooltip = () => screen.queryByRole('tooltip', { hidden: true });
const visibleTooltip = () => {
  const found = tooltip();
  return found && !found.hasAttribute('hidden') ? found : null;
};

// The "recently open" record is shared by the module, so each test starts its clock well after the
// last one ended: a test never inherits the grace period of another.
let clock = Date.parse('2026-11-29T10:00:00Z');

describe('Tooltip', () => {
  beforeEach(() => {
    clock += 60_000;
    vi.useFakeTimers({ shouldAdvanceTime: true, now: clock });
  });

  afterEach(() => {
    // Unmounting closes what is open; then the shared "recently open" record of the module runs out.
    cleanup();
    vi.advanceTimersByTime(TOOLTIP_GRACE_MS * 2);
    vi.useRealTimers();
  });

  it('opens at once when the keyboard focuses the trigger, and closes when the focus leaves', async () => {
    render(
      <>
        <Icon />
        <button type="button">Other</button>
      </>,
    );

    await userEvent.tab();
    expect(visibleTooltip()?.textContent).toBe('Zoom in');

    await userEvent.tab();
    expect(visibleTooltip()).toBeNull();
  });

  it('does not open when a click focuses the trigger', async () => {
    render(<Icon />);

    await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }));

    expect(visibleTooltip()).toBeNull();
  });

  it('closes on Escape without moving the focus, and only that Escape', async () => {
    const onKeyDown = vi.fn();
    render(
      <div onKeyDown={onKeyDown}>
        <Icon />
      </div>,
    );
    await userEvent.tab();
    expect(visibleTooltip()).not.toBeNull();

    await userEvent.keyboard('{Escape}');

    expect(visibleTooltip()).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Zoom in' }));
    expect(onKeyDown).not.toHaveBeenCalled();
  });

  it('closes on Escape when the pointer opened it and the focus is elsewhere', async () => {
    stopClock();
    render(
      <>
        <Icon />
        <input aria-label="Search" />
      </>,
    );
    screen.getByRole('textbox').focus();
    fireEvent.pointerEnter(screen.getByRole('button', { name: 'Zoom in' }), {
      pointerType: 'mouse',
    });
    await act(() => vi.advanceTimersByTimeAsync(TOOLTIP_HOVER_DELAY_MS));
    expect(visibleTooltip()).not.toBeNull();

    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });

    expect(visibleTooltip()).toBeNull();
  });

  it('stays open when the pointer leaves while the keyboard still has the focus on the trigger', async () => {
    render(<Icon />);
    const trigger = screen.getByRole('button', { name: 'Zoom in' });
    await userEvent.tab();
    expect(visibleTooltip()).not.toBeNull();

    fireEvent.pointerLeave(trigger, { pointerType: 'mouse' });

    expect(visibleTooltip()).not.toBeNull();
  });

  it('closes when the pointer leaves after Escape closed the one the keyboard opened', async () => {
    render(<Icon />);
    const trigger = screen.getByRole('button', { name: 'Zoom in' });
    await userEvent.tab();
    expect(visibleTooltip()).not.toBeNull();
    await userEvent.keyboard('{Escape}');
    expect(visibleTooltip()).toBeNull();

    fireEvent.pointerEnter(trigger, { pointerType: 'mouse' });
    await act(() => vi.advanceTimersByTimeAsync(TOOLTIP_HOVER_DELAY_MS));
    expect(visibleTooltip()).not.toBeNull();
    fireEvent.pointerLeave(trigger, { pointerType: 'mouse' });

    expect(visibleTooltip()).toBeNull();
  });

  it('lets an Escape through when no tooltip is open', async () => {
    const onKeyDown = vi.fn();
    render(
      <div onKeyDown={onKeyDown}>
        <Icon />
      </div>,
    );
    screen.getByRole('button').focus();
    // Focus from a script after a pointer is not `:focus-visible`: nothing is open.
    await userEvent.click(screen.getByRole('button'));
    await userEvent.keyboard('{Escape}');

    expect(onKeyDown).toHaveBeenCalled();
  });

  it('opens after a delay when the pointer rests on the trigger, and closes when it leaves', async () => {
    stopClock();
    render(<Icon />);
    const trigger = screen.getByRole('button', { name: 'Zoom in' });

    fireEvent.pointerEnter(trigger, { pointerType: 'mouse' });
    expect(visibleTooltip()).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(TOOLTIP_HOVER_DELAY_MS - 1));
    expect(visibleTooltip()).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(visibleTooltip()?.textContent).toBe('Zoom in');

    fireEvent.pointerLeave(trigger, { pointerType: 'mouse' });
    expect(visibleTooltip()).toBeNull();
  });

  it('does not open if the pointer leaves before the delay, nor for a finger', async () => {
    stopClock();
    render(<Icon />);
    const trigger = screen.getByRole('button', { name: 'Zoom in' });

    fireEvent.pointerEnter(trigger, { pointerType: 'mouse' });
    fireEvent.pointerLeave(trigger, { pointerType: 'mouse' });
    fireEvent.pointerEnter(trigger, { pointerType: 'touch' });
    await act(() => vi.advanceTimersByTimeAsync(TOOLTIP_HOVER_DELAY_MS * 2));

    expect(visibleTooltip()).toBeNull();
  });

  it('stays open while the pointer is on the tooltip itself (hoverable)', async () => {
    render(<Icon />);
    const trigger = screen.getByRole('button', { name: 'Zoom in' });
    await userEvent.tab();

    // The tooltip is inside the wrapper of the trigger: the pointer moving from one to the other
    // does not leave it, so `pointerleave` never fires on the wrapper.
    expect(trigger.parentElement?.contains(visibleTooltip())).toBe(true);
  });

  it('opens the next one with no delay and no animation, until a moment after the last closed', async () => {
    stopClock();
    render(
      <>
        <Icon />
        <Tooltip text="Zoom out" repeatsName>
          {(trigger) => (
            <button type="button" aria-label="Zoom out" {...trigger}>
              -
            </button>
          )}
        </Tooltip>
      </>,
    );
    const [first, second] = screen.getAllByRole('button');

    fireEvent.pointerEnter(first!, { pointerType: 'mouse' });
    await act(() => vi.advanceTimersByTimeAsync(TOOLTIP_HOVER_DELAY_MS));
    expect(visibleTooltip()?.hasAttribute('data-instant')).toBe(false);

    fireEvent.pointerLeave(first!, { pointerType: 'mouse' });
    fireEvent.pointerEnter(second!, { pointerType: 'mouse' });
    expect(visibleTooltip()?.textContent).toBe('Zoom out');
    expect(visibleTooltip()?.hasAttribute('data-instant')).toBe(true);

    fireEvent.pointerLeave(second!, { pointerType: 'mouse' });
    await act(() => vi.advanceTimersByTimeAsync(TOOLTIP_GRACE_MS));
    fireEvent.pointerEnter(first!, { pointerType: 'mouse' });
    expect(visibleTooltip()).toBeNull();
  });

  it('is hidden from assistive technology when it repeats the name, so it is not read twice', async () => {
    render(<Icon />);
    const trigger = screen.getByRole('button', { name: 'Zoom in' });
    await userEvent.tab();

    expect(tooltip()?.getAttribute('aria-hidden')).toBe('true');
    expect(trigger.hasAttribute('aria-describedby')).toBe(false);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('describes a trigger whose name is something else', async () => {
    render(<Icon repeatsName={false} />);
    const trigger = screen.getByRole('button', { name: 'Plus' });

    // The description is there before it opens, for a screen reader that reads it on focus.
    expect(screen.getByRole('tooltip', { hidden: true }).id).toBe(
      trigger.getAttribute('aria-describedby'),
    );
    expect(trigger.getAttribute('aria-describedby')).not.toBeNull();
    expect(tooltip()?.hasAttribute('aria-hidden')).toBe(false);
    await userEvent.tab();
    expect(screen.getByRole('tooltip').textContent).toBe('Zoom in');
  });
});

describe('Tooltip.module.css', () => {
  it('moves only for people who accept motion', () => {
    expect(movementOutsideNoPreference(readStylesheet('Tooltip.module.css'))).toEqual([]);
  });
});
