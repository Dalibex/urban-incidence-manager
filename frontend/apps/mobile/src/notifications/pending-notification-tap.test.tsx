import { render } from '@testing-library/react-native';

import { PendingNotificationTapProvider } from './PendingNotificationTap';
import { useOpenIncidentOnNotificationTap } from './useOpenIncidentOnNotificationTap';

jest.mock(
  'expo-notifications',
  () => ({
    addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
    getLastNotificationResponse: jest.fn(),
  }),
  { virtual: true },
);
const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

type User = { id: string; name: string; email: string; role: 'CITIZEN' };
let mockSession: { restore: { status: 'checking' | 'done' }; user: User | null };
jest.mock('../session/SessionContext', () => ({
  useSession: () => mockSession,
}));

const Notifications = jest.requireMock('expo-notifications') as {
  addNotificationResponseReceivedListener: jest.Mock;
  getLastNotificationResponse: jest.Mock;
};

const LUCIA: User = { id: 'u-1', name: 'Lucía', email: 'lucia@example.com', role: 'CITIZEN' };
const PABLO: User = { id: 'u-2', name: 'Pablo', email: 'pablo@example.com', role: 'CITIZEN' };

function tapOf(incidentId: string) {
  return { notification: { request: { content: { data: { incidentId } } } } };
}

/** The citizen's tabs, which open the incident of a tap. */
function Tabs() {
  useOpenIncidentOnNotificationTap();
  return null;
}

/** The root of the app: the tabs show only for a signed-in user, as in `RootNavigator`. */
function App() {
  return (
    <PendingNotificationTapProvider>
      {mockSession.restore.status === 'done' && mockSession.user ? (
        <Tabs key={mockSession.user.id} />
      ) : null}
    </PendingNotificationTapProvider>
  );
}

const toTheIncident = (incidentId: string) => [
  'MyReports',
  { screen: 'ReportDetail', params: { incidentId } },
];

beforeEach(() => {
  mockNavigate.mockClear();
  Notifications.addNotificationResponseReceivedListener.mockClear();
  Notifications.getLastNotificationResponse.mockReset();
  mockSession = { restore: { status: 'checking' }, user: null };
});

describe('the tap that started the app', () => {
  it('opens its incident once the session of that citizen is restored', async () => {
    // Arrange
    Notifications.getLastNotificationResponse.mockReturnValue(tapOf('a1b2'));
    const app = await render(<App />);

    // Act
    mockSession = { restore: { status: 'done' }, user: LUCIA };
    await app.rerender(<App />);

    // Assert
    expect(mockNavigate).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith(...toTheIncident('a1b2'));
  });

  it('is dropped when the app starts signed out, so the next person to sign in does not get it', async () => {
    // Arrange
    Notifications.getLastNotificationResponse.mockReturnValue(tapOf('a1b2'));
    const app = await render(<App />);
    mockSession = { restore: { status: 'done' }, user: null };
    await app.rerender(<App />);

    // Act
    mockSession = { restore: { status: 'done' }, user: PABLO };
    await app.rerender(<App />);

    // Assert
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('is opened only once, not again after signing out and in', async () => {
    // Arrange
    Notifications.getLastNotificationResponse.mockReturnValue(tapOf('a1b2'));
    mockSession = { restore: { status: 'done' }, user: LUCIA };
    const app = await render(<App />);
    mockSession = { restore: { status: 'done' }, user: null };
    await app.rerender(<App />);

    // Act
    mockSession = { restore: { status: 'done' }, user: LUCIA };
    await app.rerender(<App />);

    // Assert
    expect(mockNavigate).toHaveBeenCalledTimes(1);
  });

  it('opens nothing when the app was not started by a tap', async () => {
    // Arrange
    Notifications.getLastNotificationResponse.mockReturnValue(null);

    // Act
    mockSession = { restore: { status: 'done' }, user: LUCIA };
    await render(<App />);

    // Assert
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
