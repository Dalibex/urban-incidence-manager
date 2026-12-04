import { getNotificationSettings } from '@urbanpulse/api-client';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';

import { useSession } from '../session/SessionContext';
import { ok, renderWithQueries } from '../test-utils';
import { ProfileScreen } from './ProfileScreen';
import { UseWebScreen } from './UseWebScreen';

jest.mock('@urbanpulse/api-client', () => ({ getNotificationSettings: jest.fn() }));
jest.mock('../notifications/push', () => ({}));
jest.mock('../session/SessionContext', () => ({ useSession: jest.fn() }));

const mockedUseSession = jest.mocked(useSession);
const signOut = jest.fn(async () => undefined);
const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);

// Clearing the tokens and the cached incidents on sign-out is SessionProvider's job, tested in
// SessionContext.test.tsx; these screens only have to ask for it.
function signedInAs(role: 'CITIZEN' | 'MUNICIPAL_OPERATOR') {
  mockedUseSession.mockReturnValue({
    user: {
      id: '7c2e4b1a-9d3f-4e8a-b6c5-1f0a2d3e4b5c',
      name: 'Lucía Martín',
      email: 'lucia.martin@example.com',
      role,
    },
    signOut,
  } as unknown as ReturnType<typeof useSession>);
}

beforeEach(() => {
  signOut.mockClear();
  // Profile also shows the notification settings; their switches are tested in ProfileNotifications.
  jest.mocked(getNotificationSettings).mockResolvedValue(ok({ push: false, email: true }));
  alertSpy.mockClear();
});

// The question is a native alert: answer it through its buttons.
function alertButton(text: string) {
  const [, , buttons] = alertSpy.mock.calls[0];
  return buttons?.find((button) => button.text === text);
}

async function openSignOutAlert() {
  signedInAs('CITIZEN');
  await renderWithQueries(<ProfileScreen />);
  await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
}

describe('ProfileScreen', () => {
  it('shows who is signed in', async () => {
    signedInAs('CITIZEN');
    await renderWithQueries(<ProfileScreen />);

    expect(screen.getByText('Lucía Martín')).toBeOnTheScreen();
    expect(screen.getByText('lucia.martin@example.com')).toBeOnTheScreen();
  });

  it('asks before signing out and warns that an unsent report is lost', async () => {
    await openSignOutAlert();

    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(alertSpy.mock.calls[0][0]).toBe('Sign out?');
    expect(alertSpy.mock.calls[0][1]).toMatch(/report you have not sent yet is lost/);
    expect(signOut).not.toHaveBeenCalled();
  });

  it('signs out when the alert is confirmed', async () => {
    await openSignOutAlert();

    alertButton('Sign out')?.onPress?.();

    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
  });

  it('signs out once even if the alert is confirmed twice', async () => {
    await openSignOutAlert();

    alertButton('Sign out')?.onPress?.();
    alertButton('Sign out')?.onPress?.();

    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
  });

  it('does not sign out when the alert is cancelled', async () => {
    await openSignOutAlert();

    alertButton('Cancel')?.onPress?.();

    expect(signOut).not.toHaveBeenCalled();
  });

  it('does not sign out when the alert is dismissed, as Android does', async () => {
    await openSignOutAlert();

    alertSpy.mock.calls[0][3]?.onDismiss?.();

    expect(signOut).not.toHaveBeenCalled();
  });

  it('asks again when the button is pressed after a cancel', async () => {
    await openSignOutAlert();
    await act(async () => alertButton('Cancel')?.onPress?.());

    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));

    expect(alertSpy).toHaveBeenCalledTimes(2);
  });

  it('keeps the name of the button and marks it busy while it signs out', async () => {
    signOut.mockReturnValueOnce(new Promise(() => undefined));
    await openSignOutAlert();

    alertButton('Sign out')?.onPress?.();

    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign out' })).toBeBusy());
  });
});

describe('UseWebScreen', () => {
  it('keeps the name of the button and marks it busy while it signs out', async () => {
    signOut.mockReturnValueOnce(new Promise(() => undefined));
    signedInAs('MUNICIPAL_OPERATOR');
    await render(<UseWebScreen />);

    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));

    expect(screen.getByRole('button', { name: 'Sign out' })).toBeBusy();
  });

  it('signs out once on a double press', async () => {
    signOut.mockReturnValueOnce(new Promise(() => undefined));
    signedInAs('MUNICIPAL_OPERATOR');
    await render(<UseWebScreen />);
    const button = screen.getByRole('button', { name: 'Sign out' });

    await fireEvent.press(button);
    await fireEvent.press(button);

    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it('logs a failed sign-out and releases the button', async () => {
    const failure = new Error('storage failed');
    const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    signOut.mockRejectedValueOnce(failure);
    signedInAs('MUNICIPAL_OPERATOR');
    await render(<UseWebScreen />);

    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));

    await waitFor(() => expect(logged).toHaveBeenCalledWith(failure));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign out' })).not.toBeBusy());
    logged.mockRestore();
  });

  it('sends a staff account to the website and lets it sign out', async () => {
    signedInAs('MUNICIPAL_OPERATOR');
    await render(<UseWebScreen />);

    expect(screen.getByRole('header', { name: 'Use the UrbanPulse website' })).toBeOnTheScreen();
    expect(screen.getByText(/Municipal staff work from the website/)).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));

    expect(signOut).toHaveBeenCalledTimes(1);
    expect(alertSpy).not.toHaveBeenCalled();
  });
});
