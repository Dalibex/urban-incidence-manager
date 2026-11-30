import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { ConfirmDialogProps } from '@urbanpulse/ui';

import { ConfirmDialog } from './ConfirmDialog';
import { movementOutsideNoPreference, readStylesheet } from './css-motion';

function dialogProps(overrides: Partial<ConfirmDialogProps> = {}): ConfirmDialogProps {
  return {
    open: true,
    title: 'Reject this incident?',
    message: 'The citizen is told it was rejected.',
    confirmLabel: 'Reject incident',
    onConfirm: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  };
}

describe('ConfirmDialog', () => {
  it('opens as a modal named by its title, with no role of its own', () => {
    render(<ConfirmDialog {...dialogProps()} />);

    const dialog = screen.getByRole('dialog', { name: 'Reject this incident?' });
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.getAttribute('role')).toBeNull();
    expect(dialog.getAttribute('aria-modal')).toBeNull();
  });

  it('is described by its message', () => {
    render(<ConfirmDialog {...dialogProps()} />);

    expect(
      screen.getByRole('dialog', {
        name: 'Reject this incident?',
        description: 'The citizen is told it was rejected.',
      }),
    ).toBeTruthy();
  });

  it('closes when it is unmounted while open, so the browser returns the focus', () => {
    const { unmount } = render(<ConfirmDialog {...dialogProps()} />);
    const dialog = document.querySelector('dialog');
    expect(dialog?.hasAttribute('open')).toBe(true);

    unmount();

    expect(dialog?.hasAttribute('open')).toBe(false);
  });

  it('stays closed until open, and closes when open turns false', () => {
    const { rerender } = render(<ConfirmDialog {...dialogProps({ open: false })} />);
    const dialog = document.querySelector('dialog');
    expect(dialog?.hasAttribute('open')).toBe(false);

    rerender(<ConfirmDialog {...dialogProps({ open: true })} />);
    expect(dialog?.hasAttribute('open')).toBe(true);

    rerender(<ConfirmDialog {...dialogProps({ open: false })} />);
    expect(dialog?.hasAttribute('open')).toBe(false);
  });

  it('starts on Cancel when the action is destructive', () => {
    render(<ConfirmDialog {...dialogProps({ destructive: true })} />);

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
  });

  it('starts on the confirm button otherwise', () => {
    render(<ConfirmDialog {...dialogProps()} />);

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Reject incident' }));
  });

  it('puts Cancel first and lets its label change', () => {
    render(<ConfirmDialog {...dialogProps({ cancelLabel: 'Keep it' })} />);

    const names = screen.getAllByRole('button').map((button) => button.textContent);
    expect(names).toEqual(['Keep it', 'Reject incident']);
  });

  it('calls onCancel on Escape and leaves the closing to the parent', () => {
    const props = dialogProps();
    render(<ConfirmDialog {...props} />);

    const notPrevented = fireEvent(
      screen.getByRole('dialog'),
      new Event('cancel', { bubbles: false, cancelable: true }),
    );

    expect(props.onCancel).toHaveBeenCalledTimes(1);
    expect(notPrevented).toBe(false);
  });

  it('calls onCancel on a click outside, on the backdrop', async () => {
    const props = dialogProps();
    render(<ConfirmDialog {...props} />);

    // The panel fills the box of the `<dialog>`, so a click on the element itself is on its backdrop.
    await userEvent.click(screen.getByRole('dialog'));

    expect(props.onCancel).toHaveBeenCalledTimes(1);
    expect(props.onConfirm).not.toHaveBeenCalled();
  });

  it('does not cancel on a click inside the dialog', async () => {
    const props = dialogProps();
    render(<ConfirmDialog {...props} />);

    await userEvent.click(screen.getByText('The citizen is told it was rejected.'));

    expect(props.onCancel).not.toHaveBeenCalled();
  });

  it('does not cancel when a press that starts inside is released on the backdrop', () => {
    const props = dialogProps();
    render(<ConfirmDialog {...props} />);

    // Selecting the message with the mouse and letting go outside ends in a click on the dialog.
    fireEvent.mouseDown(screen.getByText('The citizen is told it was rejected.'));
    fireEvent.click(screen.getByRole('dialog'));

    expect(props.onCancel).not.toHaveBeenCalled();
  });

  it('does not cancel on the second press of a double click that opened it', () => {
    const props = dialogProps();
    render(<ConfirmDialog {...props} />);

    // In a browser the second press lands on the backdrop of the dialog the first one opened.
    fireEvent.mouseDown(screen.getByRole('dialog'), { detail: 2 });
    fireEvent.click(screen.getByRole('dialog'), { detail: 2 });

    expect(props.onCancel).not.toHaveBeenCalled();
  });

  it('calls onCancel from the Cancel button, not onConfirm', async () => {
    const props = dialogProps();
    render(<ConfirmDialog {...props} />);

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(props.onCancel).toHaveBeenCalledTimes(1);
    expect(props.onConfirm).not.toHaveBeenCalled();
  });

  it('calls onConfirm once even on a double click', async () => {
    const props = dialogProps();
    render(<ConfirmDialog {...props} />);

    await userEvent.dblClick(screen.getByRole('button', { name: 'Reject incident' }));

    expect(props.onConfirm).toHaveBeenCalledTimes(1);
  });

  it('can confirm again when it opens again', async () => {
    const props = dialogProps();
    const { rerender } = render(<ConfirmDialog {...props} />);
    await userEvent.click(screen.getByRole('button', { name: 'Reject incident' }));

    rerender(<ConfirmDialog {...props} open={false} />);
    rerender(<ConfirmDialog {...props} open />);
    await userEvent.click(screen.getByRole('button', { name: 'Reject incident' }));

    expect(props.onConfirm).toHaveBeenCalledTimes(2);
  });

  it('moves only when the user has no preference for reduced motion', () => {
    expect(movementOutsideNoPreference(readStylesheet('ConfirmDialog.module.css'))).toEqual([]);
  });
});
