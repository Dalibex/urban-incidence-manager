import { act, render } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';

import { MyReportsStack } from './MyReportsStack';

let navigatorProps: { screenOptions?: { animation?: string } } = {};

// The navigator needs a native container; what matters here is the options the stack asks for.
jest.mock('@react-navigation/native-stack', () => ({
  createNativeStackNavigator: () => ({
    Navigator: (props: typeof navigatorProps) => {
      navigatorProps = props;
      return null;
    },
    Screen: () => null,
  }),
}));
jest.mock('../screens/AddPhotosScreen', () => ({ AddPhotosScreen: () => null }));
jest.mock('../screens/IncidentDetailScreen', () => ({ IncidentDetailScreen: () => null }));
jest.mock('../screens/MyReportsScreen', () => ({ MyReportsScreen: () => null }));

function reduceMotion(enabled: boolean) {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(enabled);
}

afterEach(() => jest.restoreAllMocks());

describe('MyReportsStack', () => {
  it('animates the transitions between screens by default', async () => {
    reduceMotion(false);
    await render(<MyReportsStack />);
    await act(async () => {});

    expect(navigatorProps.screenOptions?.animation).toBe('default');
  });

  it('shows the screens without animation when the system asks for reduced motion', async () => {
    reduceMotion(true);
    await render(<MyReportsStack />);
    await act(async () => {});

    expect(navigatorProps.screenOptions?.animation).toBe('none');
  });
});
