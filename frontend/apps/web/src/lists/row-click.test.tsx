import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { followRowPrimary, ROW_PRIMARY } from './row-click';

function Rows({ onPrimary }: { onPrimary: () => void }) {
  return (
    <table>
      <tbody>
        <tr onClick={followRowPrimary}>
          <td>
            <button type="button" {...ROW_PRIMARY} onClick={onPrimary}>
              Open the record
            </button>
          </td>
          <td>plain cell</td>
          <td>
            <button type="button">Filter by actor</button>
          </td>
          <td>
            <a href="#elsewhere">A link</a>
          </td>
          <td>
            <span tabIndex={0}>Focusable text</span>
          </td>
        </tr>
        <tr onClick={followRowPrimary}>
          <td>a row of an audit entry</td>
        </tr>
      </tbody>
    </table>
  );
}

describe('a click on a row (#382)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('clicks the primary element when it lands on a plain cell', async () => {
    const onPrimary = vi.fn();
    render(<Rows onPrimary={onPrimary} />);

    await userEvent.click(screen.getByText('plain cell'));

    expect(onPrimary).toHaveBeenCalledTimes(1);
  });

  it('clicks the primary element once when it lands on the primary element itself', async () => {
    const onPrimary = vi.fn();
    render(<Rows onPrimary={onPrimary} />);

    await userEvent.click(screen.getByRole('button', { name: 'Open the record' }));

    expect(onPrimary).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['another button', () => screen.getByRole('button', { name: 'Filter by actor' })],
    ['a link', () => screen.getByRole('link', { name: 'A link' })],
    ['a focusable element', () => screen.getByText('Focusable text')],
  ])('leaves a click on %s to that control', async (_name, control) => {
    const onPrimary = vi.fn();
    render(<Rows onPrimary={onPrimary} />);

    await userEvent.click(control());

    expect(onPrimary).not.toHaveBeenCalled();
  });

  it('does nothing on a row without a primary element', async () => {
    const onPrimary = vi.fn();
    render(<Rows onPrimary={onPrimary} />);

    await userEvent.click(screen.getByText('a row of an audit entry'));

    expect(onPrimary).not.toHaveBeenCalled();
  });

  it.each([
    ['the middle button', { button: 1 }],
    ['the right button', { button: 2 }],
    ['Ctrl', { ctrlKey: true }],
    ['Meta', { metaKey: true }],
    ['Shift', { shiftKey: true }],
    ['Alt', { altKey: true }],
  ])('does nothing for a click with %s', (_name, init) => {
    const onPrimary = vi.fn();
    render(<Rows onPrimary={onPrimary} />);

    fireEvent.click(screen.getByText('plain cell'), init);

    expect(onPrimary).not.toHaveBeenCalled();
  });

  it('does nothing when the click ends a text selection', async () => {
    vi.spyOn(window, 'getSelection').mockReturnValue({
      toString: () => 'plain',
    } as unknown as Selection);
    const onPrimary = vi.fn();
    render(<Rows onPrimary={onPrimary} />);

    await userEvent.click(screen.getByText('plain cell'));

    expect(onPrimary).not.toHaveBeenCalled();
  });
});
