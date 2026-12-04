import { render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Dimensions } from 'react-native';

import { MainTabs, tabBarHeight } from './MainTabs';

type TabIcon = (props: { color: string; size: number; focused: boolean }) => ReactElement;
interface TabScreen {
  name: string;
  options: { tabBarIcon: TabIcon };
}

const screens: TabScreen[] = [];
let navigatorOptions: { tabBarStyle?: { height?: number } } = {};

// The navigator needs a native container; what matters here is the icon each tab asks for.
jest.mock('@react-navigation/bottom-tabs', () => ({
  createBottomTabNavigator: () => ({
    Navigator: ({
      children,
      screenOptions,
    }: {
      children: unknown;
      screenOptions: typeof navigatorOptions;
    }) => {
      navigatorOptions = screenOptions;
      return children;
    },
    Screen: (screen: TabScreen) => {
      screens.push(screen);
      return null;
    },
  }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 24, left: 0 }),
}));
// The mock draws the icon name as text, so a test reads which icon a tab asked for.
jest.mock('@expo/vector-icons', () => {
  const { Text } = jest.requireActual('react-native');
  return { Ionicons: ({ name }: { name: string }) => <Text>{name}</Text> };
});
jest.mock('../screens/NewIncidentScreen', () => ({ NewIncidentScreen: () => null }));
jest.mock('../screens/ProfileScreen', () => ({ ProfileScreen: () => null }));
jest.mock('./MyReportsStack', () => ({ MyReportsStack: () => null }));
// Opening the incident of a tapped notification has its own tests in src/notifications.
jest.mock('../notifications/useOpenIncidentOnNotificationTap', () => ({
  useOpenIncidentOnNotificationTap: () => undefined,
}));

async function iconOf(name: string, focused: boolean) {
  const tab = screens.find((screen) => screen.name === name);
  await render(tab!.options.tabBarIcon({ color: 'red', size: 24, focused }));
  return screen.getByText(/-circle/).props.children;
}

describe('MainTabs', () => {
  beforeAll(async () => {
    await render(<MainTabs />);
  });

  it.each([
    ['NewReport', 'add-circle'],
    ['MyReports', 'list-circle'],
    ['Profile', 'person-circle'],
  ])('draws the filled icon of %s when it is the focused tab', async (tab, icon) => {
    expect(await iconOf(tab, true)).toBe(icon);
  });

  it.each([
    ['NewReport', 'add-circle-outline'],
    ['MyReports', 'list-circle-outline'],
    ['Profile', 'person-circle-outline'],
  ])('draws the outline icon of %s when it is not focused', async (tab, icon) => {
    expect(await iconOf(tab, false)).toBe(icon);
  });

  it('sizes the bar for the system text size and the safe area', () => {
    // The test window of jest-expo reports a text size of twice the normal one.
    const { fontScale } = Dimensions.get('window');
    expect(navigatorOptions.tabBarStyle?.height).toBe(tabBarHeight(fontScale, 24));
    expect(fontScale).toBeGreaterThan(1);
  });
});

// The labels scale with the system text inside the bar (DESIGN.md: no fixed height where text can grow).
describe('tabBarHeight', () => {
  it('keeps the platform height at the normal text size, above the safe area', () => {
    expect(tabBarHeight(1, 0)).toBe(49);
    expect(tabBarHeight(1, 24)).toBe(73);
  });

  it('grows by the extra height of a label at a larger text size', () => {
    // A label of 14 with a line of 1.25 is 17.5 high; at twice the size it is 17.5 higher.
    expect(tabBarHeight(2, 0)).toBe(67);
    expect(tabBarHeight(1.3, 0)).toBe(Math.ceil(49 + 0.3 * 17.5));
  });

  it('never shrinks below the platform height at a smaller text size', () => {
    expect(tabBarHeight(0.85, 0)).toBe(49);
  });
});
