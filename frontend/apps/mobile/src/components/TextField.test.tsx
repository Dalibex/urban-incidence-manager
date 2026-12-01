import { fireEvent, render, screen } from '@testing-library/react-native';
import { colors } from '@urbanpulse/ui';
import { AccessibilityInfo, Platform } from 'react-native';

import { TextField } from './TextField';

let announce: jest.SpiedFunction<typeof AccessibilityInfo.announceForAccessibility>;

beforeEach(() => {
  announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

function missingAt(value: string) {
  return value.includes('@') ? undefined : 'Missing @.';
}

describe('TextField', () => {
  it('names the input by its label and shows the hint', async () => {
    await render(<TextField label="Email" hint="The one you registered with" />);

    expect(screen.getByLabelText('Email')).toBeOnTheScreen();
    expect(
      screen.getByText('The one you registered with', { includeHiddenElements: true }),
    ).toBeOnTheScreen();
  });

  it('shows the error under the field, with a danger edge, and announces it', async () => {
    await render(<TextField label="Email" error="Enter a valid email." />);

    expect(screen.getByText('Enter a valid email.')).toBeOnTheScreen();
    expect(screen.getByLabelText('Email')).toHaveStyle({ borderColor: colors.danger });
    expect(announce).toHaveBeenCalledWith('Enter a valid email.');
  });

  it('leaves the error to the live region on Android, so TalkBack does not read it twice', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');

    await render(<TextField label="Phone" error="Enter nine digits." />);

    expect(screen.getByText('Enter nine digits.').props.accessibilityLiveRegion).toBe('polite');
    expect(announce).not.toHaveBeenCalledWith('Enter nine digits.');
  });

  it('says it is required with a visible mark and in the accessibility label', async () => {
    await render(<TextField label="Email" required />);

    expect(screen.getByLabelText('Email, required')).toBeOnTheScreen();
    expect(screen.getByText('*', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('reads the error, then the hint, with the field', async () => {
    await render(<TextField label="Email" hint="Use your own." error="Wrong." />);

    expect(screen.getByLabelText('Email').props.accessibilityHint).toBe('Wrong.. Use your own.');
  });

  it('reads only the hint, or nothing, when there is no error', async () => {
    const view = await render(<TextField label="Email" hint="Use your own." />);
    expect(screen.getByLabelText('Email').props.accessibilityHint).toBe('Use your own.');

    await view.rerender(<TextField label="Email" />);
    expect(screen.getByLabelText('Email').props.accessibilityHint).toBeUndefined();
  });

  it('shows the error above the hint', async () => {
    await render(<TextField label="Email" hint="Use your own." error="Wrong." />);

    const texts = screen
      .getByText('Wrong.')
      .parent?.children.map((child) => (typeof child === 'string' ? child : child.props.children));
    expect(texts?.indexOf('Wrong.')).toBeLessThan(texts?.indexOf('Use your own.') ?? -1);
  });

  describe('validate', () => {
    it('checks again on typing only to clear its message, never to show one', async () => {
      await render(<TextField label="Email" validate={missingAt} />);
      const input = screen.getByLabelText('Email');

      await fireEvent.changeText(input, 'ana');
      expect(screen.queryByText('Missing @.')).not.toBeOnTheScreen();

      await fireEvent(input, 'blur');
      expect(screen.getByText('Missing @.')).toBeOnTheScreen();

      await fireEvent.changeText(input, 'ana@');
      expect(screen.queryByText('Missing @.')).not.toBeOnTheScreen();

      await fireEvent.changeText(input, 'ana');
      expect(screen.queryByText('Missing @.')).not.toBeOnTheScreen();
    });

    it('keeps its message while typing does not fix it', async () => {
      await render(<TextField label="Email" validate={missingAt} />);
      const input = screen.getByLabelText('Email');

      await fireEvent.changeText(input, 'ana');
      await fireEvent(input, 'blur');
      await fireEvent.changeText(input, 'anae');

      expect(screen.getByText('Missing @.')).toBeOnTheScreen();
    });

    it('clears its message once typing makes it wrong in another way, and shows the new one on blur', async () => {
      const emailProblem = (value: string) =>
        value === '' ? 'Enter your email.' : missingAt(value);
      await render(<TextField label="Email" validate={emailProblem} />);
      const input = screen.getByLabelText('Email');

      await fireEvent(input, 'blur');
      expect(screen.getByText('Enter your email.')).toBeOnTheScreen();

      await fireEvent.changeText(input, 'ana');
      expect(screen.queryByText('Enter your email.')).not.toBeOnTheScreen();
      expect(screen.queryByText('Missing @.')).not.toBeOnTheScreen();

      await fireEvent(input, 'blur');
      expect(screen.getByText('Missing @.')).toBeOnTheScreen();
    });

    it('runs when the field loses focus, not on every key', async () => {
      const validate = jest.fn(missingAt);
      await render(<TextField label="Email" validate={validate} />);
      const input = screen.getByLabelText('Email');

      await fireEvent.changeText(input, 'a');
      await fireEvent.changeText(input, 'ab');
      expect(validate).not.toHaveBeenCalled();

      await fireEvent(input, 'blur');
      expect(validate).toHaveBeenCalledWith('ab');
    });

    it('shows its message like an error and announces it', async () => {
      await render(<TextField label="Email" validate={missingAt} />);
      const input = screen.getByLabelText('Email');

      await fireEvent.changeText(input, 'nobody');
      await fireEvent(input, 'blur');

      expect(screen.getByText('Missing @.')).toBeOnTheScreen();
      expect(announce).toHaveBeenCalledWith('Missing @.');
    });

    it('clears its message once the value is valid', async () => {
      await render(<TextField label="Email" validate={missingAt} />);
      const input = screen.getByLabelText('Email');

      await fireEvent.changeText(input, 'nobody');
      await fireEvent(input, 'blur');
      await fireEvent.changeText(input, 'a@b.es');
      await fireEvent(input, 'blur');

      expect(screen.queryByText('Missing @.')).not.toBeOnTheScreen();
    });

    it('also runs when the editing ends, with its text', async () => {
      const validate = jest.fn();
      await render(<TextField label="Email" validate={validate} />);

      await fireEvent(screen.getByLabelText('Email'), 'endEditing', {
        nativeEvent: { text: 'x' },
      });

      expect(validate).toHaveBeenCalledWith('x');
    });

    it('lets the error prop win over its message', async () => {
      await render(<TextField label="Email" error="Taken." validate={() => 'Missing @.'} />);

      await fireEvent(screen.getByLabelText('Email'), 'blur');

      expect(screen.getByText('Taken.')).toBeOnTheScreen();
      expect(screen.queryByText('Missing @.')).not.toBeOnTheScreen();
    });

    it('still runs the handlers of the caller', async () => {
      const onBlur = jest.fn();
      const onChangeText = jest.fn();
      await render(
        <TextField
          label="Email"
          validate={() => undefined}
          onBlur={onBlur}
          onChangeText={onChangeText}
        />,
      );
      const input = screen.getByLabelText('Email');

      await fireEvent.changeText(input, 'a');
      await fireEvent(input, 'blur');

      expect(onChangeText).toHaveBeenCalledWith('a');
      expect(onBlur).toHaveBeenCalledTimes(1);
    });
  });

  it('lets every text scale with the system', async () => {
    await render(<TextField label="Email" hint="Hint" error="Wrong" required />);

    expect(
      screen.getByText('Hint', { includeHiddenElements: true }).props.allowFontScaling,
    ).not.toBe(false);
    expect(screen.getByText('Wrong').props.allowFontScaling).not.toBe(false);
    expect(screen.getByLabelText('Email, required').props.allowFontScaling).not.toBe(false);
  });
});
