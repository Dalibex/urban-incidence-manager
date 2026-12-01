import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ApiFailure, ApiResult } from '@urbanpulse/api-client';
import { fireEvent, render, screen, userEvent, waitFor } from '@testing-library/react-native';

import type { AuthStackParamList } from '../navigation/AuthStack';
import { useSession } from '../session/SessionContext';
import { trackFocus } from '../test-utils';
import { SignInScreen } from './SignInScreen';

jest.mock('../session/SessionContext', () => ({ useSession: jest.fn() }));

type Props = NativeStackScreenProps<AuthStackParamList, 'SignIn'>;

const mockedUseSession = jest.mocked(useSession);
const signIn = jest.fn<Promise<ApiResult<void>>, [{ email: string; password: string }]>();

function failure(failure: ApiFailure): ApiResult<void> {
  return { ok: false, failure };
}

async function renderScreen({
  expired = false,
  notice,
}: { expired?: boolean; notice?: string } = {}) {
  mockedUseSession.mockReturnValue({ expired, signIn } as unknown as ReturnType<typeof useSession>);
  const navigation = { navigate: jest.fn() };
  await render(
    <SignInScreen
      navigation={navigation as unknown as Props['navigation']}
      route={{ key: 'SignIn', name: 'SignIn', params: notice ? { notice } : undefined }}
    />,
  );
  return { navigation };
}

async function signInWith(email: string, password: string) {
  await fireEvent.changeText(screen.getByLabelText('Email, required'), email);
  await fireEvent.changeText(screen.getByLabelText('Password, required'), password);
  await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
}

beforeEach(() => {
  signIn.mockReset();
});

describe('SignInScreen', () => {
  it('signs in with the trimmed email and the password as typed', async () => {
    signIn.mockResolvedValue({ ok: true, data: undefined });
    await renderScreen();

    await signInWith('  lucia.martin@example.com ', ' secret password ');

    expect(signIn).toHaveBeenCalledWith({
      email: 'lucia.martin@example.com',
      password: ' secret password ',
    });
    expect(screen.queryByText(/not correct|cannot be reached|Too many/)).not.toBeOnTheScreen();
  });

  it.each([
    [
      'wrong credentials',
      { kind: 'problem', status: 401, code: 'INVALID_CREDENTIALS' },
      'The email or the password is not correct.',
    ],
    [
      'a disabled account',
      { kind: 'problem', status: 403, code: 'ACCOUNT_DISABLED' },
      'This account is disabled. Contact the city council.',
    ],
    [
      'a password that must change first',
      { kind: 'problem', status: 403, code: 'PASSWORD_CHANGE_REQUIRED' },
      'This account must change its password first. Sign in on the UrbanPulse website to change it.',
    ],
    [
      'a staff account that needs its second factor',
      { kind: 'problem', status: 202, code: undefined },
      'Staff accounts sign in on the UrbanPulse website. The mobile app is for citizens.',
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
  ] as const)('explains %s', async (_case, apiFailure, message) => {
    signIn.mockResolvedValue(failure(apiFailure as ApiFailure));
    await renderScreen();

    await signInWith('lucia.martin@example.com', 'wrong password');

    expect(await screen.findByText(message)).toBeOnTheScreen();
  });

  it('does not sign in twice while the first attempt is in flight', async () => {
    signIn.mockReturnValue(new Promise(() => undefined));
    const user = userEvent.setup();
    await renderScreen();
    await fireEvent.changeText(
      screen.getByLabelText('Email, required'),
      'lucia.martin@example.com',
    );
    await fireEvent.changeText(screen.getByLabelText('Password, required'), 'secret password');

    await user.press(screen.getByRole('button', { name: 'Sign in' }));
    const signingIn = screen.getByRole('button', { name: 'Sign in' });
    await user.press(signingIn);

    expect(signingIn).toBeBusy();
    expect(signingIn).toBeDisabled();
    expect(signIn).toHaveBeenCalledTimes(1);
  });

  it('says why the user has to sign in again', async () => {
    await renderScreen({ expired: true });
    expect(screen.getByText('Your session has expired. Sign in again.')).toBeOnTheScreen();

    await renderScreen({ notice: 'Your account is ready. Sign in to continue.' });
    expect(screen.getByText('Your account is ready. Sign in to continue.')).toBeOnTheScreen();
  });

  it('replaces the notice with the error of a failed attempt', async () => {
    signIn.mockResolvedValue(
      failure({ kind: 'problem', status: 401, code: 'INVALID_CREDENTIALS' }),
    );
    await renderScreen({ expired: true });

    await signInWith('lucia.martin@example.com', 'wrong password');

    await waitFor(() =>
      expect(screen.queryByText('Your session has expired. Sign in again.')).not.toBeOnTheScreen(),
    );
    expect(screen.getByText('The email or the password is not correct.')).toBeOnTheScreen();
  });

  it('opens the sign-up screen', async () => {
    const { navigation } = await renderScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'Create an account' }));

    expect(navigation.navigate).toHaveBeenCalledWith('SignUp');
  });

  describe('field validation', () => {
    it.each([
      ['email', '', 'secret password', 'Enter your email.'],
      ['blank email', '   ', 'secret password', 'Enter your email.'],
      ['password', 'lucia.martin@example.com', '', 'Enter your password.'],
    ])(
      'shows the error of an empty %s and sends no request',
      async (_field, email, password, message) => {
        await renderScreen();

        await signInWith(email, password);

        expect(screen.getByText(message)).toBeOnTheScreen();
        expect(signIn).not.toHaveBeenCalled();
      },
    );

    it('shows both errors when both fields are empty', async () => {
      await renderScreen();

      await signInWith('', '');

      expect(screen.getByText('Enter your email.')).toBeOnTheScreen();
      expect(screen.getByText('Enter your password.')).toBeOnTheScreen();
      expect(signIn).not.toHaveBeenCalled();
    });

    it('leaves the shape of the email to the server', async () => {
      signIn.mockResolvedValue(
        failure({ kind: 'problem', status: 401, code: 'INVALID_CREDENTIALS' }),
      );
      await renderScreen();

      await signInWith('not an email', 'secret password');

      expect(signIn).toHaveBeenCalledTimes(1);
      expect(
        await screen.findByText('The email or the password is not correct.'),
      ).toBeOnTheScreen();
    });

    it('clears the errors when a valid value is typed', async () => {
      await renderScreen();
      await signInWith('', '');

      await fireEvent.changeText(screen.getByLabelText('Email, required'), 'lucia@example.com');
      await fireEvent.changeText(screen.getByLabelText('Password, required'), 'secret password');

      expect(screen.queryByText('Enter your email.')).not.toBeOnTheScreen();
      expect(screen.queryByText('Enter your password.')).not.toBeOnTheScreen();
    });

    it('keeps the error while the value is still blank', async () => {
      await renderScreen();
      await signInWith('', 'secret password');

      await fireEvent.changeText(screen.getByLabelText('Email, required'), '  ');

      expect(screen.getByText('Enter your email.')).toBeOnTheScreen();
    });

    it('keeps the server error at the top, apart from the field errors', async () => {
      signIn.mockResolvedValue(failure({ kind: 'problem', status: 429, code: undefined }));
      await renderScreen();

      await signInWith('lucia.martin@example.com', 'secret password');

      expect(
        await screen.findByText('Too many attempts. Wait a few minutes and try again.'),
      ).toBeOnTheScreen();
      expect(screen.queryByText('Enter your email.')).not.toBeOnTheScreen();
      expect(screen.queryByText('Enter your password.')).not.toBeOnTheScreen();
    });
  });

  describe('blur validation', () => {
    it('validates on blur, and clears the message once the value is valid', async () => {
      await renderScreen();
      const email = screen.getByLabelText('Email, required');

      await fireEvent(email, 'blur');
      expect(screen.getByText('Enter your email.')).toBeOnTheScreen();

      await fireEvent.changeText(email, 'lucia@example.com');
      expect(screen.queryByText('Enter your email.')).not.toBeOnTheScreen();
    });

    it('hands the field over to its own validation on blur after a failed submit', async () => {
      await renderScreen();
      await signInWith('', 'secret password');
      const email = screen.getByLabelText('Email, required');

      await fireEvent.changeText(email, '  ');
      await fireEvent(email, 'blur');

      expect(screen.getAllByText('Enter your email.')).toHaveLength(1);
    });
  });

  describe('keyboard', () => {
    it('moves the focus to the password on return in the email', async () => {
      const focused = trackFocus();
      await renderScreen();

      await fireEvent(screen.getByLabelText('Email, required'), 'submitEditing');

      expect(focused()).toEqual(['Password, required']);
    });

    it('submits on return in the password', async () => {
      signIn.mockResolvedValue({ ok: true, data: undefined });
      await renderScreen();
      await fireEvent.changeText(screen.getByLabelText('Email, required'), 'lucia@example.com');
      await fireEvent.changeText(screen.getByLabelText('Password, required'), 'secret password');

      await fireEvent(screen.getByLabelText('Password, required'), 'submitEditing');

      expect(signIn).toHaveBeenCalledWith({
        email: 'lucia@example.com',
        password: 'secret password',
      });
    });

    it('focuses the first field with an error when submitting', async () => {
      const focused = trackFocus();
      await renderScreen();

      await signInWith('', '');
      expect(focused()).toEqual(['Email, required']);

      await signInWith('lucia@example.com', '');
      expect(focused()).toEqual(['Email, required', 'Password, required']);
    });
  });

  describe('loading state', () => {
    it('keeps the name of the button and marks it busy during the request', async () => {
      signIn.mockReturnValue(new Promise(() => undefined));
      await renderScreen();

      await signInWith('lucia@example.com', 'secret password');

      expect(screen.getByRole('button', { name: 'Sign in' })).toBeBusy();
    });

    it('releases the button when the request fails', async () => {
      signIn.mockResolvedValue(failure({ kind: 'network' }));
      await renderScreen();

      await signInWith('lucia@example.com', 'secret password');

      await screen.findByText(/cannot be reached/);
      const button = screen.getByRole('button', { name: 'Sign in' });
      expect(button).not.toBeBusy();
      expect(button).toBeEnabled();
    });
  });
});
