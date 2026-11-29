import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { colors, controlSizes, opacities, scales } from '@urbanpulse/ui';
import { AccessibilityInfo } from 'react-native';

import { Button, MIN_TOUCH_SIZE } from './Button';

/** Starts a touch and holds it: the state Pressable calls *pressed*. */
async function pressIn(element: ReturnType<typeof screen.getByRole>) {
  await fireEvent(element, 'responderGrant', {
    nativeEvent: { touches: [], changedTouches: [], timestamp: 0 },
    persist: () => {},
  });
}

function reduceMotion(enabled: boolean) {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(enabled);
}

beforeEach(() => reduceMotion(false));
afterEach(() => jest.restoreAllMocks());

describe('Button', () => {
  it('has the touch size of the tokens', () => {
    expect(MIN_TOUCH_SIZE).toBe(controlSizes.touch);
  });

  it('calls onPress when pressed', async () => {
    const onPress = jest.fn();
    await render(<Button label="Send report" onPress={onPress} />);

    await fireEvent.press(screen.getByRole('button', { name: 'Send report' }));

    expect(onPress).toHaveBeenCalledTimes(1);
  });

  describe('loading', () => {
    it('is busy and disabled, keeps its accessibility label and ignores presses', async () => {
      const onPress = jest.fn();
      await render(<Button label="Sign in" loadingLabel="Signing in…" loading onPress={onPress} />);

      const button = screen.getByRole('button', { name: 'Sign in' });
      expect(button).toBeBusy();
      expect(button).toBeDisabled();
      expect(screen.getByText('Signing in…')).toBeOnTheScreen();

      await fireEvent.press(button);
      expect(onPress).not.toHaveBeenCalled();
    });

    it('lays out both labels and hides the one not shown, so the size does not change', async () => {
      await render(
        <Button label="Sign in" loadingLabel="Signing in…" loading onPress={jest.fn()} />,
      );

      expect(screen.getByText('Sign in', { includeHiddenElements: true })).toBeOnTheScreen();
      expect(screen.queryByText('Sign in')).not.toBeOnTheScreen();
    });
  });

  describe('disabled', () => {
    it('does not call onPress and says it is disabled', async () => {
      const onPress = jest.fn();
      await render(<Button label="Send report" disabled onPress={onPress} />);

      const button = screen.getByRole('button', { name: 'Send report' });
      expect(button).toBeDisabled();
      await fireEvent.press(button);
      expect(onPress).not.toHaveBeenCalled();
    });

    it('shows the reason under the button and reads it as a hint', async () => {
      await render(
        <Button
          label="Send report"
          disabled
          disabledReason="Add a photo first."
          onPress={jest.fn()}
        />,
      );

      const button = screen.getByRole('button', { name: 'Send report' });
      // Hidden from screen readers: the button reads it as its hint.
      expect(
        screen.getByText('Add a photo first.', { includeHiddenElements: true }),
      ).toBeOnTheScreen();
      expect(button.props.accessibilityHint).toBe('Add a photo first.');
      expect(button).toBeDisabled();
    });

    it('does not disable the button, nor show the reason, when it is not disabled', async () => {
      const onPress = jest.fn();
      await render(
        <Button label="Send report" disabledReason="Add a photo first." onPress={onPress} />,
      );

      const button = screen.getByRole('button', { name: 'Send report' });
      expect(button).toBeEnabled();
      expect(button.props.accessibilityHint).toBeUndefined();
      expect(
        screen.queryByText('Add a photo first.', { includeHiddenElements: true }),
      ).not.toBeOnTheScreen();
      await fireEvent.press(button);
      expect(onPress).toHaveBeenCalledTimes(1);
    });

    it('ignores an empty reason', async () => {
      await render(<Button label="Send report" disabled disabledReason="" onPress={jest.fn()} />);

      expect(
        screen.getByRole('button', { name: 'Send report' }).props.accessibilityHint,
      ).toBeUndefined();
    });

    it('keeps an edge on a disabled secondary button', async () => {
      await render(<Button label="Send report" variant="secondary" disabled />);

      expect(screen.getByRole('button', { name: 'Send report' })).toHaveStyle({
        borderColor: colors.line,
      });
    });
  });

  describe('press feedback', () => {
    it('scales and fades while pressed', async () => {
      await render(<Button label="Send report" onPress={jest.fn()} />);

      await pressIn(screen.getByRole('button', { name: 'Send report' }));

      expect(screen.getByRole('button', { name: 'Send report' })).toHaveStyle({
        opacity: opacities.pressed,
        transform: [{ scale: scales.pressed }],
      });
    });

    it('only fades when the system asks for reduced motion', async () => {
      reduceMotion(true);
      await render(<Button label="Send report" onPress={jest.fn()} />);
      // The hook answers asynchronously: wait for it before pressing.
      await act(async () => {});

      await pressIn(screen.getByRole('button', { name: 'Send report' }));

      const button = screen.getByRole('button', { name: 'Send report' });
      expect(button).toHaveStyle({ opacity: opacities.pressed });
      expect(JSON.stringify(button.props.style)).not.toContain('scale');
    });
  });
});
