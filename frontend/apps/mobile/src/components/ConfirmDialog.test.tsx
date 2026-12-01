import { render } from '@testing-library/react-native';
import type { ComponentProps } from 'react';
import { Alert, type AlertButton, type AlertOptions } from 'react-native';

import { ConfirmDialog } from './ConfirmDialog';

let alert: jest.SpiedFunction<typeof Alert.alert>;

beforeEach(() => {
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

function props(overrides: Partial<ComponentProps<typeof ConfirmDialog>> = {}) {
  return {
    open: true,
    title: 'Reject this incident?',
    message: 'The citizen is told.',
    confirmLabel: 'Reject incident',
    onConfirm: jest.fn(),
    onCancel: jest.fn(),
    ...overrides,
  };
}

function shown() {
  const [title, message, buttons, options] = alert.mock.calls[0] as [
    string,
    string,
    AlertButton[],
    AlertOptions,
  ];
  return { title, message, buttons, options };
}

describe('ConfirmDialog', () => {
  it('renders nothing and shows nothing while closed', async () => {
    const view = await render(<ConfirmDialog {...props({ open: false })} />);

    expect(view.toJSON()).toBeNull();
    expect(alert).not.toHaveBeenCalled();
  });

  it('shows the alert once while it is open, with a default cancel label', async () => {
    const view = await render(<ConfirmDialog {...props()} />);
    await view.rerender(<ConfirmDialog {...props()} />);

    expect(alert).toHaveBeenCalledTimes(1);
    const { title, message, buttons } = shown();
    expect(title).toBe('Reject this incident?');
    expect(message).toBe('The citizen is told.');
    expect(buttons.map((b) => b.text)).toEqual(['Cancel', 'Reject incident']);
    expect(buttons[0]?.style).toBe('cancel');
    expect(buttons[1]?.style).toBe('default');
  });

  it('uses the cancel label and the destructive style when asked', async () => {
    await render(<ConfirmDialog {...props({ cancelLabel: 'Keep it', destructive: true })} />);

    const { buttons } = shown();
    expect(buttons[0]?.text).toBe('Keep it');
    expect(buttons[1]?.style).toBe('destructive');
  });

  it('calls onConfirm for the confirm button and nothing else', async () => {
    const p = props();
    await render(<ConfirmDialog {...p} />);

    shown().buttons[1]?.onPress?.();

    expect(p.onConfirm).toHaveBeenCalledTimes(1);
    expect(p.onCancel).not.toHaveBeenCalled();
  });

  it('calls onCancel once for the cancel button, even if a dismissal follows', async () => {
    const p = props();
    await render(<ConfirmDialog {...p} />);
    const { buttons, options } = shown();

    expect(options.cancelable).toBe(true);
    buttons[0]?.onPress?.();
    options.onDismiss?.();

    expect(p.onCancel).toHaveBeenCalledTimes(1);
    expect(p.onConfirm).not.toHaveBeenCalled();
  });

  it('calls onCancel when a tap outside or the back button dismisses it', async () => {
    const p = props();
    await render(<ConfirmDialog {...p} />);

    shown().options.onDismiss?.();

    expect(p.onCancel).toHaveBeenCalledTimes(1);
    expect(p.onConfirm).not.toHaveBeenCalled();
  });

  it('does not call onCancel for a dismissal that follows a confirm', async () => {
    const p = props();
    await render(<ConfirmDialog {...p} />);
    const { buttons, options } = shown();

    buttons[1]?.onPress?.();
    options.onDismiss?.();

    expect(p.onCancel).not.toHaveBeenCalled();
  });

  it('shows a new alert when it is closed and opened again after an answer', async () => {
    const view = await render(<ConfirmDialog {...props()} />);
    shown().buttons[0]?.onPress?.();
    await view.rerender(<ConfirmDialog {...props({ open: false })} />);
    await view.rerender(<ConfirmDialog {...props()} />);

    expect(alert).toHaveBeenCalledTimes(2);
  });

  it('does not stack a second alert while the first has no answer', async () => {
    const view = await render(<ConfirmDialog {...props()} />);
    await view.rerender(<ConfirmDialog {...props({ open: false })} />);
    await view.rerender(<ConfirmDialog {...props()} />);

    expect(alert).toHaveBeenCalledTimes(1);
  });

  it('shows a new alert after the first was dismissed', async () => {
    const view = await render(<ConfirmDialog {...props()} />);
    shown().options.onDismiss?.();
    await view.rerender(<ConfirmDialog {...props({ open: false })} />);
    await view.rerender(<ConfirmDialog {...props()} />);

    expect(alert).toHaveBeenCalledTimes(2);
  });
});
