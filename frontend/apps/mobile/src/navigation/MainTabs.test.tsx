import { render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';

import { MainTabs } from './MainTabs';

type TabIcon = (props: { color: string; size: number; focused: boolean }) => ReactElement;
interface TabScreen {
  name: string;
  options: { tabBarIcon: TabIcon };
}

const screens: TabScreen[] = [];

// The navigator needs a native container; what matters here is the icon each tab asks for.
jest.mock('@react-navigation/bottom-tabs', () => ({
  createBottomTabNavigator: () => ({
    Navigator: ({ children }: { children: unknown }) => children,
    Screen: (screen: TabScreen) => {
      screens.push(screen);
      return null;
    },
  }),
}));
// The mock draws the icon name as text, so a test reads which icon a tab asked for.
jest.mock('@expo/vector-icons', () => {
  const { Text } = jest.requireActual('react-native');
  return { Ionicons: ({ name }: { name: string }) => <Text>{name}</Text> };
});
jest.mock('../screens/NewIncidentScreen', () => ({ NewIncidentScreen: () => null }));
jest.mock('../screens/ProfileScreen', () => ({ ProfileScreen: () => null }));
jest.mock('./MyReportsStack', () => ({ MyReportsStack: () => null }));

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
});
