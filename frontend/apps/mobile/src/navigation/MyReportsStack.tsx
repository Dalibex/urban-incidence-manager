import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { useReducedMotion } from '../components/useReducedMotion';
import { AddPhotosScreen } from '../screens/AddPhotosScreen';
import { ReportDetailScreen } from '../screens/ReportDetailScreen';
import { MyReportsScreen } from '../screens/MyReportsScreen';

export type MyReportsStackParamList = {
  ReportList: undefined;
  ReportDetail: { reportId: string };
  AddPhotos: { reportId: string };
};

const Stack = createNativeStackNavigator<MyReportsStackParamList>();

/**
 * List and detail of the citizen's reports in one stack inside the tab, so the back gesture
 * returns to the list where it was left and the tab bar stays visible.
 */
export function MyReportsStack() {
  const reduceMotion = useReducedMotion();
  return (
    <Stack.Navigator screenOptions={{ animation: reduceMotion ? 'none' : 'default' }}>
      <Stack.Screen
        name="ReportList"
        component={MyReportsScreen}
        options={{ title: 'My reports' }}
      />
      <Stack.Screen
        name="ReportDetail"
        component={ReportDetailScreen}
        options={{ title: 'Report' }}
      />
      <Stack.Screen
        name="AddPhotos"
        component={AddPhotosScreen}
        options={{ title: 'Add photos' }}
      />
    </Stack.Navigator>
  );
}
