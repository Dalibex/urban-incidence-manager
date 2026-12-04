import { Ionicons } from '@expo/vector-icons';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import type { NavigatorScreenParams } from '@react-navigation/native';
import { colors, fontSizes, lineHeights } from '@urbanpulse/ui';
import type { ComponentProps } from 'react';
import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useOpenIncidentOnNotificationTap } from '../notifications/useOpenIncidentOnNotificationTap';
import { NewIncidentScreen } from '../screens/NewIncidentScreen';
import { ProfileScreen } from '../screens/ProfileScreen';
import { MyReportsStack, type MyReportsStackParamList } from './MyReportsStack';

export type MainTabsParamList = {
  NewReport: undefined;
  MyReports: NavigatorScreenParams<MyReportsStackParamList> | undefined;
  Profile: undefined;
};

type IconName = ComponentProps<typeof Ionicons>['name'];

const Tab = createBottomTabNavigator<MainTabsParamList>();

/** The filled icon marks the active tab, so its colour is not the only sign. */
function tabIcon(filled: IconName, outline: IconName) {
  return ({ color, size, focused }: { color: string; size: number; focused: boolean }) => (
    <Ionicons name={focused ? filled : outline} color={color} size={size} />
  );
}

/** The height React Navigation gives the bar on a phone, above the safe area. */
const TAB_BAR_HEIGHT = 49;
const LABEL_LINE_HEIGHT = fontSizes.small * lineHeights.tight;

/**
 * The bar grows by as much as its labels grow with the system text size, so the largest size does
 * not cut them: `DESIGN.md` fixes no height where text can grow. The icons do not scale.
 */
export function tabBarHeight(fontScale: number, bottomInset: number): number {
  return Math.ceil(TAB_BAR_HEIGHT + Math.max(0, fontScale - 1) * LABEL_LINE_HEIGHT + bottomInset);
}

export function MainTabs() {
  useOpenIncidentOnNotificationTap();
  const { fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  return (
    <Tab.Navigator
      screenOptions={{
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarLabelStyle: { fontSize: fontSizes.small },
        tabBarStyle: { height: tabBarHeight(fontScale, insets.bottom) },
      }}
    >
      <Tab.Screen
        name="NewReport"
        component={NewIncidentScreen}
        options={{
          title: 'New',
          headerTitle: 'New report',
          tabBarIcon: tabIcon('add-circle', 'add-circle-outline'),
        }}
      />
      <Tab.Screen
        name="MyReports"
        component={MyReportsStack}
        // The stack shows its own header, with the back button of the detail.
        options={{
          title: 'My reports',
          headerShown: false,
          tabBarIcon: tabIcon('list-circle', 'list-circle-outline'),
        }}
      />
      <Tab.Screen
        name="Profile"
        component={ProfileScreen}
        options={{
          title: 'Profile',
          tabBarIcon: tabIcon('person-circle', 'person-circle-outline'),
        }}
      />
    </Tab.Navigator>
  );
}
