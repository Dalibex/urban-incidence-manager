import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ApiFailure, ApiResult } from '@urbanpulse/api-client';
import { fireEvent, render, screen, userEvent } from '@testing-library/react-native';

import type { AuthStackParamList } from '../navigation/AuthStack';
import { useSession } from '../session/SessionContext';
import { trackFocus } from '../test-utils';
import { SignUpScreen } from './SignUpScreen';

jest.mock('../session/SessionContext', () => ({ useSession: jest.fn() }));

type Props = NativeStackScreenProps<AuthStackParamList, 'SignUp'>;

const mockedUseSession = jest.mocked(useSession);
const signUp = jest.fn<Promise<ApiResult<unknown>>, [unknown]>();
const signIn = jest.fn<Promise<ApiResult<void>>, [unknown]>();

const ACCOUNT = {
  id: '7c2e4b1a-9d3f-4e8a-b6c5-1f0a2d3e4b5c',
  name: 'Lucía Martín',
  email: 'lucia.martin@example.com',
  role: 'CITIZEN',
};

function failure(failure: ApiFailure): ApiResult<never> {
  return { ok: false, failure };
}

async function renderScreen() {
  mockedUseSession.mockReturnValue({ signUp, signIn } as unknown as ReturnType<typeof useSession>);
  const navigation = { replace: jest.fn() };
  await render(
    <SignUpScreen
      navigation={navigation as unknown as Props['navigation']}
      route={{ key: 'SignUp', name: 'SignUp' }}
    />,
  );
  return { navigation };
}

async function fillIn(name: string, email: string, password: string) {
  await fireEvent.changeText(screen.getByLabelText('Full name, required'), name);
  await fireEvent.changeText(screen.getByLabelText('Email, required'), email);
  await fireEvent.changeText(screen.getByLabelText('Password, required'), password);
}

beforeEach(() => {
  signUp.mockReset();
  signIn.mockReset();
});

describe('SignUpScreen', () => {
  it('creates the account and signs in with the same credentials', async () => {
    signUp.mockResolvedValue({ ok: true, data: ACCOUNT });
    signIn.mockResolvedValue({ ok: true, data: undefined });
    const { navigation } = await renderScreen();
    await fillIn(' Lucía Martín ', ' lucia.martin@example.com ', 'secret password');

    await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));

    expect(signUp).toHaveBeenCalledWith({
      name: 'Lucía Martín',
      email: 'lucia.martin@example.com',
      password: 'secret password',
    });
    expect(signIn).toHaveBeenCalledWith({
      email: 'lucia.martin@example.com',
      password: 'secret password',
    });
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it.each([
    [
      'invalid fields',
      { kind: 'problem', status: 422, code: 'VALIDATION_FAILED' },
      'Check your name, a valid email and a password of at least 8 characters.',
    ],
    [
      'an email already in use',
      { kind: 'problem', status: 409, code: 'EMAIL_ALREADY_EXISTS' },
      'An account with this email already exists. Sign in instead.',
    ],
    [
      'too many attempts',
      { kind: 'problem', status: 429, code: undefined },
      'Too many attempts. Wait a few minutes and try again.',
    ],
    [
      'an unreachable API',
      { kind: 'network' },
      'UrbanPulse cannot be reached. Check your connection and try again.',
    ],
  ] as const)('explains %s and does not sign in', async (_case, apiFailure, message) => {
    signUp.mockResolvedValue(failure(apiFailure as ApiFailure));
    await renderScreen();
    await fillIn('Lucía Martín', 'lucia.martin@example.com', 'secret password');

    await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByText(message)).toBeOnTheScreen();
    expect(signIn).not.toHaveBeenCalled();
  });

  it('sends the user to sign in when the account exists but signing in fails', async () => {
    signUp.mockResolvedValue({ ok: true, data: ACCOUNT });
    signIn.mockResolvedValue(failure({ kind: 'network' }));
    const { navigation } = await renderScreen();
    await fillIn('Lucía Martín', 'lucia.martin@example.com', 'secret password');

    await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));

    expect(navigation.replace).toHaveBeenCalledWith('SignIn', {
      notice: 'Your account is ready. Sign in to continue.',
    });
  });

  it('does not create the account twice while the first attempt is in flight', async () => {
    signUp.mockReturnValue(new Promise(() => undefined));
    const user = userEvent.setup();
    await renderScreen();
    await fillIn('Lucía Martín', 'lucia.martin@example.com', 'secret password');

    const creating = screen.getByRole('button', { name: 'Create account' });
    await user.press(creating);
    await user.press(creating);

    expect(creating).toBeBusy();
    expect(creating).toBeDisabled();
    expect(signUp).toHaveBeenCalledTimes(1);
  });

  it('keeps the name of the button while it is busy', async () => {
    signUp.mockReturnValue(new Promise(() => undefined));
    await renderScreen();
    await fillIn('Lucía Martín', 'lucia.martin@example.com', 'secret password');

    await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));

    expect(screen.getByRole('button', { name: 'Create account' })).toBeBusy();
  });

  describe('field validation', () => {
    const NAME = 'Lucía Martín';
    const EMAIL = 'lucia.martin@example.com';
    const PASSWORD = 'secret password';
    const BAD_EMAIL = 'Enter an email such as name@example.com.';
    const SHORT_PASSWORD = 'Enter a password of at least 8 characters.';

    it.each([
      ['an empty name', '', EMAIL, PASSWORD, 'Enter your name.'],
      ['a blank name', '   ', EMAIL, PASSWORD, 'Enter your name.'],
      ['a name of 101 characters', 'a'.repeat(101), EMAIL, PASSWORD, 'Use at most 100 characters.'],
      ['an empty email', NAME, '', PASSWORD, 'Enter your email.'],
      ['a blank email', NAME, '  ', PASSWORD, 'Enter your email.'],
      ['an email without a domain', NAME, 'lucia@', PASSWORD, BAD_EMAIL],
      ['an email with a space', NAME, 'a b@c', PASSWORD, BAD_EMAIL],
      ['a password of 7 characters', NAME, EMAIL, '1234567', SHORT_PASSWORD],
      ['an empty password', NAME, EMAIL, '', SHORT_PASSWORD],
    ])(
      'shows the error of %s and sends no request',
      async (_case, name, email, password, message) => {
        await renderScreen();
        await fillIn(name, email, password);

        await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));

        expect(screen.getByText(message)).toBeOnTheScreen();
        expect(signUp).not.toHaveBeenCalled();
      },
    );

    it('shows the error of every invalid field at once', async () => {
      await renderScreen();

      await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));

      expect(screen.getByText('Enter your name.')).toBeOnTheScreen();
      expect(screen.getByText('Enter your email.')).toBeOnTheScreen();
      expect(screen.getByText(SHORT_PASSWORD)).toBeOnTheScreen();
      expect(signUp).not.toHaveBeenCalled();
    });

    it('accepts a name of 100 characters, the shortest email and a password of 8', async () => {
      signUp.mockResolvedValue({ ok: true, data: ACCOUNT });
      signIn.mockResolvedValue({ ok: true, data: undefined });
      await renderScreen();
      await fillIn('a'.repeat(100), 'a@b', '12345678');

      await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));

      expect(signUp).toHaveBeenCalledTimes(1);
    });

    it('clears the errors when valid values are typed', async () => {
      await renderScreen();
      await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));

      await fillIn(NAME, EMAIL, PASSWORD);

      expect(screen.queryByText('Enter your name.')).not.toBeOnTheScreen();
      expect(screen.queryByText('Enter your email.')).not.toBeOnTheScreen();
      expect(screen.queryByText(SHORT_PASSWORD)).not.toBeOnTheScreen();
    });

    it('focuses the first field with an error', async () => {
      const focused = trackFocus();
      await renderScreen();
      await fillIn(NAME, 'nope', '123');

      await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));

      expect(focused()).toEqual(['Email, required']);
    });

    it('moves the focus on return from the name to the email, then to the password', async () => {
      const focused = trackFocus();
      await renderScreen();

      await fireEvent(screen.getByLabelText('Full name, required'), 'submitEditing');
      expect(focused()).toEqual(['Email, required']);

      await fireEvent(screen.getByLabelText('Email, required'), 'submitEditing');
      expect(focused()).toEqual(['Email, required', 'Password, required']);
    });

    it('still shows the message of a server 422 at the top for fields that look valid', async () => {
      signUp.mockResolvedValue(
        failure({ kind: 'problem', status: 422, code: 'VALIDATION_FAILED' }),
      );
      await renderScreen();
      await fillIn(NAME, EMAIL, PASSWORD);

      await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));

      expect(
        await screen.findByText(
          'Check your name, a valid email and a password of at least 8 characters.',
        ),
      ).toBeOnTheScreen();
    });

    it.each([
      [
        'name',
        'Full name, required',
        'Enter your name.',
        'a'.repeat(101),
        'Use at most 100 characters.',
      ],
      [
        'email',
        'Email, required',
        'Enter your email.',
        'abc',
        'Enter an email such as name@example.com.',
      ],
      [
        'password',
        'Password, required',
        'Enter a password of at least 8 characters.',
        '1234567',
        'Enter a password of at least 8 characters.',
      ],
    ])(
      'hands the %s over to its own validation on blur after a failed submit',
      async (_field, label, submitMessage, typed, blurMessage) => {
        await renderScreen();
        await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
        expect(screen.getByText(submitMessage)).toBeOnTheScreen();

        await fireEvent.changeText(screen.getByLabelText(label), typed);
        await fireEvent(screen.getByLabelText(label), 'blur');

        expect(screen.getByText(blurMessage)).toBeOnTheScreen();
        if (blurMessage !== submitMessage) {
          expect(screen.queryByText(submitMessage)).not.toBeOnTheScreen();
        }
      },
    );

    it('validates a field on blur and clears the message once the value is valid', async () => {
      await renderScreen();
      const email = screen.getByLabelText('Email, required');

      await fireEvent.changeText(email, 'abc');
      await fireEvent(email, 'blur');
      expect(screen.getByText('Enter an email such as name@example.com.')).toBeOnTheScreen();

      await fireEvent.changeText(email, 'abc@example.com');
      expect(screen.queryByText('Enter an email such as name@example.com.')).not.toBeOnTheScreen();
    });

    it('clears a message from the submit once the field is wrong in another way', async () => {
      await renderScreen();
      await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
      const email = screen.getByLabelText('Email, required');
      expect(screen.getByText('Enter your email.')).toBeOnTheScreen();

      await fireEvent.changeText(email, 'abc');
      expect(screen.queryByText('Enter your email.')).not.toBeOnTheScreen();
      expect(screen.queryByText(BAD_EMAIL)).not.toBeOnTheScreen();

      await fireEvent(email, 'blur');
      expect(screen.getByText(BAD_EMAIL)).toBeOnTheScreen();
    });

    it('shows the too-long message for a password over 72 bytes and sends no request', async () => {
      await renderScreen();
      await fillIn(NAME, EMAIL, 'a'.repeat(73));

      await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));

      expect(screen.getByText('The password is too long. Use a shorter one.')).toBeOnTheScreen();
      expect(signUp).not.toHaveBeenCalled();
    });
  });
});
